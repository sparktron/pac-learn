// vite-node scripts/train-motion-network.ts -- OUTPUT_DIR SEED [TRAINING_MODE | FROZEN_CHECKPOINT [--diagnostics | --confirmation | --panel=FIRST,COUNT]]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertClean, checkGameSeeds } from '../src/bench/integrity';
import { SeededRng } from '../src/engine/prng';
import { reverseAction, type Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { encodeMoves, MotionNetwork, networkConfig as cfg, type Experience } from '../src/rl/motionNetwork';
import { WeightAverage } from '../src/rl/weightAverage';
import { mazeFingerprint } from '../src/mazes/mazes';
import { sha256 } from './lib/provenance';

const [root, memberArg, mode, diagnosticArg, ...extraArgs] = process.argv.slice(2);
const halfLife = 1000;
const initOverride = mode?.startsWith('--init=');
const initSeed = Number(initOverride ? mode?.slice('--init='.length) : memberArg);
if (initOverride && (!/^--init=\d+$/.test(mode ?? '') || !Number.isInteger(initSeed) || initSeed > 0xffffffff)) {
  throw new Error('Expected an unsigned 32-bit initialization seed');
}
const checkpoint = initOverride || (mode && ['--neutral-output', '--original-rate', '--ema', '--short-horizon'].includes(mode))
  ? undefined : mode;
const gamma = mode === '--short-horizon' ? 0.95 : cfg.gamma;
const rate = mode === '--original-rate' ? 0.001 : cfg.rate;
const member = Number(memberArg);
// Every other arm starts from random output weights.
const zeroOutput = mode === '--neutral-output';
const confirmation = diagnosticArg === '--confirmation';
const panel = /^--panel=(\d+),(\d+)$/.exec(diagnosticArg ?? '');
const diagnostics = !checkpoint || confirmation || panel !== null || diagnosticArg === '--diagnostics';
if (!root || !Number.isSafeInteger(member) || extraArgs.length || checkpoint?.startsWith('--')
  || (diagnosticArg && (!diagnostics || !checkpoint))) {
  throw new Error('Expected OUTPUT_DIR SEED [--neutral-output | --original-rate | --ema | --short-horizon | --init=SEED | FROZEN_CHECKPOINT [--diagnostics | --confirmation | --panel=FIRST,COUNT]]');
}
const start = panel ? Number(panel[1]) : confirmation ? 721000000 : 153000000;
const count = panel ? Number(panel[2]) : confirmation ? 500 : 200;
if (!Number.isSafeInteger(count) || count <= 0) throw new Error('Expected a positive panel size');
assertClean(checkGameSeeds([start, start + count - 1], 'game seeds'), 'train-motion-network');
// Seeds are read as 32 bits, so a larger label would repeat another member's run.
assertClean(checkGameSeeds([member], 'training seed'), 'train-motion-network');
const dir = join(root, 'neural-' + member);
mkdirSync(dir);
const steps = 250000;
if (!checkpoint) {
  const env = new PacmanEnvironment();
  env.setParams({ rulesVersion: 2, motionFeatures: true, ghostAIType: 'classic',
    corridorExitFeature: false, escapeFeatures: false });
  const net = new MotionNetwork(initSeed, zeroOutput);
  const average = mode === '--ema' ? new WeightAverage(net.weights, halfLife) : undefined;
  const episodes = new SeededRng(member ^ 0x5eed);
  const explore = new SeededRng(member);
  const sampling = new SeededRng(member ^ 0xbadc0de);
  const replay: Experience[] = [];
  let obs = env.reset(member);
  let legal = env.getLegalActionIndices();
  let moves = encodeMoves(obs, legal);
  let games = 0, wins = 0, random = 0, single = 0, requested = 0, loss = 0, updates = 0;
  const config = { ...cfg, ...(zeroOutput ? { zeroOutput } : {}), rate, gamma, ...(initOverride ? { initSeed } : {}), mazeFingerprint: mazeFingerprint(env.params.mazeId), member, steps, epsilon: [0.30, 0.07], floor: 0.05, params: env.params };
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config, null, 2));
  for (let t = 0; t < steps; t++) {
    const eps = Math.max(config.floor, config.epsilon[0] * (config.epsilon[1] / config.epsilon[0]) ** (t / steps));
    requested += eps;
    const noisy = explore.next() < eps;
    if (noisy) random++;
    if (moves.length === 1) single++;
    const i = noisy ? explore.int(moves.length) : net.greedy(moves, explore);
    const r = env.step(legal[i]);
    legal = r.done ? [] : env.getLegalActionIndices();
    const next = encodeMoves(r.obs, legal);
    replay[t % cfg.replay] = { input: moves[i], reward: r.reward, next };
    if (t + 1 >= cfg.warmup && (t + 1) % cfg.updateEvery === 0) {
      const batch = [];
      for (let b = 0; b < cfg.batch; b++) batch.push(replay[sampling.int(replay.length)]);
      loss += net.train(batch, rate, gamma);
      average?.update(net.weights);
      updates++;
    }
    if ((t + 1) % cfg.targetEvery === 0) net.sync();
    if (r.done) {
      games++;
      if (r.outcome === 'clear') wins++;
      obs = env.reset(episodes.int(1_000_000));
      legal = env.getLegalActionIndices();
      moves = encodeMoves(obs, legal);
    } else moves = next;
    if ((t + 1) % 50000 === 0) {
      const weights = Array.from(net.weights);
      if (!weights.every(Number.isFinite)) throw new Error('Non-finite weights');
      writeFileSync(join(dir, 'model-' + (t + 1) + '.json'), JSON.stringify({ config, step: t + 1, weights }));
      if (average) {
        writeFileSync(join(dir, 'ema-' + (t + 1) + '.json'), JSON.stringify({
          config: { ...config, emaHalfLifeUpdates: halfLife }, step: t + 1, weights: Array.from(average.weights),
        }));
      }
      console.log(JSON.stringify({ step: t + 1, games, wins, random, single, requested, updates, mse: loss / updates }));
    }
  }
}

