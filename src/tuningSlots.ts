import type { EnvParams } from './env/environment';
import { DEFAULT_REWARD } from './rl/rewardPresets';

export const TUNING_STORAGE_KEY = 'pac-learn-tuning-slots-v1';
export const TUNING_KEYS = ['alpha', 'gamma', 'epsilon', 'epsilonDecay'] as const;
export type TuningKey = typeof TUNING_KEYS[number];
export type Tuning = {
  reward: EnvParams['reward'];
  hyper: Record<TuningKey, number>;
  heatmapLearningRate: number;
  heatmapDecayRate: number;
};
export type TuningSlots = (Tuning | null)[];

export function readTuningSlots(raw: string | null): TuningSlots {
  try {
    const data = JSON.parse(raw ?? 'null');
    if (Array.isArray(data)) {
      return Array.from({ length: 3 }, (_, i) => {
        const t = data[i];
        if (!t || !TUNING_KEYS.every(k => Number.isFinite(t.hyper?.[k]))
          || !Object.keys(DEFAULT_REWARD).every(k => Number.isFinite(t.reward?.[k]))
          || !Number.isFinite(t.heatmapLearningRate) || !Number.isFinite(t.heatmapDecayRate)) return null;
        return t as Tuning;
      });
    }
  } catch { /* invalid or unavailable storage */ }
  return [null, null, null];
}
