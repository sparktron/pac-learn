import { SeededRng } from '../engine/prng';
import { extractFeatures } from './linearQlearning';
import type { Action } from '../engine/types';
import type { Observation } from '../env/observation';

const INPUT = 15; // Entry zero already supplies a constant bias.
const WIDTH = 32;
const OUTPUT = INPUT * WIDTH;
const SIZE = OUTPUT + WIDTH + 1;
export const networkConfig = {
  format: 'motion-q-v1', features: 12, inputs: INPUT, hidden: WIDTH, activation: 'relu',
  // Closed Classic, 5 x 200 games: 387 clears vs 88 at the original 0.001.
  optimizer: 'adam', rate: 0.00025, gamma: 0.997, rewardScale: 0.01,
  batch: 8, replay: 16384, warmup: 512, updateEvery: 4, targetEvery: 2000,
} as const;

export const encodeMoves = (obs: Observation, legal: Action[]) =>
  legal.map(action => extractFeatures(obs, action, false, false, true));

export interface Experience {
  input: Float32Array;
  reward: number;
  next: Float32Array[]; // Empty only on terminal transitions.
}

export class MotionNetwork {
  readonly weights = new Float64Array(SIZE);
  private target = new Float64Array(SIZE);
  private hidden = new Float64Array(WIDTH);
  private gradient = new Float64Array(SIZE);
  private m = new Float64Array(SIZE);
  private v = new Float64Array(SIZE);
  private updates = 0;

  // zeroOutput gives every move the same initial score. It gained 5.4 points on
  // the five development seeds but lost 5.6 [-14.4, 1.7] on ten fresh ones
  // (experiments/motion-validation), so random output stays the default.
  constructor(seed: number, zeroOutput = false) {
    const rng = new SeededRng(seed ^ 0x12345);
    for (let i = 0; i < (zeroOutput ? OUTPUT : SIZE - 1); i++) {
      this.weights[i] = (2 * rng.next() - 1) * Math.sqrt(6 / (i < OUTPUT ? INPUT : WIDTH));
    }
    this.sync();
  }

  static frozen(weights: number[]) {
    if (!Array.isArray(weights) || weights.length !== SIZE || !weights.every(Number.isFinite)) {
      throw new Error('Invalid motion network parameters');
    }
    const net = new MotionNetwork(0);
    net.weights.set(weights);
    net.sync();
    return net;
  }

  sync() { this.target.set(this.weights); }

  private forward(x: Float32Array, w: Float64Array): number {
    let value = w[SIZE - 1];
    for (let i = 0; i < WIDTH; i++) {
      let z = 0;
      for (let j = 0; j < INPUT; j++) z += w[i * INPUT + j] * x[j];
      this.hidden[i] = Math.max(0, z);
      value += this.hidden[i] * w[OUTPUT + i];
    }
    if (!Number.isFinite(value)) throw new Error('Non-finite neural Q');
    return value;
  }

  score(x: Float32Array) { return this.forward(x, this.weights); }

  greedy(moves: Float32Array[], rng: SeededRng) {
    if (!moves.length) throw new Error('No legal action');
    const scores = moves.map(x => this.score(x));
    const max = Math.max(...scores);
    const ties: number[] = [];
    scores.forEach((q, i) => { if (q === max) ties.push(i); });
    return ties.length === 1 ? ties[0] : ties[rng.int(ties.length)];
  }

  train(batch: Experience[], rate: number = networkConfig.rate, gamma: number = networkConfig.gamma) {
    if (!(gamma >= 0 && gamma <= 1)) throw new Error('Invalid discount');
    if (!(rate > 0 && Number.isFinite(rate))) throw new Error('Invalid Adam rate');
    if (!batch.length) throw new Error('Empty batch');
    const g = this.gradient;
    g.fill(0);
    let squared = 0;
    for (const { input, reward, next } of batch) {
      let future = next.length ? -Infinity : 0;
      for (const x of next) future = Math.max(future, this.forward(x, this.target));
      // Online forward last so the hidden activations belong to the sampled move.
      const delta = this.score(input) - (networkConfig.rewardScale * reward + gamma * future);
      squared += delta * delta;
      g[SIZE - 1] += delta;
      for (let i = 0; i < WIDTH; i++) {
        if (this.hidden[i] === 0) continue;
        g[OUTPUT + i] += delta * this.hidden[i];
        const back = delta * this.weights[OUTPUT + i];
        for (let j = 0; j < INPUT; j++) g[i * INPUT + j] += back * input[j];
      }
    }
    const t = ++this.updates;
    const mScale = 1 / (1 - 0.9 ** t);
    const vScale = 1 / (1 - 0.999 ** t);
    for (let i = 0; i < SIZE; i++) {
      const d = g[i] / batch.length;
      this.m[i] = 0.9 * this.m[i] + 0.1 * d;
      this.v[i] = 0.999 * this.v[i] + 0.001 * d * d;
      this.weights[i] -= rate * this.m[i] * mScale / (Math.sqrt(this.v[i] * vScale) + 1e-8);
    }
    return squared / batch.length;
  }
}
