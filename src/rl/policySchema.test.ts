import { describe, expect, test } from 'vitest';
import shipped from '../../policies/linear-endgame-seed31.json';
import routePolicy from '../../policies/linear-route-seed7.json';
import { PacmanEnvironment } from '../env/environment';
import { MAZES, mazeFingerprint } from '../mazes/mazes';
import { LINEAR_HYPER_DEFAULTS } from './hyperDefaults';
import { LinearQLearningAgent } from './linearQlearning';
import { loadAgent } from './lookahead';
import { buildLinearAgent, preparePolicyEnv, readLinearPolicySchema, requirePolicyEnv } from './policySchema';

const otherMaze = MAZES.find((maze) => maze.id !== 'pacman-classic')!.id;

/** A policy file as it looks after JSON, with distinct nonzero weights. */
function policyFile(corridor: boolean, escape: boolean, mazeId = 'pacman-classic', numGhosts = 2) {
  const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, corridor, { train: 'none', play: 'escape' }, escape);
  const data = JSON.parse(JSON.stringify(agent.serialize(mazeId, numGhosts)));
  data.weights = [data.weights[0].map((_: number, i: number) => (i + 1) / 8)];
  return data;
}

describe('readLinearPolicySchema', () => {
  test.each([
    [6, false, false, 9],
    [7, true, false, 10],
    [8, false, true, 14],
    [9, true, true, 15],
  ])('schema %i round-trips through a built agent', (version, corridorExitFeature, escapeFeatures, featureCount) => {
    const data = policyFile(corridorExitFeature, escapeFeatures, otherMaze, 3);
    const { agent, schema, envParams } = buildLinearAgent(data);
    expect(schema).toEqual({
      version, rulesVersion: 1, corridorExitFeature, escapeFeatures, featureCount, mazeId: otherMaze, numGhosts: 3,
      actions: { train: 'none', play: 'escape' },
    });
    expect(envParams).toEqual({ mazeId: otherMaze, numGhosts: 3, corridorExitFeature, escapeFeatures });
    expect(agent.serialize(otherMaze, 3).weights).toEqual(data.weights);
  });

  test.each([['endgame', shipped], ['route', routePolicy]])('accepts the bundled %s policy', (_name, data) => {
    expect(readLinearPolicySchema(data)).toMatchObject({ ok: true, schema: { mazeId: 'pacman-classic', numGhosts: 2 } });
  });

  test('a strict checkpoint selects rules v2 and fixed legacy evaluators refuse it', () => {
    const data = { ...policyFile(false, false), rulesVersion: 2 };
    const loaded = buildLinearAgent(data);
    const env = new PacmanEnvironment();
    expect(loaded.schema.rulesVersion).toBe(2);
    expect(() => preparePolicyEnv(env, loaded)).toThrow(/rules version/);
    env.setParams({ rulesVersion: 2 });
    expect(() => preparePolicyEnv(env, loaded)).not.toThrow();
  });

  test('requires matching geometry even for the same maze ID and makes old layouts explicit transfers', () => {
    const data = policyFile(false, true, 'proc-102');
    expect(data.mazeFingerprint).toBe(mazeFingerprint('proc-102'));
    expect(() => buildLinearAgent(data)).not.toThrow();
    expect(() => buildLinearAgent({ ...data, mazeFingerprint: 'old-layout' })).toThrow(/fingerprint differs/);
    expect(() => buildLinearAgent({ ...data, mazeFingerprint: undefined })).toThrow(/has no maze fingerprint/);
    expect(() => buildLinearAgent({ ...data, mazeFingerprint: 'old-layout' }, { allowTransfer: true })).not.toThrow();
  });

  test.each<[string, Record<string, unknown>, RegExp]>([
    ['a tabular file', { algorithm: 'qlearning' }, /algorithm/],
    ['no version', { version: undefined }, /version is missing/],
    ['an old version', { version: 5 }, /version 5 is not supported/],
    ['a future version', { version: 10 }, /version 10 is not supported/],
    ['an escape flag against its version', { escapeFeatures: false }, /contradicts/],
    ['a non-boolean escape flag', { escapeFeatures: 1 }, /not a boolean/],
    ['no maze', { mazeId: undefined }, /mazeId is missing/],
    ['an unknown maze', { mazeId: 'nowhere' }, /"nowhere" is not a known maze/],
    ['another rules version', { rulesVersion: 999 }, /rules version/],
    ['a fractional ghost count', { numGhostsEncoded: 1.5 }, /numGhostsEncoded/],
    ['half an action pair', { playActions: undefined }, /action sets/],
    ['weights for another schema', { weights: [new Array(9).fill(0)] }, /14 features but the file has 9/],
    ['no weights', { weights: undefined }, /one shared vector/],
    ['no hyperparameters', { hyper: undefined }, /hyper is missing/],
    ['non-finite weights', { weights: [new Array(14).fill(null)] }, /not finite/],
  ])('rejects %s with a reason', (_name, change, reason) => {
    expect(() => buildLinearAgent({ ...policyFile(false, true), ...change })).toThrow(reason);
  });

  test.each([null, [], 'policy', 3])('rejects %j, which is not an object', (data) => {
    expect(readLinearPolicySchema(data)).toEqual({ ok: false, reason: 'not a JSON object' });
  });
});

test('building copies the caller\'s hyperparameters and reset restores the chosen action sets', () => {
  const hyper = { ...LINEAR_HYPER_DEFAULTS, epsilon: 0.42 };
  const { agent } = buildLinearAgent(policyFile(false, true), { hyper, defaultActions: { train: 'endgame', play: 'verified-endgame' } });
  expect(agent.hyper.epsilon).toBe(0.42);
  agent.setHyperparameter('epsilon', 0.1);
  expect(hyper.epsilon).toBe(0.42);
  expect([agent.trainActions, agent.playActions]).toEqual(['none', 'escape']);
  agent.reset();
  expect([agent.trainActions, agent.playActions]).toEqual(['endgame', 'verified-endgame']);
  expect(agent.serialize('pacman-classic', 2).weights[0]).toHaveLength(14);
});

test('a tool environment gets the policy features, or a refusal that leaves it alone', () => {
  const env = new PacmanEnvironment();
  preparePolicyEnv(env, buildLinearAgent(policyFile(false, true)));
  env.reset(1);
  expect(env.params.escapeFeatures).toBe(true);
  expect(env.observe().escapeActionFeatures).toBeDefined();

  const fresh = new PacmanEnvironment();
  const before = structuredClone(fresh.params);
  expect(() => preparePolicyEnv(fresh, buildLinearAgent(policyFile(false, true, otherMaze)))).toThrow(/trained on maze/);
  expect(() => preparePolicyEnv(fresh, buildLinearAgent(policyFile(false, true, 'pacman-classic', 3)))).toThrow(/trained with 3 ghosts/);
  expect(fresh.params).toEqual(before);
  const read = readLinearPolicySchema(shipped);
  if (!read.ok) throw new Error(read.reason);
  expect(() => requirePolicyEnv(read.schema, { mazeId: 'pacman-classic', numGhosts: 2 })).not.toThrow();
});

test('the lookahead tools refuse policies outside their fixed observation', () => {
  expect(() => loadAgent(policyFile(false, false))).not.toThrow();
  expect(() => loadAgent(policyFile(false, true))).toThrow(/default features/);
  expect(() => loadAgent(policyFile(false, false, otherMaze))).toThrow(/trained on maze/);
  expect(() => loadAgent(policyFile(false, false, 'pacman-classic', 1))).toThrow(/trained with 1 ghosts/);
});
