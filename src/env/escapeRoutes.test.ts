import { describe, expect, test, vi } from 'vitest';
import { directionToAction } from '../engine/types';
import { PacmanEnvironment } from './environment';
import { ESCAPE_FEATURES_PER_ACTION, EscapeRoutes, supportsRouteGuard } from './escapeRoutes';
import { LinearQLearningAgent } from '../rl/linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from '../rl/hyperDefaults';
import { TrainingController, policyActions } from '../rl/trainingController';

const right = directionToAction('right');
const left = directionToAction('left');

function board() {
  const env = new PacmanEnvironment();
  env.reset(31);
  Object.assign(env.ghosts[0], { pos: { x: 15, y: 23 }, inBox: false, lastDir: 'left' });
  return env;
}

describe('linear route guard', () => {
  test('filters an approaching threat without editing legal moves, state or randomness', () => {
    const env = board();
    const control = env.fork();
    expect(env.getLegalActionIndices()).toContain(right);
    expect(env.getRouteActions()).toEqual([left]);
    expect(env.getLegalActionIndices()).toEqual(control.getLegalActionIndices());
    expect(env.step(left)).toEqual(control.step(left));
    expect(env.nextRand()).toEqual(control.nextRand());
  });

  test('at a dead end the return path is part of the estimate', () => {
    const env = board();
    env.ghosts[0].releaseDelay = 60;
    Object.assign(env.getPacmen()[0].pos, { x: 2, y: 23 });
    const graph = new EscapeRoutes(env.world);
    const depths = (scatter: boolean) => graph.depths(env.world, env.getPacmen()[0].pos, env.ghosts, env.pelletsLeft, scatter);
    expect(depths(false)[right]).toBe(18);
    expect(depths(true)[right]).toBe(6);
    expect(env.getRouteActions()).toContain(right);
  });

  test('accounts for power, last pellet, timer expiry and both exits being threatened', () => {
    const env = board();
    env.ghosts[0].edibleTimer = 2;
    expect(env.getRouteActions()).toContain(right);
    env.ghosts[0].edibleTimer = 1;
    expect(env.getRouteActions()).not.toContain(right);
    env.world.powerPellets[23][14] = true;
    expect(env.getRouteActions()).toContain(right);
    env.world.powerPellets[23][14] = false;
    Object.assign(env.ghosts[1], { pos: { x: 11, y: 23 }, inBox: false, releaseDelay: 0, lastDir: 'right' });
    expect(env.getRouteActions()).toEqual(env.getLegalActionIndices());
    env.pelletsLeft = 1;
    env.world.pellets.forEach(row => row.fill(false));
    env.world.pellets[23][14] = true;
    expect(env.getRouteActions()).toEqual([right]);
    expect(env.step(right).info).toMatchObject({ captured: false, pelletsLeft: 0 });
  });

  test('unsupported games use all legal actions and preserve the training clip', () => {
    const env = board();
    const agent = new LinearQLearningAgent({ ...LINEAR_HYPER_DEFAULTS, epsilon: 1 }, false, { train: 'escape', play: 'escape' });
    const trainer = new TrainingController(env, agent);
    const update = vi.spyOn(agent, 'update');
    trainer.singleStep();
    expect(update.mock.calls[0][1]).toEqual(left);
    expect(update.mock.calls[0][5]).toEqual(policyActions(env, agent));
    expect(update.mock.calls[0][6]).toBe(100);
    env.setParams({ ghostSpeed: 1.2 });
    trainer.startEpisode(42);
    expect(supportsRouteGuard(env.params)).toBe(false);
    expect(policyActions(env, agent)).toEqual(env.getLegalActionIndices());
    trainer.singleStep();
    expect(update.mock.calls[1][6]).toBe(100);
  });

  test('loading old policies retains historical behavior and resetting restores the configured default', () => {
    const env = board();
    const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, { train: 'escape', play: 'escape' });
    const saved = agent.serialize(env.params.mazeId, 2);
    expect([saved.trainActions, saved.playActions]).toEqual(['escape', 'escape']);
    // A file from before the route guard carries neither the pair nor routeGuard.
    expect(agent.load({ ...saved, trainActions: undefined, playActions: undefined }, 2)).toBe(true);
    expect(policyActions(env, agent)).toContain(right);
    agent.reset();
    expect(policyActions(env, agent)).not.toContain(right);
    const resumed = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS);
    expect(resumed.load(saved, 2)).toBe(true);
    expect(policyActions(env, resumed)).toEqual([left]);
  });
});

