import { describe, expect, test } from 'vitest';
import { directionToAction } from '../engine/types';
import { PacmanEnvironment, type EnvParams } from './environment';
import { STRICT_RULES_VERSION } from './rulesVersion';

const right = directionToAction('right');

function board(params: Partial<EnvParams> = {}) {
  const env = new PacmanEnvironment();
  env.setParams({ rulesVersion: STRICT_RULES_VERSION, numGhosts: 1, maxEpisodeSteps: 1, ...params });
  env.reset(31);
  env.world.pellets.forEach(row => row.fill(false));
  env.world.powerPellets.forEach(row => row.fill(false));
  env.pelletsLeft = env.totalPellets = 1;
  env.powerPelletsLeft = 0;
  return env;
}

function setGhost(env: PacmanEnvironment, x: number, extra: Partial<PacmanEnvironment['ghosts'][number]> = {}) {
  Object.assign(env.ghosts[0], { pos: { x, y: 23 }, inBox: false, releaseDelay: 0, ...extra });
}

describe('strict episode rules', () => {
  test.each([0, 1, 2])('contact wins over a final regular pellet at speed %i', speed => {
    const env = board({ pacmanSpeed: speed, ghostSpeed: speed });
    const x = speed === 0 ? 13 : 14;
    env.world.pellets[23][x] = true;
    setGhost(env, x);
    const legacy = env.fork();
    legacy.setParams({ rulesVersion: 1 });
    expect(legacy.step(right).outcome).toBe('clear');
    const result = env.step(right);
    expect(result).toMatchObject({ outcome: 'capture', done: true, info: { captured: true, pelletsLeft: 0 } });
    expect(result.info.score).toBe(env.params.reward.pelletReward);
  });

  test.each([0, 1, 2])('a strength-1 final power pellet protects Pac through contact at speed %i', speed => {
    const env = board({ pacmanSpeed: speed, ghostSpeed: speed, powerPelletDuration: 1 });
    const x = speed === 0 ? 13 : 14;
    env.world.powerPellets[23][x] = true;
    env.powerPelletsLeft = 1;
    setGhost(env, x);
    expect(env.step(right)).toMatchObject({
      outcome: 'clear',
      info: { captured: false, pelletsLeft: 0, score: env.params.reward.winBonus + env.params.reward.powerPelletReward + env.params.reward.ghostEatReward },
    });
  });

  test.each([0, 1, 2])('frightened timer 1 is edible throughout a tick with ghost speed %i', ghostSpeed => {
    const env = board({ ghostSpeed, maxEpisodeSteps: 10 });
    env.world.pellets[23][17] = true;
    setGhost(env, ghostSpeed === 0 ? 14 : 15, { edibleTimer: 1, pendingReverse: true, lastDir: 'right' });
    const before = env.observe();
    expect(before.ghostTiming?.ghosts[0].frightenedTicks).toBe(1);
    expect(before.nearestGhostRel[0]?.edible).toBe(true);
    const legacy = env.fork();
    legacy.setParams({ rulesVersion: 1 });
    expect(legacy.step(right).outcome).toBe('capture');
    expect(env.step(right).outcome).toBeNull();
    expect(env.getPacmen()[0].ghostsEatenCombo).toBe(1);
    expect(env.ghosts[0].edibleTimer).toBe(0);
    expect(before.ghostTiming?.ghosts[0].frightenedTicks).toBe(1);
  });

  test('frightened and release time advance once after the whole tick', () => {
    const env = board({ ghostSpeed: 0, maxEpisodeSteps: 10 });
    env.world.pellets[23][17] = true;
    setGhost(env, 14, { edibleTimer: 1, releaseDelay: 1 });
    const before = env.observe();
    expect(before.ghostTiming?.ghosts[0]).toMatchObject({ frightenedTicks: 1, releaseTicks: 1 });
    expect(before.nearestGhostRel[0]).toBeNull();
    expect(env.step(right).outcome).toBeNull();
    expect(env.ghosts[0]).toMatchObject({ edibleTimer: 0, releaseDelay: 0 });
    env.setParams({ pacmanSpeed: 0 });
    expect(env.step(right).outcome).toBe('capture');
  });

  test('a ghost stepping onto the final pellet tile takes precedence over clear and timeout', () => {
    const env = board({ ghostSpeed: 1 });
    env.world.pellets[23][14] = true;
    setGhost(env, 15, { lastDir: 'right', pendingReverse: true });
    expect(env.step(right)).toMatchObject({ outcome: 'capture', info: { pelletsLeft: 0, step: 1 } });
  });

  test('a swap on the cap is a capture and contact checks both ghosts', () => {
    const env = board({ numGhosts: 2, ghostSpeed: 1 });
    env.world.pellets[23][17] = true;
    setGhost(env, 14, { lastDir: 'right', pendingReverse: true, edibleTimer: 1 });
    Object.assign(env.ghosts[1], { pos: { x: 14, y: 23 }, inBox: false, releaseDelay: 0, lastDir: 'right', pendingReverse: true });
    expect(env.step(right)).toMatchObject({ outcome: 'capture', info: { step: 1 } });
    expect(env.getPacmen()[0].ghostsEatenCombo).toBe(1);
  });
});
