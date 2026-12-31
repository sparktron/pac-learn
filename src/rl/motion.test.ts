import { expect, test } from 'vitest';
import { DIRECTIONS, DIR_VEC, directionToAction } from '../engine/types';
import { PacmanEnvironment } from '../env/environment';
import { extractFeatures, LinearQLearningAgent } from './linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from './hyperDefaults';

test('motion inputs use observed headings, active ghosts, timers and immediate walls', () => {
  const env = new PacmanEnvironment();
  env.setParams({ motionFeatures: true, rulesVersion: 2 });
  env.reset(31);
  const action = env.getLegalActionIndices()[0];
  const dir = DIRECTIONS[action];
  const v = DIR_VEC[dir];
  const pac = env.observe().pac;
  const tile = { x: pac.x + v.x, y: pac.y + v.y };
  for (const ghost of env.ghosts) ghost.inBox = true;
  const ghost = env.ghosts[0];
  Object.assign(ghost, { pos: { ...pac }, lastDir: dir, releaseDelay: 0, edibleTimer: 0 });
  const read = () => extractFeatures(env.observe(), action, false, false, true);
  const initial = read();
  const walls = [...env.observeAt(tile).wallMask.toString(2)].filter(bit => bit === '1').length;
  expect(initial[9]).toBeCloseTo((3 - walls) / 3);
  expect(initial[11]).toBe(0);
  ghost.inBox = false;
  expect(read()[11]).toBeCloseTo(5 / 6);
  expect(read()[12]).toBe(0);
  ghost.lastDir = DIRECTIONS.find(d => DIR_VEC[d].x === -v.x && DIR_VEC[d].y === -v.y)!;
  expect(read()[12]).toBeCloseTo(5 / 6);
  ghost.edibleTimer = 4;
  expect(read()[12]).toBe(0);
  expect(read()[13]).toBeCloseTo(5 / 12);
  env.stepCount = 8;
  env.world.pellets[tile.y][tile.x] = true;
  expect(read()[14]).toBe(0.5);
  expect(env.observe().escapeActionFeatures).toBeUndefined();
});

test('motion input is opt-in and cannot silently disappear or use route features', () => {
  const env = new PacmanEnvironment();
  const obs = env.reset(1);
  expect(obs.motionActionFeatures).toBeUndefined();
  expect(() => extractFeatures(obs, directionToAction('up'), false, false, true)).toThrow(/motion observations/);
  expect(() => new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, undefined, true, true)).toThrow(/route features/);
});
