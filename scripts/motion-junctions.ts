// vite-node scripts/motion-junctions.ts -- RUN_DIR MEMBER > junctions.jsonl
// Replay only the 50k policy. Later checkpoints score exactly the same inputs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeededRng } from '../src/engine/prng';
import { reverseAction, type Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { mazeFingerprint } from '../src/mazes/mazes';
import { encodeMoves, MotionNetwork, networkConfig } from '../src/rl/motionNetwork';
import { sha256 } from './lib/provenance';

const [root, seedArg] = process.argv.slice(2);
const member = Number(seedArg);
const checkpoints = [50000, 100000, 150000, 200000, 250000];
const env = new PacmanEnvironment();
let recipe: string | undefined;
const models = checkpoints.map(step => {
  const raw = readFileSync(join(root, 'neural-' + member, 'model-' + step + '.json'), 'utf8');
  const file = JSON.parse(raw);
  const { config } = file;
  const settings = JSON.stringify(config);
  if (file.step !== step || config.member !== member || config.format !== networkConfig.format
    || config.features !== networkConfig.features || config.params.rulesVersion !== 2
    || !config.params.motionFeatures || config.params.escapeFeatures || config.params.corridorExitFeature
    || config.mazeFingerprint !== mazeFingerprint(config.params.mazeId)
    || (recipe !== undefined && recipe !== settings)) throw new Error('Incompatible checkpoint at ' + step);
  recipe = settings;
  env.setParams(config.params);
  return { step, hash: sha256(raw), net: MotionNetwork.frozen(file.weights) };
});

for (let seed = 153000000; seed < 153000200; seed++) {
  const rng = new SeededRng(seed ^ 0xe0a1);
  let obs = env.reset(seed);
  let previous: Action | undefined;
  const totals = models.map(({ step, hash }) => ({
    step, hash, visits: 0, strictReverse: 0, topTies: 0, marginSum: 0, displaced: 0, regretSum: 0,
  }));
  for (;;) {
    const actions = env.getLegalActionIndices();
    const moves = encodeMoves(obs, actions);
    const choice = models[0].net.greedy(moves, rng);
    if (actions.length >= 3 && previous !== undefined) {
      const back = actions.indexOf(reverseAction(previous));
      if (back >= 0) {
        for (const [index, model] of models.entries()) {
          const row = totals[index];
          const q = moves.map(x => model.net.score(x));
          const max = Math.max(...q);
          const margin = q[back] - Math.max(...q.filter((_, i) => i !== back));
          row.visits++;
          row.marginSum += margin;
          row.strictReverse += Number(margin > 0);
          row.topTies += Number(q.filter(v => v === max).length > 1);
          row.displaced += Number(q[choice] < max);
          row.regretSum += max - q[choice];
        }
      }
    }
    previous = actions[choice];
    const result = env.step(previous);
    if (result.done) {
      console.log(JSON.stringify({ member, seed, fingerprint: mazeFingerprint(env.params.mazeId),
        outcome: result.outcome, steps: result.info.step, totals }));
      break;
    }
    obs = result.obs;
  }
}
