import { describe, expect, test } from 'vitest';
import { toAction } from '../engine/types';
import { createDefaultEnv } from '../env/environment';
import {
  CNN_GRID_HEIGHT,
  CNN_GRID_WIDTH,
  CNN_INPUT_PLANES,
  CNN_STATE_SIZE,
  CnnDqnAgent,
  type CnnState,
  ReplayBuffer,
  doubleDqnTarget,
  encodeCnnState,
  packCnnBatch,
} from './cnnDqn';
import { initializeTensorRuntime, tf } from './tfRuntime';

const zeroState = (): CnnState => ({ data: new Float32Array(CNN_STATE_SIZE) });

describe('CNN Double-DQN research primitives', () => {
  test('timer planes retain the durations of a held ghost without changing existing layouts', () => {
    const env = createDefaultEnv();
    const ghost = env.ghosts[0];
    ghost.edibleTimer = 1;
    ghost.releaseDelay = 3;
    ghost.inBox = true;
    const { data } = encodeCnnState(env, 'heading-timers');
    const index = (ghost.pos.y * CNN_GRID_WIDTH + ghost.pos.x) * 12;
    expect(data[index + 10]).toBe(0.5);
    expect(data[index + 11]).toBe(0.75);
    expect(data[index + 5]).toBe(0);
    expect(encodeCnnState(env, 'heading').data).toHaveLength(CNN_STATE_SIZE);
  });
  test('encodes the six fixed board planes with padding walls and Pac-Man', () => {
    const env = createDefaultEnv();
    const state = encodeCnnState(env, 'legacy');
    expect(state.data).toHaveLength(CNN_GRID_WIDTH * CNN_GRID_HEIGHT * 6);
    const at = (x: number, y: number, plane: number) => state.data[(y * CNN_GRID_WIDTH + x) * 6 + plane];
    const pac = env.getPacmen()[0].pos;
    expect(at(pac.x, pac.y, 3)).toBe(1);
    expect(at(0, 0, 0)).toBe(1);
  });

  test('shared headings generalize across ghost IDs and identity planes distinguish a swap', () => {
    const env = createDefaultEnv();
    env.setParams({ numGhosts: 2 });
    env.reset(7);
    const [first, second] = env.ghosts;
    Object.assign(first, { pos: { x: 1, y: 1 }, lastDir: 'up', inBox: false, releaseDelay: 0 });
    Object.assign(second, { pos: { x: 2, y: 1 }, lastDir: 'right', inBox: false, releaseDelay: 0 });
    const heading = encodeCnnState(env).data;
    const identity = encodeCnnState(env, 'heading-identity').data;
    expect(heading[(CNN_GRID_WIDTH + 1) * 10 + 6]).toBe(1);
    expect(heading[(CNN_GRID_WIDTH + 2) * 10 + 9]).toBe(1);
    expect(identity[(CNN_GRID_WIDTH + 1) * 20 + 10]).toBe(1);
    expect(identity[(CNN_GRID_WIDTH + 2) * 20 + 19]).toBe(1);

    const swapped = env.fork();
    swapped.ghosts[0] = { ...second, id: first.id };
    swapped.ghosts[1] = { ...first, id: second.id };
    expect(encodeCnnState(swapped).data).toEqual(heading);
    expect(encodeCnnState(swapped, 'heading-identity').data).not.toEqual(identity);

    second.pos = { ...first.pos };
    const overlap = encodeCnnState(env).data;
    expect(Array.from(overlap.slice((CNN_GRID_WIDTH + 1) * 10 + 6, (CNN_GRID_WIDTH + 2) * 10))).toEqual([1, 0, 0, 1]);
    second.releaseDelay = 1;
    const delayed = encodeCnnState(env, 'heading-identity').data;
    expect(delayed[(CNN_GRID_WIDTH + 1) * 20 + 15]).toBe(0);
  });

  test('replay samples deterministically and retains copied transitions', () => {
    const replay = new ReplayBuffer(2);
    const state = zeroState();
    replay.push({ state, action: toAction(0), reward: 1, nextState: state, done: false, nextLegalActions: [toAction(1)] });
    state.data[0] = 99;
    replay.push({ state: zeroState(), action: toAction(1), reward: 2, nextState: zeroState(), done: true, nextLegalActions: [] });
    const draws = [0, 0];
    const sample = replay.sample(2, () => draws.shift() ?? 0);
    expect(sample.map((item) => item.reward)).toEqual([1, 2]);
    expect(sample[0].state.data[0]).toBe(0);
  });

  test('Double-DQN chooses with online values and evaluates with target values under legal masking', () => {
    // Action 3 has the greatest online value but is illegal; action 1 wins the
    // masked argmax, then target[1] — not online[1] — supplies the bootstrap.
    expect(doubleDqnTarget(2, false, 0.5, [1, 9, 3, 100], [10, 20, 30, 40], [toAction(0), toAction(1), toAction(2)])).toBe(12);
    expect(doubleDqnTarget(2, true, 0.5, [1, 9, 3, 100], [10, 20, 30, 40], [toAction(1)])).toBe(2);
  });

  test('packs replay data into contiguous typed arrays with legal bootstrap masks', () => {
    const state = zeroState();
    state.data[3] = 0.75;
    const packed = packCnnBatch([
      { state, action: toAction(2), reward: 4, nextState: state, done: false, nextLegalActions: [toAction(1), toAction(3)] },
      { state, action: toAction(0), reward: -2, nextState: state, done: true, nextLegalActions: [] },
    ]);
    expect(packed.states).toBeInstanceOf(Float32Array);
    expect(packed.states).toHaveLength(2 * CNN_STATE_SIZE);
    expect(packed.states[3]).toBe(0.75);
    expect(Array.from(packed.actions)).toEqual([2, 0]);
    expect(Array.from(packed.bootstrapMask)).toEqual([1, 0]);
    expect(Array.from(packed.legalActionBias.slice(0, 4))).toEqual([-1e9, 0, -1e9, 0]);
  });

  test('a deterministic terminal batch reduces Huber loss', async () => {
    // tfRuntime's WASM availability check can run in the same Vitest worker;
    // model construction needs an initialized backend, not a pending switch.
    await initializeTensorRuntime('cpu');
    const agent = new CnnDqnAgent({ learningRate: 0.01, targetSyncSteps: 100, seed: 7 });
    // Two stride-2 convolutions reduce the dense input to 8×7×32. The previous
    // same-resolution model had 3,561,492 parameters per network.
    expect(agent.online.countParams()).toBe(235_540 + (CNN_INPUT_PLANES - 6) * 3 * 3 * 16);
    const state = zeroState();
    const batch = Array.from({ length: 4 }, () => ({
      state,
      action: toAction(0),
      reward: 1,
      nextState: state,
      done: true,
      nextLegalActions: [],
    }));
    const first = await agent.trainBatch(batch);
    const second = await agent.trainBatch(batch);
    expect(second).toBeLessThan(first);
    agent.dispose();
  }, 20_000); // First tensor test pays CPU backend warm-up; ~5.3s locally.

  test('actual tensor update matches masked bootstrap and only changes online weights until sync', async () => {
    await initializeTensorRuntime('cpu');
    const agent = new CnnDqnAgent({ gamma: 0.5, learningRate: 0.001, targetSyncSteps: 2 });
    // Zero every kernel and set output biases to known Q values.
    const set = (model: tf.LayersModel, biases: number[]) => {
      tf.tidy(() => {
        const weights = model.getWeights().map((w, i, all) =>
          i === all.length - 1 ? tf.tensor1d(biases) : tf.zeros(w.shape));
        model.setWeights(weights);
      });
    };
    const bias = (model: tf.LayersModel) => Array.from(model.getWeights().slice(-1)[0].dataSync());
    set(agent.online, [1, 9, 3, 100]);
    set(agent.target, [10, 20, 30, 40]);
    const state = zeroState();
    const batch = [
      { state, nextState: state, action: toAction(0), reward: 2, done: false, nextLegalActions: [toAction(0), toAction(1)] },
      { state, nextState: state, action: toAction(0), reward: 2, done: true, nextLegalActions: [] },
    ];
    try {
      // Targets 12 and 2, predicted 1; mean Huber = (10.5 + 0.5)/2.
      expect(await agent.trainBatch(batch)).toBeCloseTo(5.5, 5);
      expect(bias(agent.online)[0]).toBeGreaterThan(1);
      expect(bias(agent.target)).toEqual([10, 20, 30, 40]);
      await agent.trainBatch(batch);
      expect(bias(agent.target)).toEqual(bias(agent.online));
    } finally { agent.dispose(); }
  });

  test('profiles backend-side Double-DQN update kernels and its scalar readback', async () => {
    const agent = new CnnDqnAgent({ batchSize: 1, targetSyncSteps: 100, seed: 7 });
    const state = zeroState();
    const profile = await agent.profileTrainBatch([{
      state,
      action: toAction(0),
      reward: 1,
      nextState: state,
      done: true,
      nextLegalActions: [],
    }]);
    expect(Number.isFinite(profile.loss)).toBe(true);
    expect(profile.readbackMs).toBeGreaterThanOrEqual(0);
    expect(profile.kernels.length).toBeGreaterThan(0);
    expect(profile.kernels.some((kernel) => kernel.name === 'ArgMax')).toBe(true);
    agent.dispose();
  });
});
