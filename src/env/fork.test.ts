import { describe, it, expect } from 'vitest';
import { PacmanEnvironment } from './environment';
import { SeededRng } from '../engine/prng';
import { sampleFutures, search } from '../../scripts/teacher';
import { LinearQLearningAgent } from '../rl/linearQlearning';

describe('simulator fork', () => {
  it('isolates planner counters from live telemetry on both fork paths', () => {
    const live = new PacmanEnvironment();
    live.reset(7);
    for (const branch of [live.fork(), live.plannerFork(7)]) {
      branch.getRouteActions('endgame');
      expect(branch.routeStats.decisions).toBe(1);
      expect(live.routeStats.decisions).toBe(0);
    }
  });

  it.each([101,102,103,104])('matches transitions to termination and isolates sibling writes (%i)', seed => {
    const live = new PacmanEnvironment(), control = new PacmanEnvironment();
    for (const e of [live, control]) {
      e.setParams({ maxEpisodeSteps: 80, chaseDuration: 7, scatterDuration: 3, numPacmen: 2 });
      e.setHeatmapEnabled(true);
      e.reset(seed);
      for (let t = 0; t < 9; t++) e.step(e.getLegalActionIndices()[0]);
    }
    const branch = live.fork(), sibling = live.fork();
    sibling.clearPelletsTo(0.05);
    sibling.params.reward.deathPenalty = 0;
    for (let i = 0; i < 10; i++) if (sibling.step(sibling.getLegalActionIndices()[0]).done) break;
    expect(live.params).toEqual(control.params);
    expect(live.world.pellets).toEqual(control.world.pellets);
    expect(live.world.powerPellets).toEqual(control.world.powerPellets);
    expect(live.getPacmen()).toEqual(control.getPacmen());
    let result;
    do {
      const a = live.getLegalActionIndices()[live.stepCount % live.getLegalActionIndices().length];
      result = control.step(a);
      expect(branch.step(a)).toEqual(result);
      expect(live.step(a)).toEqual(result);
      expect(branch.ghosts).toEqual(live.ghosts);
      expect(branch.world.heatmap).toEqual(live.world.heatmap);
    } while (!result.done);
    const next = control.nextRand();
    expect(live.nextRand()).toBe(next);
    expect(branch.nextRand()).toBe(next);
  });
  it.each(['win', 'capture'])('preserves a terminal %s transition', reason => {
    const env = new PacmanEnvironment();
    env.setParams({ numGhosts: 1, enablePowerPellets: false, pacmanSpeed: 0 });
    env.reset(104);
    const pac = env.getPacmen()[0].pos;
    if (reason === 'win') {
      for (const row of env.world.pellets) row.fill(false);
      env.world.pellets[pac.y][pac.x] = true;
      env.pelletsLeft = 1;
    } else {
      Object.assign(env.ghosts[0], { pos: { ...pac }, inBox: false, releaseDelay: 0 });
    }
    const branch = env.fork(), action = env.getLegalActionIndices()[0];
    const terminal = branch.step(action);
    expect(env.stepCount).toBe(0);
    expect(env.step(action)).toEqual(terminal);
    expect(terminal.done).toBe(true);
    expect(terminal.info.captured).toBe(reason === 'capture');
    expect(terminal.info.pelletsLeft === 0).toBe(reason === 'win');
  });

  it('reuses planner futures for each candidate without drawing from the live stream', () => {
    const e = new PacmanEnvironment(); e.reset(101);
    const originalState = e.fork();
    const rng = new SeededRng(83), futures = sampleFutures(rng);
    const legal = e.getLegalActionIndices(), seen: number[] = [];
    const agent = new LinearQLearningAgent({ alpha: .02, gamma: .997, epsilon: 0,
      epsilonMin: 0, epsilonDecay: 1 });
    const run = () => search(e, agent, legal[0], legal, futures, f => {
      seen.push(f.ghost);
      return e.fork(f.ghost);
    });
    const first = run();
    expect(seen).toEqual(legal.flatMap(() => futures.map(f => f.ghost)));
    expect(e.nextRand()).toBe(originalState.nextRand());
    for (let n = 0; n < 20; n++) e.nextRand();
    expect(run()).toEqual(first);
  });
});
