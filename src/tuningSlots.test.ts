import { describe, expect, test } from 'vitest';
import { DEFAULT_REWARD } from './rl/rewardPresets';
import { readTuningSlots } from './tuningSlots';

const valid = () => ({
  reward: { ...DEFAULT_REWARD },
  hyper: { alpha: 0.1, gamma: 0.99, epsilon: 0.5, epsilonDecay: 0.999 },
  heatmapLearningRate: 0.03,
  heatmapDecayRate: 0.997,
});

describe('readTuningSlots', () => {
  test('returns three empty slots for missing or malformed storage', () => {
    expect(readTuningSlots(null)).toEqual([null, null, null]);
    expect(readTuningSlots('{not json')).toEqual([null, null, null]);
    expect(readTuningSlots('{"a":1}')).toEqual([null, null, null]);
  });

  test('keeps a valid slot', () => {
    expect(readTuningSlots(JSON.stringify([valid(), null]))).toEqual([valid(), null, null]);
  });

  test.each([
    ['gamma above 1', (t: ReturnType<typeof valid>) => { t.hyper.gamma = 1.5; }],
    ['negative alpha', (t: ReturnType<typeof valid>) => { t.hyper.alpha = -0.1; }],
    ['epsilonDecay below the UI minimum', (t: ReturnType<typeof valid>) => { t.hyper.epsilonDecay = 0.5; }],
    ['zero heatmap learning rate', (t: ReturnType<typeof valid>) => { t.heatmapLearningRate = 0; }],
    ['heatmap decay above 1', (t: ReturnType<typeof valid>) => { t.heatmapDecayRate = 2; }],
    ['string reward value', (t: ReturnType<typeof valid>) => { (t.reward as Record<string, unknown>).winBonus = '1000'; }],
  ])('drops a slot with %s', (_, mutate) => {
    const t = valid();
    mutate(t);
    expect(readTuningSlots(JSON.stringify([t]))[0]).toBeNull();
  });

  test('strips keys the tuning schema does not define', () => {
    const t = { ...valid(), extra: 1, hyper: { ...valid().hyper, lambda: 0.9 }, reward: { ...valid().reward, bogus: 7 } };
    expect(readTuningSlots(JSON.stringify([t]))[0]).toEqual(valid());
  });
});
