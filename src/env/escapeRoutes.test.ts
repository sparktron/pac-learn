import { describe, expect, test, vi } from 'vitest';
import { directionToAction } from '../engine/types';
import { PacmanEnvironment } from './environment';
import { EscapeRoutes, supportsRouteGuard } from './escapeRoutes';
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

  test('exploration, bootstrap and watch use the same filter, unsupported games use all legal actions', () => {
    const env = board();
    const agent = new LinearQLearningAgent({ ...LINEAR_HYPER_DEFAULTS, epsilon: 1 }, false, true);
    const trainer = new TrainingController(env, agent);
    const update = vi.spyOn(agent, 'update');
    trainer.singleStep();
    expect(update.mock.calls[0][1]).toEqual(left);
    expect(update.mock.calls[0][5]).toEqual(policyActions(env, agent));
    expect(update.mock.calls[0][6]).toBe(100);
    env.setParams({ ghostSpeed: 1.2 });
    expect(supportsRouteGuard(env.params)).toBe(false);
    expect(policyActions(env, agent)).toEqual(env.getLegalActionIndices());
    trainer.singleStep();
    expect(update.mock.calls[1][6]).toBe(0);
  });

  test('loading old policies retains historical behavior and resetting restores the configured default', () => {
    const env = board();
    const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, true);
    const saved = agent.serialize(env.params.mazeId, 2);
    expect(saved.routeGuard).toBe(true);
    expect(agent.load({ ...saved, routeGuard: undefined }, 2)).toBe(true);
    expect(policyActions(env, agent)).toContain(right);
    agent.reset();
    expect(policyActions(env, agent)).not.toContain(right);
    const resumed = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS);
    expect(resumed.load(saved, 2)).toBe(true);
    expect(policyActions(env, resumed)).toEqual([left]);
  });
});
