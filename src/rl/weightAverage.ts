/** A separate inference snapshot. Never written back to the training network. */
export class WeightAverage {
  readonly weights: Float64Array;
  private readonly fraction: number;

  constructor(first: Float64Array, halfLife: number) {
    if (!Number.isFinite(halfLife) || halfLife <= 0) throw new Error('Expected a positive finite half-life');
    this.weights = first.slice();
    this.fraction = -Math.expm1(-Math.LN2 / halfLife);
  }

  update(next: Float64Array) {
    if (next.length !== this.weights.length) throw new Error('Wrong parameter count');
    for (let i = 0; i < next.length; i++) this.weights[i] += this.fraction * (next[i] - this.weights[i]);
  }
}
