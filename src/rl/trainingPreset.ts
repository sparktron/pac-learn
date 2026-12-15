import type { RoutePlanner } from '../env/survivalPlanner';
import type { SeededRng } from '../engine/prng';
import type { PacmanEnvironment } from '../env/environment';

export const DEFAULT_TRAINING_PRESET = {
  // November 2026 audit: seed 7 full-board linear training produced 68/200 greedy wins.
  algorithm: 'linear',
  // Applied by the linear policy only. See the Dec 15 full-board study.
  routeGuard: true,
  // Planner used while training (exploration and the Bellman target).
  // 'endgame' = escape guard + ghost-aware stall routing after 40 pellet-free
  // ticks. Dec 15 Phase 4 (bench-out/planner/arms): five training seeds x
  // 1,000 games, clears vs 'escape' 4909->4972 (153M), 4926->4971 (159M) and
  // 4917->4966 (171M); timeouts 67->5; same training cost (31 s per 250k steps).
  routePlanner: 'endgame' as RoutePlanner,
  // Planner for greedy play only (evaluation, GUI watch); null = routePlanner.
  // 'verified-endgame' adds sampled-future survival search when the guard is
  // under threat. Same weights: 4985/5,000 on untouched 171M vs 4966 for
  // 'endgame' (19 paired wins, 0 losses); captures 28->9. Not used for
  // training: 23x slower (711 s vs 31 s) without better weights. Browser
  // p95/p99 0.7/1.8 ms per decision.
  playPlanner: 'verified-endgame' as RoutePlanner | null,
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
