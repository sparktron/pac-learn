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

test('a shorter discount changes only the future term', () => {
  const net = new MotionNetwork(71);
  net.weights.fill(0);
  net.weights[net.weights.length - 1] = 2;
  net.sync();
  const input = new Float32Array(15);
  const batch = [{ input, reward: 100, next: [input] }];
  expect(() => net.train(batch, undefined, NaN)).toThrow(/discount/);
  expect(net.train(batch, undefined, 0.95)).toBeCloseTo((2 - 1 - 0.95 * 2) ** 2);
});

test('neutral initialization keeps hidden diversity and gives all moves identical initial scores', () => {
  const net = new MotionNetwork(71);
  const old = new MotionNetwork(71, false);
  const boundary = networkConfig.inputs * networkConfig.hidden;
  expect(net.weights.slice(0, boundary)).toEqual(old.weights.slice(0, boundary));
  expect(net.weights.slice(boundary).every(x => x === 0)).toBe(true);
  const input = new Float32Array(15).fill(1);
  expect(net.score(input)).toBe(0);
  expect(old.score(input)).not.toBe(0);
  expect(net.train([{ input, reward: 100, next: [input] }])).toBe(1);
  expect(net.score(input)).toBeGreaterThan(0);
});
