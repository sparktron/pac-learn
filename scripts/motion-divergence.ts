// vite-node scripts/motion-divergence.ts -- MEMBER [alternate neural checkpoint]
import { readFileSync } from 'node:fs';
import { SeededRng } from '../src/engine/prng';
import { reverseAction, type Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { mazeFingerprint } from '../src/mazes/mazes';
import { encodeMoves, MotionNetwork, networkConfig } from '../src/rl/motionNetwork';
import { buildLinearAgent } from '../src/rl/policySchema';
import { sha256 } from './lib/provenance';

const [arg, alternate] = process.argv.slice(2);
const member = Number(arg);
const root = 'experiments/neural-stability';
const neuralRaw = readFileSync(alternate ?? root + '/slow-' + member + '.json', 'utf8');
const linearRaw = readFileSync(root + '/linear-' + member + '.json', 'utf8');
const { config, weights, step } = JSON.parse(neuralRaw);
const net = MotionNetwork.frozen(weights);
const { agent, schema } = buildLinearAgent(JSON.parse(linearRaw));
const fingerprint = mazeFingerprint(schema.mazeId);
if (config.format !== networkConfig.format || config.features !== networkConfig.features
  || config.member !== member || step !== 250000 || config.mazeFingerprint !== fingerprint
  || config.params.mazeId !== schema.mazeId || config.params.numGhosts !== schema.numGhosts
  || config.params.rulesVersion !== 2 || !config.params.motionFeatures || config.params.escapeFeatures
  || config.params.corridorExitFeature || schema.version !== 12 || schema.rulesVersion !== 2
  || agent.trainActions !== 'none' || agent.playActions !== 'none') throw new Error('Incompatible controls');

const env = new PacmanEnvironment();
env.setParams(config.params);
function play(seed: number, neural: boolean) {
  const rng = new SeededRng(seed ^ 0xe0a1);
  let obs = env.reset(seed);
  let last: Action | undefined;
  let stalls = 0, corridor = 0, junction = 0;
  const trace = [];
  for (;;) {
    const legal = env.getLegalActionIndices();
    const action = neural ? legal[net.greedy(encodeMoves(obs, legal), rng)]
      : agent.actGreedy(obs, legal, () => rng.next());
    const reverse = last !== undefined && action === reverseAction(last);
    if (reverse && legal.length === 2) corridor++;
    if (reverse && legal.length >= 3) junction++;
    if (env.stepCount - env.lastPelletStep >= 32) stalls++;
    trace.push({ action, reverse, choices: legal.length, pellet: action === obs.nearestPelletDir,
      x: obs.pac.x, y: obs.pac.y });
    last = action;
    const r = env.step(action);
    if (r.done) return { trace, result: { outcome: r.outcome, steps: r.info.step, left: r.info.pelletsLeft,
      stalls, corridor, junction } };
    obs = r.obs;
  }
}

const hashes = [sha256(neuralRaw), sha256(linearRaw)];
for (let seed = 153000000; seed < 153000200; seed++) {
  const n = play(seed, true);
  const l = play(seed, false);
  const index = n.trace.findIndex((move, i) => move.action !== l.trace[i]?.action);
  const a = n.trace[index], b = l.trace[index];
  if (index < 0 ? n.trace.length !== l.trace.length : !b || a.x !== b.x || a.y !== b.y || a.choices !== b.choices) {
    throw new Error('Inconsistent replay for ' + seed);
  }
  const first = index < 0 ? null : { step: index + 1, neural: a, linear: b };
  console.log(JSON.stringify({ member, seed, hashes, first, neural: n.result, linear: l.result }));
}
