import { expect, test } from 'vitest';
import { SeededRng } from '../engine/prng';
import { PacmanEnvironment } from '../env/environment';
import { LINEAR_HYPER_DEFAULTS } from './hyperDefaults';
import { LinearQLearningAgent } from './linearQlearning';
import { voteGreedy } from './voting';

const policy = (weights: (i: number) => number) => {
  const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, undefined, true);
  agent.w.forEach((_, i) => { agent.w[i] = weights(i); });
  return agent;
};
const board = () => {
  const env = new PacmanEnvironment();
  env.setParams({ escapeFeatures: true });
  env.reset(7);
  return env;
};

test.each([
  ['distinct weights', (i: number) => Math.sin(i * 7 + 1)],
  ['all-zero weights, where every decision is a tie', () => 0],
])('one policy, or copies of it, votes for the moves it plays alone: %s', (_name, weights) => {
  const agent = policy(weights);
  const env = board();
  const alone = new SeededRng(3), one = [new SeededRng(3)], three = [3, 3, 3].map(s => new SeededRng(s));
  for (let step = 0; step < 200; step++) {
    const obs = env.observe(), legal = env.getLegalActionIndices();
    const action = agent.actGreedy(obs, legal, () => alone.next());
    expect(voteGreedy([agent], obs, legal, one)).toEqual({ action, votes: 1, tied: false });
    expect(voteGreedy([agent, agent, agent], obs, legal, three)).toEqual({ action, votes: 3, tied: false });
    if (env.step(action).done) break;
  }
});

test('the majority wins, and equal votes go to the earliest member', () => {
  const env = board();
  const obs = env.observe(), legal = env.getLegalActionIndices();
  // Pellet direction (feature 2) liked or disliked: two policies that disagree.
  const likes = policy(i => (i === 2 ? 1 : 0)), dislikes = policy(i => (i === 2 ? -1 : 0));
  const rngs = () => [1, 1, 1, 1].map(s => new SeededRng(s));
  const toward = obs.nearestPelletDir;
  expect(legal).toHaveLength(2);
  expect(voteGreedy([dislikes, likes, likes], obs, legal, rngs())).toEqual({ action: toward, votes: 2, tied: false });
  expect(voteGreedy([likes, dislikes], obs, legal, rngs())).toEqual({ action: toward, votes: 1, tied: true });
  const away = voteGreedy([dislikes, likes], obs, legal, rngs());
  expect(away).toMatchObject({ votes: 1, tied: true });
  expect(away.action).not.toBe(toward);
});

test('policies that read different features cannot vote together', () => {
  const env = board();
  const plain = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS);
  expect(() => voteGreedy([policy(() => 1), plain], env.observe(), env.getLegalActionIndices(), [new SeededRng(1), new SeededRng(1)]))
    .toThrow(/same features/);
});
