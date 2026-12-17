import { describe, expect, test } from 'vitest';
import { directionToAction } from '../engine/types';
import { PacmanEnvironment } from './environment';
import { isRoutePlanner, pelletProgressActions, ROUTE_PLANNERS, STALL, SURVIVAL, threatWithin } from './survivalPlanner';
import { LinearQLearningAgent } from '../rl/linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from '../rl/hyperDefaults';
import { policyActions } from '../rl/trainingController';
import endgamePolicy from '../../policies/linear-endgame-seed31.json';
import routePolicy from '../../policies/linear-route-seed7.json';

const left = directionToAction('left');
const right = directionToAction('right');

function board() {
  const env = new PacmanEnvironment();
  env.reset(31);
  Object.assign(env.ghosts[0], { pos: { x: 15, y: 23 }, inBox: false, lastDir: 'left' });
  return env;
}

/** Pac-Man at (13,23) with only two pellets left, one on each side. */
function endgameBoard() {
  const env = new PacmanEnvironment();
  env.reset(31);
  env.world.pellets.forEach(row => row.fill(false));
  env.world.powerPellets.forEach(row => row.fill(false));
  env.world.pellets[23][17] = true; // 4 steps right
  env.world.pellets[23][7] = true; // 6 steps left
  env.pelletsLeft = 2;
  env.powerPelletsLeft = 0;
  return env;
}

describe('route planners', () => {
  test('every planner leaves the live game, its RNG and legal moves untouched', () => {
    for (const planner of ROUTE_PLANNERS) {
      const env = board();
      env.ghosts[1].releaseDelay = 0;
      env.stepCount = 200;
      const control = env.fork();
      env.getRouteActions(planner);
      expect(env.getLegalActionIndices()).toEqual(control.getLegalActionIndices());
      expect(env.world.pellets).toEqual(control.world.pellets);
      expect(env.ghosts).toEqual(control.ghosts);
      expect(env.step(left)).toEqual(control.step(left));
      expect(env.nextRand()).toEqual(control.nextRand());
    }
  });

  test('planner forks do not share mutable pellets, ghosts or Pac-Man state', () => {
    const env = board();
    const branch = env.plannerFork(123);
    branch.step(right);
    branch.world.pellets[1][1] = !env.world.pellets[1][1];
    expect(branch.ghosts[0].pos).not.toBe(env.ghosts[0].pos);
    expect(env.getPacmen()[0].pos).toEqual({ x: 13, y: 23 });
    expect(branch.world.pellets[1][1]).not.toBe(env.world.pellets[1][1]);
  });

  test('rescue and restrict search modes never add a move when the guard is unthreatened', () => {
    const env = new PacmanEnvironment();
    env.reset(31);
    for (const mode of ['rescue', 'restrict'] as const) {
      SURVIVAL.mode = mode;
      expect(env.getRouteActions('verified')).toEqual(env.getRouteActions('escape'));
    }
    SURVIVAL.mode = 'rescue';
  });

  test('threat radius uses maze distance and ignores ghosts in the house or frightened', () => {
    const env = board();
    expect(threatWithin(env, 2)).toBe(true);
    expect(threatWithin(env, 1)).toBe(false);
    env.ghosts[0].edibleTimer = 10;
    expect(threatWithin(env, 2)).toBe(false);
    expect(threatWithin(env, 0)).toBe(false);
  });

  test('stall routing targets the nearest pellet Pac-Man reaches before any ghost', () => {
    const env = endgameBoard();
    expect(pelletProgressActions(env, [left, right])).toEqual([right]);
    // A ghost beside the near pellet closes that route; the far pellet is safe.
    Object.assign(env.ghosts[0], { pos: { x: 18, y: 23 }, inBox: false, releaseDelay: 0, lastDir: 'left' });
    expect(pelletProgressActions(env, [left, right])).toEqual([left]);
    // Frightened ghosts are not threats.
    env.ghosts[0].edibleTimer = 10;
    expect(pelletProgressActions(env, [left, right])).toEqual([right]);
  });

  test('stall routing applies only after the stall threshold, and only among guard-allowed moves', () => {
    const env = endgameBoard();
    env.world.pellets[23][17] = false;
    env.world.pellets[23][19] = true; // right is now 6 steps, tied with left
    env.pelletsLeft = 2;
    Object.assign(env.ghosts[0], { pos: { x: 20, y: 23 }, inBox: false, releaseDelay: 0, lastDir: 'down' });
    env.stepCount = 100;
    env.lastPelletStep = 100 - STALL.steps + 1;
    const fresh = env.getRouteActions('endgame');
    expect(fresh).toEqual(env.getRouteActions('escape'));
    env.lastPelletStep = 100 - STALL.steps;
    const stalled = env.getRouteActions('endgame');
    expect(env.getRouteActions('escape')).toEqual(expect.arrayContaining(stalled));
    if (env.getRouteActions('escape').length > 1) expect(stalled).toEqual([left]);
  });

  test('lastPelletStep tracks the latest pellet and resets with the episode', () => {
    const env = new PacmanEnvironment();
    env.reset(31);
    expect(env.lastPelletStep).toBe(0);
    let ate = -1;
    for (let i = 0; i < 30 && ate < 0; i++) {
      const before = env.pelletsLeft;
      env.step(env.getLegalActionIndices()[0]);
      if (env.pelletsLeft < before) ate = env.stepCount;
    }
    expect(ate).toBeGreaterThan(0);
    expect(env.lastPelletStep).toBe(ate);
    env.reset(31);
    expect(env.lastPelletStep).toBe(0);
  });
});

