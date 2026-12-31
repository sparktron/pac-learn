import type { Action } from '../engine/types';
import type { PacmanEnvironment } from './environment';
import { CHASE_HORIZON, SCATTER_HORIZON } from './escapeRoutes';
import { STRICT_RULES_VERSION } from './rulesVersion';

/**
 * Route planners layered on the Dec 15 escape-distance guard.
 *
 * - `escape`: the distance guard alone (baseline, historical policies).
 * - `verified`: when the distance guard reports a shrinking margin, or removes
 *   the nearest-pellet move, simulate each legal move with the real ghost
 *   rules on a few independently seeded futures and keep the moves that
 *   survive longest. The live RNG is never read or advanced.
 * - `endgame`: the distance guard plus stall routing toward the nearest pellet
 *   that Pac-Man can reach before any threat.
 * - `verified-endgame`: both.
 */
export type RoutePlanner = 'escape' | 'verified' | 'endgame' | 'verified-endgame';
export const ROUTE_PLANNERS: readonly RoutePlanner[] = ['escape', 'verified', 'endgame', 'verified-endgame'];
export const isRoutePlanner = (value: unknown): value is RoutePlanner =>
  typeof value === 'string' && (ROUTE_PLANNERS as readonly string[]).includes(value);

export interface RouteStats { decisions: number; searches: number; nodes: number }

export const SURVIVAL = {
  /** 'override' may re-admit moves the escape guard removed (rejected Dec 2026:
   * 714/1,000 held-out clears); 'restrict' only chooses among the guard's
   * tied moves (no outcome change on 1,000 held-out games); 'rescue' re-admits a
 * removed move only when every allowed move is predicted captured within
 * `depth` in some sampled future and the removed move survives longer. */
  mode: 'rescue' as 'override' | 'restrict' | 'rescue',
  /** Also search when an active, non-frightened ghost is within this maze
   * distance even if the escape guard reports a full margin (0 = off). Radius 6
   * saved one held-out capture; the guard alone missed it (Dec 2026). */
  radius: 6,
  /** Simulated Pac-Man moves after the candidate move. */
  depth: 12,
  /** Independently seeded ghost futures per candidate. */
  samples: 2,
  /** Simulated steps per (candidate, future); the search returns its best depth when spent. */
  budget: 160,
};
/** Steps without a pellet before stall routing applies. */
export const STALL = { steps: 40 };

const mix = (h: number, v: number) => Math.imul(h ^ (v | 0), 0x9e3779b1) >>> 0;

/** Seed derived from the visible state only. Repeated identical states reuse
 * the same samples, so planner choices are deterministic and replayable. */
export function plannerSeed(env: PacmanEnvironment, sample: number) {
  const p = env.getPacmen()[0].pos;
  let h = mix(0x811c9dc5, env.stepCount);
  h = mix(h, p.x * 64 + p.y);
  h = mix(h, env.pelletsLeft);
  for (const g of env.ghosts) h = mix(h, g.pos.x * 64 + g.pos.y);
  return mix(h, sample + 1);
}

function stateKey(env: PacmanEnvironment) {
  const p = env.getPacmen()[0].pos;
  let k = `${p.x},${p.y},${env.getPacDesiredDir()},${env.powerPelletsLeft}`;
  for (const g of env.ghosts) k += `|${g.pos.x},${g.pos.y},${g.lastDir},${+g.pendingReverse},${g.edibleTimer},${+g.inBox},${g.releaseDelay}`;
  return k;
}

const REVERSE: Record<string, string> = { up: 'down', down: 'up', left: 'right', right: 'left' };
const ACTION_NAMES = ['up', 'down', 'left', 'right'];

/**
 * Longest survival, up to `depth` moves, over Pac-Man move sequences in one
 * sampled future. `root` is consumed. Forks only where the path branches.
 * Reaching a clear or the episode cap counts as surviving.
 */
