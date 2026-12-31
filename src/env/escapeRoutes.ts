import { DIRECTIONS, DIR_VEC, directionToAction, wrapPosition, type Vec2 } from '../engine/types';
import type { EnvParams, GhostState, WorldState } from './environment';
import { canPacmanEnter } from './pacmanTraversal';
import { STRICT_RULES_VERSION } from './rulesVersion';

// Dec 15 full-board screen. Long routes during chase reduce trapping.
// Using that horizon during scatter instead caused frequent timeouts.
export const CHASE_HORIZON = 18;
export const SCATTER_HORIZON = 6;
const CHASE = CHASE_HORIZON;
const SCATTER = SCATTER_HORIZON;

/** Values per action in `EscapeRoutes.actionFeatures` (ML_INDEPENDENCE_PLAN §1). */
export const ESCAPE_FEATURES_PER_ACTION = 5;
/** Which escape inputs a linear policy reads: none, all five, or only the
 *  first (escape depth), which needs no breadth or pellet search. */
export type EscapeFeatures = boolean | 'depth';
/** Escape values per action in an observation. */
export const escapeFeatureWidth = (features: EscapeFeatures): number =>
  features === 'depth' ? 1 : features ? ESCAPE_FEATURES_PER_ACTION : 0;
/** Tiles at the horizon that count as a full escape breadth. */
const FRONTIER_CAP = 8;
/** Ghost-aware pellet distances at or beyond this map to 1. */
const PELLET_CAP = 40;

// Restrict the approximation to the tested maze, speeds and collision rules.
export function supportsRouteGuard(p: EnvParams): boolean {
  if (p.rulesVersion === STRICT_RULES_VERSION) return false;
  return p.mazeId === 'pacman-classic' && p.numGhosts === 2 && p.numPacmen === 1
    && p.pacmanSpeed === 1 && p.ghostSpeed === 0.95 && !p.elroyEnabled
    && p.captureRules === 'tile' && p.ghostAIType === 'classic' && !p.corridorExitFeature
    && p.enablePowerPellets && p.powerPelletDuration === 20 && p.pelletDensity === 1
    && p.ghostReleaseInterval === 60 && p.chaseDuration === 420 && p.scatterDuration === 300
    && p.maxEpisodeSteps === 1000
    && p.ghostPersonalities.every((role, i) => role === undefined || role === i % 4)
    && Object.values(p.ghostAITypes ?? {}).every(type => type === undefined || type === 'classic');
}

/** Estimate how far each exit leads before a possible interception. Only
 * current geometry and headings are used, with no samples of future RNG. */
export class EscapeRoutes {
  /** Pac-Man move graph: neighbors[tile][action] or -1. Read-only. */
  readonly neighbors: number[][];
  private readonly cache = new Map<number, Uint8Array>();
  private readonly width: number;

  constructor(world: WorldState) {
    const { width, height, verticalTunnel } = world;
    this.width = width;
    this.neighbors = Array.from({ length: width * height }, (_, tile) =>
      DIRECTIONS.map(dir => {
        const v = DIR_VEC[dir];
        const { x, y } = wrapPosition(width, height, tile % width + v.x, Math.floor(tile / width) + v.y, verticalTunnel);
        return canPacmanEnter(world, x, y) ? y * width + x : -1;
      }));
  }

  private index(pos: Vec2) { return pos.y * this.width + pos.x; }

