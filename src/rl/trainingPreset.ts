import type { SeededRng } from '../engine/prng';
import type { PacmanEnvironment } from '../env/environment';

export const DEFAULT_TRAINING_PRESET = {
  // November 2026 audit: seed 7 full-board linear training produced 68/200 greedy wins.
  algorithm: 'linear',
  // Applied by the linear policy only. See the Dec 15 full-board study.
  routeGuard: true,
  guardedTdClip: 100,
  rewardPreset: 'default',
  seed: 7,
  endgameCurriculum: 0,
} as const;

export function initializeTrainingEpisode(
  env: PacmanEnvironment,
  seed: number,
  rng: SeededRng,
  endgameCurriculum: number = DEFAULT_TRAINING_PRESET.endgameCurriculum,
): void {
  env.reset(seed);
  if (endgameCurriculum > 0 && rng.next() < endgameCurriculum) {
    const remaining = 0.10 + rng.next() * 0.15;
    env.clearPelletsTo(remaining, () => rng.next());
    for (const ghost of env.ghosts) ghost.releaseDelay = 0;
  }
}