describe('route planner persistence', () => {
  const agent = () => new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, true, 'endgame');

  test('policies saved before planners existed load with the escape guard', () => {
    const saved = agent().serialize('pacman-classic', 2);
    delete saved.routePlanner;
    const loaded = agent();
    expect(loaded.load(saved, 2)).toBe(true);
    expect(loaded.routePlanner).toBe('escape');
  });

  test('planner round-trips, invalid values are rejected and reset restores the default', () => {
    const a = agent();
    a.routePlanner = 'verified-endgame';
    const saved = a.serialize('pacman-classic', 2);
    const b = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, true);
    expect(b.load(saved, 2)).toBe(true);
    expect(b.routePlanner).toBe('verified-endgame');
    expect(b.load({ ...saved, routePlanner: 'oracle' as never }, 2)).toBe(false);
    expect(isRoutePlanner('oracle')).toBe(false);
    b.reset();
    expect(b.routePlanner).toBe('escape');
  });

  test('training, bootstrap and watch use the agent planner', () => {
    const env = endgameBoard();
    env.stepCount = 300;
    const a = agent();
    expect(policyActions(env, a)).toEqual(env.getRouteActions('endgame'));
    a.routeGuard = false;
    expect(policyActions(env, a)).toEqual(env.getLegalActionIndices());
  });

  test('greedy play uses playPlanner while training keeps routePlanner', () => {
    const env = endgameBoard();
    env.stepCount = 300; // stalled since step 0, so endgame routing differs
    expect(env.getRouteActions('endgame')).not.toEqual(env.getRouteActions('escape'));
    const a = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, true, 'escape', 'endgame');
    expect(policyActions(env, a)).toEqual(env.getRouteActions('escape'));
    expect(policyActions(env, a, 'train')).toEqual(env.getRouteActions('escape'));
    expect(policyActions(env, a, 'play')).toEqual(env.getRouteActions('endgame'));
    a.playPlanner = null;
    expect(policyActions(env, a, 'play')).toEqual(env.getRouteActions('escape'));
  });

  test('bundled policies load with their recorded planners', () => {
    const b = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, true);
    expect(b.load(endgamePolicy as never, 2)).toBe(true);
    expect([b.routeGuard, b.routePlanner, b.playPlanner]).toEqual([true, 'endgame', 'verified-endgame']);
    expect(b.load(routePolicy as never, 2)).toBe(true);
    expect([b.routeGuard, b.routePlanner, b.playPlanner]).toEqual([true, 'escape', null]);
  });

  test('playPlanner persists, is omitted when unset and old files play with routePlanner', () => {
    const a = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, true, 'endgame', 'verified-endgame');
    const saved = a.serialize('pacman-classic', 2);
    expect(saved.playPlanner).toBe('verified-endgame');
    const b = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, true);
    expect(b.load(saved, 2)).toBe(true);
    expect([b.routePlanner, b.playPlanner]).toEqual(['endgame', 'verified-endgame']);
    expect(b.load({ ...saved, playPlanner: 'oracle' as never }, 2)).toBe(false);
    const old = { ...saved };
    delete old.playPlanner;
    expect(b.load(old, 2)).toBe(true);
    expect(b.playPlanner).toBeNull();
    expect('playPlanner' in b.serialize('pacman-classic', 2)).toBe(false);
    a.playPlanner = 'escape';
    a.reset();
    expect(a.playPlanner).toBe('verified-endgame');
  });
});
