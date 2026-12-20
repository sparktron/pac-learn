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

// Same bounds as the Configuration panel inputs. Storage can hold values the
// UI never accepts (older builds, hand edits), so a slot outside them is dropped.
const HYPER_RANGE: Record<TuningKey, readonly [number, number]> = {
  alpha: [0, 1], gamma: [0, 1], epsilon: [0, 1], epsilonDecay: [0.9, 1],
};
const HEATMAP_LEARNING_RANGE = [0.001, 1] as const;
const HEATMAP_DECAY_RANGE = [0.9, 1] as const;

const inRange = (value: unknown, [min, max]: readonly [number, number]): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Rebuild a slot from known keys only, or null when any value is missing or out of range. */
function parseTuning(t: unknown): Tuning | null {
  if (!t || typeof t !== 'object') return null;
  const { hyper, reward, heatmapLearningRate, heatmapDecayRate } = t as Record<string, unknown>;
  if (!hyper || typeof hyper !== 'object' || !reward || typeof reward !== 'object') return null;
  const h = hyper as Record<string, unknown>;
  const r = reward as Record<string, unknown>;
  if (!TUNING_KEYS.every(k => inRange(h[k], HYPER_RANGE[k]))) return null;
  const rewardKeys = Object.keys(DEFAULT_REWARD) as (keyof EnvParams['reward'])[];
  if (!rewardKeys.every(k => finite(r[k]))) return null;
  if (!inRange(heatmapLearningRate, HEATMAP_LEARNING_RANGE) || !inRange(heatmapDecayRate, HEATMAP_DECAY_RANGE)) return null;
  return {
    hyper: Object.fromEntries(TUNING_KEYS.map(k => [k, h[k]])) as Record<TuningKey, number>,
    reward: Object.fromEntries(rewardKeys.map(k => [k, r[k]])) as EnvParams['reward'],
    heatmapLearningRate,
    heatmapDecayRate,
  };
}

export function readTuningSlots(raw: string | null): TuningSlots {
  try {
    const data = JSON.parse(raw ?? 'null');
    if (Array.isArray(data)) return Array.from({ length: 3 }, (_, i) => parseTuning(data[i]));
  } catch { /* invalid or unavailable storage */ }
  return [null, null, null];
}
