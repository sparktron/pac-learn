import { describe, expect, it } from 'vitest';
import { WeightAverage } from './weightAverage';

describe('WeightAverage', () => {
  it('deep copies the initial weights', () => {
    const first = new Float64Array([2, -4, 8]);
    const average = new WeightAverage(first, 2);

    expect(average.weights).toBeInstanceOf(Float64Array);
    expect(average.weights).not.toBe(first);
    expect(Array.from(average.weights)).toEqual([2, -4, 8]);

    first.fill(99);
    expect(Array.from(average.weights)).toEqual([2, -4, 8]);
  });

  it('moves halfway toward constant next weights after two updates at halfLife 2', () => {
    const first = new Float64Array([0, 10, -8]);
    const next = new Float64Array([8, -2, 4]);
    const average = new WeightAverage(first, 2);

    average.update(next);
    average.update(next);

    for (let i = 0; i < first.length; i++) {
      expect(average.weights[i]).toBeCloseTo((first[i] + next[i]) / 2, 12);
    }
    expect(Array.from(first)).toEqual([0, 10, -8]);
    expect(Array.from(next)).toEqual([8, -2, 4]);
  });

  it('does not retain the update input as its weights', () => {
    const next = new Float64Array([8, -2]);
    const average = new WeightAverage(new Float64Array([0, 10]), 2);
    average.update(next);
    const snapshot = Array.from(average.weights);

    expect(average.weights).not.toBe(next);
    next.fill(99);
    expect(Array.from(average.weights)).toEqual(snapshot);
  });

  it.each([0, 1, 3])('throws for an update with mismatched length %s', (length) => {
    const average = new WeightAverage(new Float64Array([1, 2]), 2);

    expect(() => average.update(new Float64Array(length))).toThrow();
  });

  it.each([0, -0, -1, -Infinity, NaN, Infinity])(
    'throws for invalid halfLife %s',
    (halfLife) => {
      expect(() => new WeightAverage(new Float64Array([1, 2]), halfLife)).toThrow();
    },
  );
});
