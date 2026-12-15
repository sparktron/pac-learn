// Replay saved CNN weights and examine exact-state counterfactuals before capture.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as tf from '@tensorflow/tfjs';
import { PacmanEnvironment } from '../src/env/environment';
import { type Action } from '../src/engine/types';
import {
  CnnDqnAgent, CNN_GRID_HEIGHT, CNN_GRID_WIDTH, parseCnnObservation,
} from '../src/rl/cnnDqn';
import { initializeBenchBackend } from './tensor-backend';

const [output, ...checkpoints] = process.argv.slice(2);
if (!output || !checkpoints.length) throw new Error('Expected output file and checkpoint directories.');
const gamesPerPanel = Number(process.env.PAC_CNN_REPLAY_GAMES ?? '5');
if (!Number.isInteger(gamesPerPanel) || gamesPerPanel < 1) {
  throw new Error('PAC_CNN_REPLAY_GAMES must be a positive integer.');
}

let simulatorSteps = 0;
function advance(env: PacmanEnvironment, action: Action) {
  simulatorSteps++;
  return env.step(action);
}

// This is an existential survival check with the recorded RNG state.
// A surviving branch is not necessarily a route the CNN can find.
function survives(env: PacmanEnvironment, action: Action, horizon: number): boolean {
  const branch = env.fork();
  const result = advance(branch, action);
  if (result.done || horizon === 1) return !result.info.captured;
  return branch.getLegalActionIndices().some(next => survives(branch, next, horizon - 1));
}

async function main() {
  const started = performance.now();
  const backend = await initializeBenchBackend('wasm');
  const runs = [];
  for (const dir of checkpoints) {
    const { config } = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
    const agent = new CnnDqnAgent({ ...config.hyper, epsilon: 0 }, parseCnnObservation(config.observation));
    const raw = readFileSync(join(dir, 'online.f32'));
    const values = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    let offset = 0;
    const weights = agent.online.getWeights().map(weight => {
      const data = values.slice(offset, offset + weight.size);
      offset += weight.size;
      if (data.length !== weight.size || data.some(value => !Number.isFinite(value))) {
        throw new Error(`Invalid weights in ${dir}`);
      }
      return tf.tensor(data, weight.shape);
    });
    if (offset !== values.length) throw new Error(`Wrong weight count in ${dir}`);
    agent.online.setWeights(weights);
    weights.forEach(weight => weight.dispose());
    const env = new PacmanEnvironment();
    env.setParams({ numGhosts: 2, maxEpisodeSteps: config.maxSteps, reward: config.evaluationReward });
    const games = [];
    for (const panel of config.evalPanels as number[]) {
      for (let i = 0; i < gamesPerPanel; i++) {
        const gameSeed = panel + i;
        env.reset(gameSeed);
        const tail: { env: PacmanEnvironment; action: Action; q: number[] }[] = [];
        for (;;) {
          const state = agent.encode(env);
          const q = tf.tidy(() => Array.from((agent.online.predict(
            tf.tensor4d(state.data, [1, CNN_GRID_HEIGHT, CNN_GRID_WIDTH, agent.inputPlanes]),
          ) as tf.Tensor).dataSync()));
          const legal = env.getLegalActionIndices();
          const action = legal.reduce((best, move) => q[move] > q[best] ? move : best);
          tail.push({ env: env.fork(), action, q });
          if (tail.length > 8) tail.shift();
          const result = advance(env, action);
          if (!result.done) continue;
          const decisions = result.info.captured ? tail.map(({ env: before, action, q }) => {
            const position = before.getPacmen()[0].pos;
            const legal = before.getLegalActionIndices();
            const ghosts = before.ghosts.map(ghost => ({
              position: ghost.pos, heading: ghost.lastDir, inBox: ghost.inBox, edibleTimer: ghost.edibleTimer,
              distance: Math.abs(position.x - ghost.pos.x) + Math.abs(position.y - ghost.pos.y),
            }));
            const branches = legal.map(move => ({
              move, q: q[move], safe1: survives(before, move, 1), safe4: survives(before, move, 4),
            }));
            return { ticksBeforeCapture: result.info.step - before.stepCount, position, action, ghosts, branches };
          }) : [];
          if (result.info.captured && decisions.at(-1)?.branches.find(branch => branch.move === action)?.safe1 !== false) {
            throw new Error(`Recorded move did not reproduce capture on seed ${gameSeed}`);
          }
          games.push({ gameSeed, panel, ...result.info, position: env.getPacmen()[0].pos, decisions });
          break;
        }
      }
    }
    agent.dispose();
    runs.push({ dir, weightsSha256: createHash('sha256').update(raw).digest('hex'), config, games });
    console.log(`[capture-replay] ${dir}: ${games.length} games`);
  }
  writeFileSync(output, JSON.stringify({ backend, simulatorSteps, elapsedSec: (performance.now() - started) / 1000, runs }, null, 2));
}

void main();
