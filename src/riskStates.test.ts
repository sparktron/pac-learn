// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { captureCounts, collectGame, HORIZON, leastCaptured } from '../scripts/lib/riskStates';
import { SeededRng } from './engine/prng';
import { PacmanEnvironment } from './env/environment';
import { buildLinearAgent, preparePolicyEnv } from './rl/policySchema';

const policy = JSON.parse(readFileSync('policies/linear-endgame-seed31.json', 'utf8'));
const loaded = buildLinearAgent(policy, { hyper: policy.hyper });
const env = new PacmanEnvironment();
preparePolicyEnv(env, loaded);
const strip = ({ cost: _cost, ...game }: ReturnType<typeof collectGame>) => game;

test('labels are reproducible, extend with more futures and leave the source game alone', () => {
  const seed = 42;
  const few = strip(collectGame(env, loaded.agent, seed, 2, 2));
  const many = strip(collectGame(env, loaded.agent, seed, 5, 2));
  expect(few.states.length).toBeGreaterThan(0);
  expect(many.states.map(s => ({ ...s, actions: s.actions.map(a => ({ ...a, futures: a.futures.slice(0, 2) })) }))).toEqual(few.states);

  const ties = new SeededRng(seed ^ 0xE0A1);
  let result, obs = env.reset(seed);
  do {
    result = env.step(loaded.agent.actGreedy(obs, env.getLegalActionIndices(), () => ties.next()));
    obs = result.obs;
  } while (!result.done);
  expect([few.steps, few.left]).toEqual([result.info.step, result.info.pelletsLeft]);
  expect(Object.values(few.frequency).reduce((a, b) => a + b)).toBe(few.steps);

  for (const state of many.states) {
    expect(state.actions.map(a => a.action)).toContain(state.chosen);
    for (const { futures } of state.actions) for (const f of futures) {
      expect(f.why === 'cut' ? f.end === HORIZON : f.end <= HORIZON).toBe(true);
      expect(f.pellet === null).toBe(f.pellets === 0);
    }
  }
});

test('a branch plays the same game as the source under the same ghost seed', () => {
  // A full fork and the cheap fork used for labels must agree step by step.
  env.reset(7);
  for (let i = 0; i < 30; i++) env.step(env.getLegalActionIndices()[0]);
  const a = env.fork(99), b = env.plannerFork(99);
  for (let i = 0; i < HORIZON; i++) {
    const legal = a.getLegalActionIndices();
    const x = a.step(legal[i % legal.length]), y = b.step(legal[i % legal.length]);
    expect({ obs: y.obs, done: y.done, info: y.info }).toEqual({ obs: x.obs, done: x.done, info: x.info });
    if (x.done) break;
  }
});

test('capture counts match the recorded labels and leave the live game unchanged', () => {
  const { states } = collectGame(env, loaded.agent, 42, 8, 50);
  const ties = new SeededRng(42 ^ 0xE0A1);
  let result, risky = 0, obs = env.reset(42);
  do {
    const own = loaded.agent.actGreedy(obs, env.getLegalActionIndices(), () => ties.next());
    const label = states.find(s => s.step === env.stepCount);
    if (label) {
      const before = env.saveState();
      const counts = captureCounts(env, loaded.agent, 42, own, 8);
      expect(env.saveState()).toEqual(before);
      const recorded = new Map(label.actions.map(a => [a.action, a.futures.filter(f => f.why === 'capture').length]));
      expect(counts).toEqual(recorded.get(own) === 0 ? null : recorded);
      if (counts) risky++;
    }
    result = env.step(own);
    obs = result.obs;
  } while (!result.done);
  expect(risky).toBeGreaterThan(0);
});

test('a safer move replaces the learner move only when it has fewer captures', () => {
  const obs = env.reset(42);
  const [own, other] = env.getLegalActionIndices();
  const ties = new SeededRng(1);
  expect(leastCaptured(loaded.agent, obs, new Map([[own, 2], [other, 2]]), own, ties)).toBe(own);
  expect(leastCaptured(loaded.agent, obs, new Map([[own, 2], [other, 1]]), own, ties)).toBe(other);
});
