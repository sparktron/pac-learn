import { afterEach, expect, test } from 'vitest';
import { STATIC_MAZES } from '../mazes/mazes';
import { PacmanEnvironment, defaultParams } from '../env/environment';
import { SeededRng } from '../engine/prng';
import { FrozenLookaheadPlayer, incompatibleLookahead } from './frozenPlayer';
import frozen from './frozenLookahead.json';
import { loadAgent, play, type Head } from '../../scripts/teacher';
import { LINEAR_HYPER_DEFAULTS } from './hyperDefaults';
import type { SerializedLinearPolicy } from './linearQlearning';
import type { Action } from '../engine/types';

const doorway = STATIC_MAZES[0].grid[12];
afterEach(() => { doorway[13] = doorway[14] = 2; });

test('frozen browser player matches headless actions through termination and leaves live RNG untouched', () => {
  doorway[13] = doorway[14] = 0; // the archive was played before the house doorway was closed
  const planner = new SeededRng(876215);
  // Original frozen confirmation artifact (before the shared-code extraction).
  const archived = [
    [1653365223, 1, 0, 137, 161], [2305097826, 2, 1, 283, 67],
    [552805277, 1, 0, 100, 193], [509676839, 0, 0, 330, 58],
    [3622397278, 2, 0, 309, 52], [552805277, 1, 0, 100, 193],
    [1046531261, 2, 0, 337, 57], [989016574, 5, 0, 368, 30],
    [98865437, 1, 0, 281, 76], [2288372972, 1, 0, 401, 24],
    [2391453380, 0, 0, 479, 0], [1094954414, 1, 0, 444, 0],
  ];
  let triggers = 0, changes = 0;
  for (let i = 0; i < 12; i++) {
    const seed = 61000000 + i, plannerSeed = planner.int(2 ** 32);
    const env = new PacmanEnvironment();
    env.reset(seed);
    const player = new FrozenLookaheadPlayer(seed ^ 0xE0A1, plannerSeed);
    const actual: Action[] = [], expected: Action[] = [];
    const reference = play(loadAgent({ ...frozen.policy, timestamp: '', hyper: { ...LINEAR_HYPER_DEFAULTS } } as SerializedLinearPolicy),
      frozen.head as Head, 'corrected', seed, plannerSeed, undefined, undefined, a => expected.push(a));
    expect([reference.actionHash, reference.queries, reference.changes, reference.live, reference.left])
      .toEqual(archived[i]);
    let result;
    do {
      const untouched = env.fork();
      const d = player.decide(env);
      expect(env.fork().nextRand()).toBe(untouched.fork().nextRand());
      actual.push(d.selected);
      triggers += Number(d.triggered);
      changes += Number(d.original !== d.selected);
      result = env.step(d.selected);
      expect(result).toEqual(untouched.step(d.selected));
    } while (!result.done);
    expect(actual).toEqual(expected);
    expect(env.pelletsLeft).toBe(reference.left);
  }
  expect(triggers).toBe(17);
  expect(changes).toBe(1);
});

test('compatibility pins dynamics but allows reward changes', () => {
  expect(incompatibleLookahead(defaultParams)).toEqual([]);
  expect(incompatibleLookahead({ ...defaultParams, numGhosts: 3, pacmanSpeed: 2 })).toEqual(['numGhosts=2', 'pacmanSpeed=1']);
  expect(incompatibleLookahead({ ...defaultParams, reward: { ...defaultParams.reward, winBonus: 123 } })).toEqual([]);
});

test('escape observations left on by a loaded policy do not change the frozen player', () => {
  const run = (escapeFeatures: boolean) => {
    const env = new PacmanEnvironment();
    env.setParams({ escapeFeatures });
    env.reset(61000002);
    expect(env.observe().escapeActionFeatures !== undefined).toBe(escapeFeatures);
    const player = new FrozenLookaheadPlayer(7, 11);
    const actions: Action[] = [];
    do actions.push(player.decide(env).selected); while (!env.step(actions[actions.length - 1]).done);
    return actions;
  };
  expect(incompatibleLookahead({ ...defaultParams, escapeFeatures: true })).toEqual([]);
  expect(run(true)).toEqual(run(false));
});