export function survivalDepth(root: PacmanEnvironment, depth: number, budget: { left: number }): number {
  let best = 0;
  const strict = root.params.rulesVersion === STRICT_RULES_VERSION;
  const seen = new Set<string>();
  const dfs = (env: PacmanEnvironment, d: number): boolean => {
    if (d >= depth) return true;
    const last = env.getPacLastDir();
    const legal = env.getLegalActionIndices();
    // Continue straight first, then turns, and reverse last.
    legal.sort((a, b) => rank(ACTION_NAMES[a], last) - rank(ACTION_NAMES[b], last));
    for (let i = 0; i < legal.length; i++) {
      if (budget.left <= 0) return false;
      const child = i === legal.length - 1 ? env : env.plannerFork();
      budget.left--;
      const r = child.step(legal[i]);
      if (r.outcome === 'capture') continue;
      if (r.outcome === 'clear' || (!strict && r.outcome === 'timeout')) { best = depth; return true; }
      if (d + 1 > best) best = d + 1;
      if (r.outcome === 'timeout') continue;
      // The legacy key aliases pellet layouts and RNG streams. Keep replay
      // choices stable for v1, and enumerate distinct paths in v2.
      if (!strict) {
        const key = `${d + 1}:${stateKey(child)}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      if (dfs(child, d + 1)) { best = depth; return true; }
    }
    return false;
  };
  dfs(root, 0);
  return best;
}
const rank = (dir: string, last: string) => dir === last ? 0 : dir === REVERSE[last] ? 2 : 1;

/** Survival score of each legal move: summed survived steps over sampled futures. */
export function survivalScores(env: PacmanEnvironment, legal: Action[], stats?: RouteStats) {
  const scores = new Map<Action, number>();
  for (const action of legal) {
    let total = 0;
    for (let s = 0; s < SURVIVAL.samples; s++) {
      const branch = env.plannerFork(plannerSeed(env, s));
      const budget = { left: SURVIVAL.budget };
      const r = branch.step(action);
      budget.left--;
      if (r.outcome === 'clear' || (r.outcome === 'timeout' && env.params.rulesVersion !== STRICT_RULES_VERSION)) {
        total += SURVIVAL.depth + 1;
      } else if (r.outcome !== 'capture') {
        total += r.outcome === 'timeout' ? 1 : 1 + survivalDepth(branch, SURVIVAL.depth, budget);
      }
      if (stats) stats.nodes += SURVIVAL.budget - budget.left;
    }
    scores.set(action, total);
  }
  return scores;
}

/** Distances from each active threat over the maze, honoring its current heading
 * for the first move. Used only for ghost-aware pellet routing. */
function threatFields(env: PacmanEnvironment, neighbors: number[][]) {
  const w = env.world.width;
  return env.ghosts.filter(g => !g.inBox && g.releaseDelay <= 0 && g.edibleTimer <= 1).map(g => {
    const field = new Int16Array(neighbors.length).fill(32767);
    const start = g.pos.y * w + g.pos.x;
    field[start] = 0;
    const back = g.lastDir && !g.pendingReverse ? ACTION_NAMES.indexOf(REVERSE[g.lastDir]) : -1;
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i];
      for (let a = 0; a < 4; a++) {
        const n = neighbors[t][a];
        if (n < 0 || field[n] !== 32767 || (i === 0 && a === back)) continue;
        field[n] = field[t] + 1;
        queue.push(n);
      }
    }
    return field;
  });
}

/**
 * First moves on a shortest path to the nearest pellet that Pac-Man reaches
 * strictly before every threat (tiles a threat can reach first are closed).
 * Falls back to the plain nearest pellet when none is safely reachable.
 */
export function pelletProgressActions(env: PacmanEnvironment, legal: Action[]): Action[] {
  const neighbors = env.escapeGraph().neighbors;
  const { width } = env.world;
  const fields = threatFields(env, neighbors);
  const start = env.getPacmen()[0].pos.y * width + env.getPacmen()[0].pos.x;
  const hasPellet = (t: number) => {
    const x = t % width, y = Math.floor(t / width);
    return env.world.pellets[y][x] || env.world.powerPellets[y][x];
  };
  for (const ghostAware of [true, false]) {
    const dist = new Int16Array(neighbors.length).fill(-1);
    const first = new Int8Array(neighbors.length).fill(-1);
    dist[start] = 0;
    const queue = [start];
    let found = -1;
    const firsts = new Set<Action>();
    for (let i = 0; i < queue.length; i++) {
      const t = queue[i];
      if (found >= 0 && dist[t] > found) break;
      if (t !== start && hasPellet(t)) {
        found = dist[t];
        firsts.add(first[t] as Action);
        continue;
      }
      for (let a = 0; a < 4; a++) {
        const n = neighbors[t][a];
        if (n < 0) continue;
        const d = dist[t] + 1;
        if (ghostAware && fields.some(f => f[n] <= d)) continue;
        if (dist[n] < 0) {
          dist[n] = d;
          first[n] = t === start ? a : first[t];
          queue.push(n);
        }
      }
    }
    const moves = legal.filter(a => firsts.has(a));
    if (moves.length) return moves;
  }
  return legal;
}

/** True when an active, non-frightened ghost is within `radius` maze steps. */
export function threatWithin(env: PacmanEnvironment, radius: number): boolean {
  if (radius <= 0) return false;
  const threats = env.ghosts.filter(g => !g.inBox && g.releaseDelay <= 0 && g.edibleTimer <= 1);
  if (!threats.length) return false;
  const { width } = env.world;
  const neighbors = env.escapeGraph().neighbors;
  const targets = new Set(threats.map(g => g.pos.y * width + g.pos.x));
  const p = env.getPacmen()[0].pos;
  const dist = new Map<number, number>([[p.y * width + p.x, 0]]);
  const queue = [p.y * width + p.x];
  for (let i = 0; i < queue.length; i++) {
    const t = queue[i], d = dist.get(t)!;
    if (targets.has(t)) return true;
    if (d >= radius) continue;
    for (const n of neighbors[t]) if (n >= 0 && !dist.has(n)) { dist.set(n, d + 1); queue.push(n); }
  }
  return false;
}

/** Refine the escape guard's allowed moves. `allowed` is the escape guard's set. */
export function routePlannerActions(env: PacmanEnvironment, planner: RoutePlanner, legal: Action[],
  allowed: Action[], best: number): Action[] {
  env.routeStats.decisions++;
  let result = allowed;
  if (planner === 'verified' || planner === 'verified-endgame') {
    const horizon = env.isScatterPhase() ? SCATTER_HORIZON : CHASE_HORIZON;
    const nearest = env.observe().nearestPelletDir as Action;
    const pelletFiltered = legal.includes(nearest) && !allowed.includes(nearest);
    if (SURVIVAL.mode === 'rescue') {
      if (allowed.length < legal.length && (best < horizon || threatWithin(env, SURVIVAL.radius))) {
        env.routeStats.searches++;
        const full = SURVIVAL.samples * (SURVIVAL.depth + 1);
        const kept = survivalScores(env, allowed, env.routeStats);
        const keptTop = Math.max(...kept.values());
        if (keptTop < full) {
          const removed = survivalScores(env, legal.filter(a => !allowed.includes(a)), env.routeStats);
          const removedTop = Math.max(...removed.values());
          result = removedTop > keptTop
            ? legal.filter(a => removed.get(a) === removedTop)
            : allowed.filter(a => kept.get(a) === keptTop);
        }
      }
    } else {
      const trigger = SURVIVAL.mode === 'override' ? best < horizon || pelletFiltered : best < horizon && allowed.length > 1;
      if (trigger) {
        env.routeStats.searches++;
        const pool = SURVIVAL.mode === 'override' ? legal : allowed;
        const scores = survivalScores(env, pool, env.routeStats);
        const top = Math.max(...scores.values());
        result = pool.filter(a => scores.get(a) === top);
        if (SURVIVAL.mode === 'override') {
          // Among equally survivable moves keep the escape guard's preference
          // unless it removed the pellet move that the search verified.
          const kept = result.filter(a => allowed.includes(a) || a === nearest);
          if (kept.length) result = kept;
        }
      }
    }
  }
  if ((planner === 'endgame' || planner === 'verified-endgame') && result.length > 1
    && env.stepCount - env.lastPelletStep >= STALL.steps) {
    const progress = pelletProgressActions(env, result);
    if (progress.length) result = progress;
  }
  return result;
}