  private distances(ghost: GhostState) {
    const start = this.index(ghost.pos);
    const back = ghost.lastDir === null ? -1 : directionToAction(ghost.lastDir) ^ 1;
    const excluded = ghost.pendingReverse || this.neighbors[start].filter(n => n >= 0).length === 1 ? -1 : back;
    const key = start * 5 + excluded + 1;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const field = new Uint8Array(this.neighbors.length).fill(255);
    field[start] = 0;
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const tile = queue[i];
      if (field[tile] >= CHASE) break;
      for (let a = 0; a < 4; a++) {
        const next = this.neighbors[tile][a];
        if (next < 0 || field[next] !== 255 || (i === 0 && a === excluded)) continue;
        field[next] = field[tile] + 1;
        queue.push(next);
      }
    }
    this.cache.set(key, field);
    return field;
  }

  /** Heading-aware arrival distances of every active, non-frightened ghost.
   * Values are exact up to the chase horizon; farther tiles read 255. */
  private threatFields(ghosts: GhostState[]) {
    // The simulator decrements edible timers before checking collisions.
    return ghosts.filter(g => !g.inBox && g.releaseDelay <= 0 && g.edibleTimer <= 1)
      .map(g => this.distances(g));
  }

  depths(world: WorldState, pac: Vec2, ghosts: GhostState[], pelletsLeft: number, scatter: boolean) {
    const start = this.index(pac);
    const horizon = scatter ? SCATTER : CHASE;
    // Recompute on every move. Future releases, timer changes, and stochastic
    // missed ghost moves are not simulated by this conservative distance test.
    const fields = this.threatFields(ghosts);
    // A power pellet or final pellet takes effect before contact. Otherwise
    // look for a non-reversing continuation, turning back at a cul-de-sac.
    // Without that turn the player avoids two required pellets on row 23.
    const visit = (previous: number, tile: number, depth: number): number => {
      const x = tile % this.width, y = Math.floor(tile / this.width);
      if (world.powerPellets[y][x] || (pelletsLeft === 1 && world.pellets[y][x])) return horizon;
      for (const field of fields) if (field[tile] <= depth) return depth - 1;
      if (depth === horizon) return depth;
      let best = depth;
      for (const next of this.neighbors[tile]) {
        if (next < 0 || next === previous) continue;
        best = Math.max(best, visit(tile, next, depth + 1));
        if (best === horizon) break;
      }
      if (best === depth && this.neighbors[tile].every(n => n < 0 || n === previous)) {
        return visit(tile, previous, depth + 1);
      }
      return best;
    };
    return this.neighbors[start].map(tile => tile < 0 ? 0 : visit(start, tile, 1));
  }

  /** Only value 0 of `actionFeatures`, one per action. */
  depthFeatures(world: WorldState, pac: Vec2, ghosts: GhostState[], pelletsLeft: number, scatter: boolean): number[] {
    const horizon = scatter ? SCATTER : CHASE;
    return this.depths(world, pac, ghosts, pelletsLeft, scatter).map(depth => depth / horizon);
  }

  /**
   * The guard's information as learnable inputs instead of a filter
   * (ML_INDEPENDENCE_PLAN §1). Flat `[action * 5 + k]`, every value in [0, 1],
   * all zero for a move into a wall:
   *
   * 0. escape depth / horizon (what the guard ranks by);
   * 1. 1 when the move ties for the best depth among legal moves (what the
   *    guard keeps);
   * 2. escape breadth: tiles at exactly the horizon that Pac-Man reaches
   *    strictly before every threat on a path starting with this move,
   *    / FRONTIER_CAP, clamped;
   * 3. steps the nearest threat needs to reach the destination tile,
   *    / chase horizon, clamped (1 = no threat within the horizon);
   * 4. ghost-aware distance to the nearest pellet through this move (the
   *    same closure as `pelletProgressActions`), / PELLET_CAP; 1 when none is
   *    safely reachable.
   *
   * Uses the visible state only. Threat distances beyond the chase horizon
   * read as no threat, so long pellet routes are optimistic.
   */
  actionFeatures(world: WorldState, pac: Vec2, ghosts: GhostState[], pelletsLeft: number, scatter: boolean): number[] {
    const K = ESCAPE_FEATURES_PER_ACTION;
    const out = new Array<number>(4 * K).fill(0);
    const start = this.index(pac);
    const horizon = scatter ? SCATTER : CHASE;
    const depths = this.depths(world, pac, ghosts, pelletsLeft, scatter);
    const fields = this.threatFields(ghosts);
    const threatAt = (tile: number) => {
      let m = 255;
      for (const f of fields) if (f[tile] < m) m = f[tile];
      return m;
    };
    const hasPellet = (tile: number) => {
      const x = tile % this.width, y = Math.floor(tile / this.width);
      return world.pellets[y][x] || world.powerPellets[y][x];
    };
    const legal = [0, 1, 2, 3].filter(a => this.neighbors[start][a] >= 0);
    const best = Math.max(0, ...legal.map(a => depths[a]));
    for (const a of legal) {
      const next = this.neighbors[start][a];
      const o = a * K;
      out[o] = depths[a] / horizon;
      out[o + 1] = depths[a] === best ? 1 : 0;
      out[o + 3] = Math.min(threatAt(next), CHASE) / CHASE;
      // Ghost-aware BFS through this move: a tile is open when Pac-Man
      // arrives strictly before every threat. Start is closed so the path
      // cannot turn back through it.
      const dist = new Int16Array(this.neighbors.length).fill(-1);
      dist[start] = 0;
      const queue: number[] = [];
      if (threatAt(next) > 1) { dist[next] = 1; queue.push(next); }
      let frontier = 0, pellet = -1;
      for (let i = 0; i < queue.length; i++) {
        const t = queue[i], d = dist[t];
        if (d > horizon && pellet >= 0) break;
        if (pellet < 0 && hasPellet(t)) pellet = d;
        if (d === horizon) frontier++;
        if (d >= PELLET_CAP) continue;
        for (const n of this.neighbors[t]) {
          if (n < 0 || dist[n] >= 0 || threatAt(n) <= d + 1) continue;
          dist[n] = d + 1;
          queue.push(n);
        }
      }
      out[o + 2] = Math.min(frontier, FRONTIER_CAP) / FRONTIER_CAP;
      out[o + 4] = pellet < 0 ? 1 : Math.min(pellet, PELLET_CAP) / PELLET_CAP;
    }
    return out;
  }
}
