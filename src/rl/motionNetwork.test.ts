import { expect, test } from 'vitest';
import { SeededRng } from '../engine/prng';
import { PacmanEnvironment } from '../env/environment';
import { MotionNetwork, encodeMoves, networkConfig } from './motionNetwork';

test('the target stays frozen until sync and terminal transitions have no bootstrap', () => {
  const x = new Float32Array(15);
  const model = new MotionNetwork(31);
  model.weights.fill(0);
  model.sync();
  model.weights[model.weights.length - 1] = 2;
  const restored = MotionNetwork.frozen(Array.from(model.weights));
  const transition = { input: x, reward: 100, next: [x] };
  expect(model.train([transition])).toBeCloseTo(1);
  expect(restored.train([transition])).toBeCloseTo((2 - 1 - 2 * networkConfig.gamma) ** 2);
  model.sync();
  const before = model.score(x);
  expect(model.train([{ ...transition, next: [] }])).toBeCloseTo((before - 1) ** 2);
});

test('learns a terminal reward and reloads unchanged scores across all legal moves', () => {
  const env = new PacmanEnvironment();
  env.setParams({ rulesVersion: 2, motionFeatures: true });
  const obs = env.reset(31);
  const legal = env.getLegalActionIndices();
  const moves = encodeMoves(obs, legal);
  expect(moves.length).toBe(legal.length);
  const model = new MotionNetwork(31);
  const sample = { input: moves[0], reward: 100, next: [] };
  const initial = model.train([sample]);
  for (let i = 0; i < 300; i++) model.train([sample]);
  expect(model.train([sample])).toBeLessThan(initial / 100);
  const copy = MotionNetwork.frozen(JSON.parse(JSON.stringify(Array.from(model.weights))));
  expect(moves.map(x => copy.score(x))).toEqual(moves.map(x => model.score(x)));
  expect(copy.greedy(moves, new SeededRng(5))).toBe(model.greedy(moves, new SeededRng(5)));
  expect(() => MotionNetwork.frozen([NaN])).toThrow();
});

test('a fourfold rate reduction scales the first Adam update with a fixed batch', () => {
  const original = new MotionNetwork(43);
  const slow = new MotionNetwork(43);
  const start = original.weights.slice();
  const input = new Float32Array(15).fill(0.5);
  const batch = [{ input, reward: -50, next: [input] }];
  expect(() => slow.train(batch, 0)).toThrow('Invalid Adam rate');
  expect(slow.train(batch)).toBe(original.train(batch, 0.001));
  expect(slow.weights).not.toEqual(start);
  original.weights.forEach((value, i) => {
    expect(slow.weights[i] - start[i]).toBeCloseTo((value - start[i]) / 4, 12);
  });
});
