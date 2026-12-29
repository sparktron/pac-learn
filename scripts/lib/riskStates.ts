/**
 * Phase 3 risk labels (ML_REVIEW_2026-12-17): sample learner decisions from
 * source games, then play every legal move forward under the same ghost seeds.
 */
import { SeededRng } from '../../src/engine/prng';
import type { Action } from '../../src/engine/types';
import type { PacmanEnvironment } from '../../src/env/environment';
import type { Observation } from '../../src/env/observation';
import { extractFeatures, type LinearQLearningAgent } from '../../src/rl/linearQlearning';

export const HORIZON = 16;
export const CATEGORIES = ['risky', 'stall', 'junction', 'ordinary'] as const;
export type Category = (typeof CATEGORIES)[number];
/** Steps without a pellet that count as a stall. */
export const STALL_STEPS = 30;

/** One future: `end` is the step it stopped at, `why` is 'cut' at the horizon
 *  (unfinished game, not a survival to the end). `pellet` is the step of the
 *  first pellet, null when none was eaten before `end`. */
export interface Future { end: number; why: 'capture' | 'clear' | 'timeout' | 'cut'; pellets: number; pellet: number | null }
export interface RiskState {
  step: number;
  category: Category;
  chosen: Action;
  state: Record<string, unknown>;
  actions: Array<{ action: Action; depth: number; features: number[]; escape: number[]; futures: Future[] }>;
}
export interface SourceGame {
  seed: number;
  outcome: 'capture' | 'clear' | 'timeout';
  steps: number;
  left: number;
  /** Decisions of each category in the whole game: sampled states stand for
   *  these, so natural-frequency weights are frequency / sampled. */
  frequency: Record<Category, number>;
  states: RiskState[];
  cost: { sourceMs: number; branchMs: number; branchSteps: number };
}

function playOut(state: PacmanEnvironment, first: Action, ghostSeed: number, agent: LinearQLearningAgent): Future {
  const env = state.plannerFork(ghostSeed);
  const ties = new SeededRng(ghostSeed ^ 0xE0A1);
  const before = env.pelletsLeft;
  let pellet: number | null = null;
  let result = env.step(first);
  for (let tick = 1; ; tick++) {
    if (pellet === null && env.pelletsLeft < before) pellet = tick;
    if (result.done || tick === HORIZON) {
      const why = result.info.captured ? 'capture' : env.pelletsLeft === 0 ? 'clear' : result.done ? 'timeout' : 'cut';
      return { end: tick, why, pellets: before - env.pelletsLeft, pellet };
    }
    result = env.step(agent.actGreedy(result.obs, env.getLegalActionIndices(), () => ties.next()));
  }
}

/** Planning seeds for one decision. They never read the live game's stream. */
function ghostSeedsAt(seed: number, step: number, futures: number): number[] {
  const seeds = new SeededRng(seed ^ Math.imul(step + 1, 0x9E3779B1));
  return Array.from({ length: futures }, () => Math.floor(seeds.next() * 2 ** 32));
}

/** Captures within the horizon, over `futures` futures of each move. Null when
 *  the learner's own move has none: no other move can then be safer. */
export function captureCounts(env: PacmanEnvironment, agent: LinearQLearningAgent, seed: number, own: Action, futures: number): Map<Action, number> | null {
  const seeds = ghostSeedsAt(seed, env.stepCount, futures);
  const count = (action: Action) => seeds.filter(s => playOut(env, action, s, agent).why === 'capture').length;
  const risk = count(own);
  return risk === 0 ? null : new Map(env.getLegalActionIndices().map(a => [a, a === own ? risk : count(a)]));
}

/** The move with the fewest captures; the learner's own move wins ties. */
export function leastCaptured(agent: LinearQLearningAgent, obs: Observation, counts: Map<Action, number>, own: Action, ties: SeededRng): Action {
  const best = Math.min(...counts.values());
  return best === counts.get(own) ? own
    : agent.actGreedy(obs, [...counts.keys()].filter(a => counts.get(a) === best), () => ties.next());
}

/** Play one source game and label up to `perCategory` random decisions of each
 *  category. More futures extend the same seed list. A guided game plays the
 *  least-captured move, to reach states the learner alone dies before;
 *  `chosen` is still the learner's own move. */
export function collectGame(env: PacmanEnvironment, agent: LinearQLearningAgent, seed: number, futures: number, perCategory: number, guided = false): SourceGame {
  const started = performance.now();
  const ties = new SeededRng(seed ^ 0xE0A1);
  const pick = new SeededRng(seed ^ 0x5A3B1E);
  const swaps = new SeededRng(seed ^ 0x3C6EF3);
  const frequency: Record<Category, number> = { risky: 0, stall: 0, junction: 0, ordinary: 0 };
  const kept: Record<Category, Array<{ env: PacmanEnvironment; chosen: Action }>> = { risky: [], stall: [], junction: [], ordinary: [] };
  let obs = env.reset(seed);
  let result;
  do {
    const legal = env.getLegalActionIndices();
    const chosen = agent.actGreedy(obs, legal, () => ties.next());
    // Categories use only what is visible at the decision, never the outcome.
    const category: Category = !env.getRouteActions('escape').includes(chosen) ? 'risky'
      : env.stepCount - env.lastPelletStep >= STALL_STEPS ? 'stall'
        : legal.length > 2 ? 'junction' : 'ordinary';
    const slot = frequency[category] < perCategory ? frequency[category] : pick.int(frequency[category] + 1);
    frequency[category]++;
    if (slot < perCategory) kept[category][slot] = { env: env.fork(), chosen };
    const counts = guided ? captureCounts(env, agent, seed, chosen, futures) : null;
    result = env.step(counts ? leastCaptured(agent, obs, counts, chosen, swaps) : chosen);
    obs = result.obs;
  } while (!result.done);
  const branching = performance.now();
  let branchSteps = 0;
  const states = CATEGORIES.flatMap(category => kept[category].map(({ env: at, chosen }): RiskState => {
    const ghostSeeds = ghostSeedsAt(seed, at.stepCount, futures);
    const view = at.observe();
    const pac = at.getPacmen()[0].pos;
    const graph = at.escapeGraph();
    const args = [at.world, pac, at.ghosts, at.pelletsLeft, at.isScatterPhase()] as const;
    const depths = graph.depths(...args);
    const escape = graph.actionFeatures(...args);
    return {
      step: at.stepCount, category, chosen,
      state: { pac, heading: at.getPacLastDir(), lastAction: view.lastAction, scatter: at.isScatterPhase(), left: at.pelletsLeft,
        power: at.powerPelletsLeft, sincePellet: at.stepCount - at.lastPelletStep, ghosts: at.ghosts },
      actions: at.getLegalActionIndices().map(action => {
        const outcomes = ghostSeeds.map(ghostSeed => playOut(at, action, ghostSeed, agent));
        for (const outcome of outcomes) branchSteps += outcome.end;
        return { action, depth: depths[action], features: Array.from(extractFeatures(view, action)),
          escape: escape.slice(action * 5, action * 5 + 5), futures: outcomes };
      }),
    };
  }));
  const outcome = result.info.captured ? 'capture' : result.info.pelletsLeft === 0 ? 'clear' : 'timeout';
  return { seed, outcome, steps: result.info.step, left: result.info.pelletsLeft, frequency, states,
    cost: { sourceMs: branching - started, branchMs: performance.now() - branching, branchSteps } };
}