describe('escape-route features', () => {
  const K = ESCAPE_FEATURES_PER_ACTION;
  const slice = (values: readonly number[], action: number) => values.slice(action * K, action * K + K);

  test('are attached only when enabled and leave dynamics and randomness unchanged', () => {
    const env = board();
    const plain = env.fork();
    expect(plain.observe().escapeActionFeatures).toBeUndefined();
    env.setParams({ escapeFeatures: true });
    const values = env.observe().escapeActionFeatures!;
    expect(values).toHaveLength(4 * K);
    expect(values.every(v => v >= 0 && v <= 1)).toBe(true);
    const legal = env.getLegalActionIndices();
    for (let a = 0; a < 4; a++) if (!legal.includes(a as never)) expect(slice(values, a)).toEqual([0, 0, 0, 0, 0]);
    const { obs, ...rest } = env.step(left);
    const { obs: plainObs, ...plainRest } = plain.step(left);
    expect(rest).toEqual(plainRest);
    expect(plainObs.escapeActionFeatures).toBeUndefined();
    expect(obs.escapeActionFeatures).toHaveLength(4 * K);
    expect({ ...obs, escapeActionFeatures: undefined }).toEqual({ ...plainObs, escapeActionFeatures: undefined });
    expect(env.nextRand()).toEqual(plain.nextRand());
  });

  test('depth alone is the first of the five values, for walls too', () => {
    const env = board();
    const ghost = env.fork();
    env.setParams({ escapeFeatures: true });
    ghost.setParams({ escapeFeatures: 'depth' });
    for (let step = 0; step < 40; step++) {
      const full = env.observe().escapeActionFeatures!;
      expect(ghost.observe().escapeActionFeatures).toEqual([0, 1, 2, 3].map(a => full[a * K]));
      const action = env.getLegalActionIndices()[step % env.getLegalActionIndices().length];
      if (env.step(action).done) break;
      ghost.step(action);
    }
  });

  test('encode what the guard keeps and why', () => {
    const env = board();
    env.setParams({ escapeFeatures: true });
    const values = env.observe().escapeActionFeatures!;
    const keep = env.getRouteActions('escape');
    for (const a of env.getLegalActionIndices()) expect(slice(values, a)[1]).toBe(keep.includes(a) ? 1 : 0);
    // The ghost approaches from the right: that move is shallower, sooner
    // threatened and narrower than the escape to the left.
    const [r, l] = [slice(values, right), slice(values, left)];
    expect(r[0]).toBeLessThan(l[0]);
    expect(r[3]).toBeLessThan(l[3]);
    expect(r[2]).toBeLessThanOrEqual(l[2]);
    // With pellets on both sides the left one is the only safe route.
    expect(l[4]).toBeLessThan(1);
  });

  test('pellet distance counts the move itself and ignores pellets behind a threat', () => {
    const env = board();
    env.ghosts[0].releaseDelay = 60;
    env.world.pellets.forEach(row => row.fill(false));
    env.world.powerPellets.forEach(row => row.fill(false));
    env.world.pellets[23][16] = true;
    const pac = env.getPacmen()[0].pos;
    const graph = new EscapeRoutes(env.world);
    const features = () => graph.actionFeatures(env.world, pac, env.ghosts, 1, false);
    const distRight = 16 - pac.x;
    expect(slice(features(), right)[4]).toBeCloseTo(distRight / 40);
    expect(slice(features(), left)[4]).toBeGreaterThan(distRight / 40);
    Object.assign(env.ghosts[1], { pos: { x: 17, y: 23 }, inBox: false, releaseDelay: 0, lastDir: 'left' });
    expect(slice(features(), right)[4]).toBe(1);
  });
});