// Evaluate a reloaded checkpoint, with no replay, exploration or updates.
const raw = readFileSync(checkpoint ?? join(dir, (mode === '--ema' ? 'ema-' : 'model-') + steps + '.json'), 'utf8');
const { config, weights, step } = JSON.parse(raw);
if (config?.format !== cfg.format || config.features !== cfg.features || config.member !== member
  || !config.params?.motionFeatures || config.params.rulesVersion !== 2
  || config.params.escapeFeatures || config.params.corridorExitFeature) {
  throw new Error('Expected a strict motion network checkpoint for the requested member');
}
const frozen = MotionNetwork.frozen(weights);
const hash = sha256(raw);
const test = new PacmanEnvironment();
test.setParams(config.params);
const fingerprint = mazeFingerprint(test.params.mazeId);
if (config.mazeFingerprint && config.mazeFingerprint !== fingerprint) throw new Error('Checkpoint maze differs');
const rows = [];
const diagnosticRows = [];
for (let seed = start; seed < start + count; seed++) {
  const rng = new SeededRng(seed ^ 0xe0a1);
  let state = test.reset(seed);
  let previousAction: Action | undefined;
  let reversals = 0;
  let stalledDecisions = 0;
  for (;;) {
    const actions = test.getLegalActionIndices();
    const i = frozen.greedy(encodeMoves(state, actions), rng);
    const action = actions[i];
    if (diagnostics) {
      if (previousAction !== undefined && action === reverseAction(previousAction)) reversals++;
      if (test.stepCount - test.lastPelletStep >= 32) stalledDecisions++;
      previousAction = action;
    }
    const result = test.step(action);
    if (result.done) {
      rows.push({ arm: 'neural', member, hash, seed, fingerprint, outcome: result.outcome,
        steps: result.info.step, left: result.info.pelletsLeft });
      if (diagnostics) {
        diagnosticRows.push({ member, hash, seed, checkpointStep: step,
          decisions: result.info.step, reversals, stalledDecisions });
      }
      break;
    }
    state = result.obs;
  }
}
writeFileSync(join(dir, 'rows.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
if (diagnostics) {
  writeFileSync(join(dir, 'diagnostics.jsonl'), diagnosticRows.map(row => JSON.stringify(row)).join('\n') + '\n');
}
console.log('clears', rows.filter(row => row.outcome === 'clear').length);
