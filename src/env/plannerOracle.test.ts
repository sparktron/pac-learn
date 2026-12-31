import { expect, test } from 'vitest';
import { directionToAction, type Action } from '../engine/types';
import { PacmanEnvironment, type EnvParams, type EpisodeOutcome } from './environment';
import { STRICT_RULES_VERSION } from './rulesVersion';
import { plannerSeed, SURVIVAL, survivalScores } from './survivalPlanner';

const left = directionToAction('left');
const right = directionToAction('right');

type Leaf = { outcome: EpisodeOutcome | null; steps: number };

/** Enumerate every path from a fixed first move using full forks and live step
 * semantics. No planner cutoff, transposition key, or early clear shortcut. */
function exhaustive(env: PacmanEnvironment, first: Action, horizon: number): Leaf[] {
  let nodes = 0;
  const walk = (state: PacmanEnvironment, action: Action, depth: number): Leaf[] => {
    nodes += 1;
    const child = state.fork();
    const { outcome } = child.step(action);
    if (outcome !== null || depth === horizon) return [{ outcome, steps: depth }];
    return child.getLegalActionIndices().flatMap(next => walk(child, next, depth + 1));
  };
  const leaves = walk(env, first, 1);
  expect(nodes).toBeLessThanOrEqual(SURVIVAL.budget);
  return leaves;
}

function oracleScores(env: PacmanEnvironment, candidates: Action[], legacyTimeoutCredit = false) {
  const horizon = SURVIVAL.depth + 1;
  return new Map(candidates.map(action => {
    let score = 0;
    for (let sample = 0; sample < SURVIVAL.samples; sample += 1) {
      const leaves = exhaustive(env.fork(plannerSeed(env, sample)), action, horizon);
      score += Math.max(0, ...leaves.map(({ outcome, steps }) =>
        outcome === 'clear' || (legacyTimeoutCredit && outcome === 'timeout')
          ? horizon : outcome === 'capture' ? steps - 1 : steps));
    }
    return [action, score];
  }));
}

function board(seed: number, cap: number, pelletX: number, params: Partial<EnvParams> = {}) {
  const env = new PacmanEnvironment();
  env.setParams({ rulesVersion: STRICT_RULES_VERSION, numGhosts: 0, maxEpisodeSteps: cap, ...params });
  env.reset(seed);
  env.world.pellets.forEach(row => row.fill(false));
  env.world.powerPellets.forEach(row => row.fill(false));
  env.world.pellets[23][pelletX] = true;
  env.pelletsLeft = env.totalPellets = 1;
  env.powerPelletsLeft = 0;
  return env;
}

function top(scores: Map<Action, number>): Action[] {
  const best = Math.max(...scores.values());
  return [...scores.keys()].filter(a => scores.get(a) === best);
}

test('the strict search and exhaustive oracle agree on short stochastic endgames', () => {
  const prior = { ...SURVIVAL };
  Object.assign(SURVIVAL, { depth: 4, samples: 2, budget: 160 });
  try {
    for (const seed of [7, 31, 43, 71, 89, 103]) {
      for (const cap of [2, 6]) {
        const age = seed % 7;
        const env = board(seed, age + cap, 16, { numGhosts: 2, ghostAIType: 'hybrid', ghostSpeed: 0.95 });
        env.stepCount = age;
        env.ghosts.forEach((g, i) => Object.assign(g, { pos: { x: i ? 17 : 11, y: 23 }, inBox: false, releaseDelay: 0 }));
        const candidates = env.getLegalActionIndices();
        const before = env.saveState();
        const actual = survivalScores(env, candidates);
        const expected = oracleScores(env, candidates);
        expect(actual).toEqual(expected);
        expect(top(actual)).toEqual(top(expected));
        expect(env.saveState()).toEqual(before);
        const legacy = env.fork();
        legacy.setParams({ rulesVersion: 1 });
        expect(survivalScores(legacy, candidates)).toEqual(oracleScores(legacy, candidates, true));
      }
    }
  } finally {
    Object.assign(SURVIVAL, prior);
  }
});

test('a one-tick cap exposes the legacy planner tie and strict ranking follows the remaining pellet', () => {
  const prior = { ...SURVIVAL };
  Object.assign(SURVIVAL, { depth: 3, samples: 1, budget: 40 });
  try {
    for (const [pelletX, winner, loser] of [[12, left, right], [14, right, left]] as const) {
      const env = board(31, 1, pelletX);
      expect(exhaustive(env, winner, 4)).toEqual([{ outcome: 'clear', steps: 1 }]);
      expect(exhaustive(env, loser, 4)).toEqual([{ outcome: 'timeout', steps: 1 }]);
      expect(top(oracleScores(env, [left, right]))).toEqual([winner]);
      expect(top(survivalScores(env, [left, right]))).toEqual([winner]);
      env.setParams({ rulesVersion: 1 });
      expect(top(survivalScores(env, [left, right]))).toEqual([left, right]);
    }
  } finally {
    Object.assign(SURVIVAL, prior);
  }
});
