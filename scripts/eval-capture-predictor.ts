import { readFileSync, writeFileSync } from 'node:fs';
import { PacmanEnvironment } from '../src/env/environment';
import { LinearQLearningAgent, extractFeatures, type SerializedLinearPolicy } from '../src/rl/linearQlearning';
import { SeededRng } from '../src/engine/prng';

const [policyPath, modelPath, outputPath, mode, seedArg, countArg, settingArg] = process.argv.slice(2);
if (!policyPath || !modelPath || !outputPath || !['predict', 'random', 'baseline'].includes(mode)) {
  throw new Error('usage: eval-capture-predictor POLICY MODELS OUTPUT predict|random|baseline FIRST_SEED GAMES THRESHOLD_OR_RATE');
}
const firstSeed = Number(seedArg), games = Number(countArg), setting = Number(settingArg);
if (![firstSeed, games, setting].every(Number.isFinite) || !Number.isSafeInteger(firstSeed) || !Number.isSafeInteger(games) || games < 1 || setting < 0 || setting > 1) throw new Error('invalid arguments');
const policy = JSON.parse(readFileSync(policyPath, 'utf8')) as SerializedLinearPolicy;
const agent = new LinearQLearningAgent(policy.hyper);
if (!agent.load(policy, 2)) throw new Error('invalid policy');
const model = JSON.parse(readFileSync(modelPath, 'utf8')).runs.rich[0].parameters as [number[][], number[], number[], number];
const predict = (x: number[]): number => {
  const [w1, b1, w2, b2] = model;
  let z = b2;
  for (let h = 0; h < b1.length; h++) {
    let v = b1[h];
    for (let i = 0; i < x.length; i++) v += x[i] * w1[i][h];
    z += Math.max(0, v) * w2[h];
  }
  return 1 / (1 + Math.exp(-z));
};
const env = new PacmanEnvironment();
const rows: object[] = [];
for (let game = 0; game < games; game++) {
  const seed = firstSeed + game;
  env.reset(seed);
  const tie = new SeededRng(seed ^ 0xE0A1), override = new SeededRng(seed ^ 0xBEEF);
  let interventions = 0, eligible = 0, result;
  do {
    const obs = env.observe(), legal = env.getLegalActionIndices();
    const original = agent.actGreedy(obs, legal, () => tie.next(), 'random');
    let action = original;
    if (legal.length > 1) {
      eligible++;
      if (mode === 'random' && override.next() < setting) {
        const alternatives = legal.filter(a => a !== original);
        action = alternatives[Math.floor(override.next() * alternatives.length)];
      } else if (mode === 'predict') {
        const patch: number[] = [];
        const { world } = env;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const x = (obs.pac.x + dx + world.width) % world.width, y = obs.pac.y + dy;
          const inside = y >= 0 && y < world.height;
          patch.push(inside && !world.isWall(x, y) && !world.isGhostHouse(x, y) ? 0 : 1);
          patch.push(inside && world.powerPellets[y]?.[x] ? 1 : 0);
        }
        const risks = legal.map(a => predict([...extractFeatures(obs, a), ...patch, ...obs.ghostHeadings]));
        const current = risks[legal.indexOf(original)];
        const best = Math.min(...risks);
        if (current >= setting && best < current) action = legal[risks.indexOf(best)];
      }
    }
    if (action !== original) interventions++;
    result = env.step(action);
  } while (!result.done);
  rows.push({ seed, won: result.info.pelletsLeft === 0, captured: result.info.captured, pelletsLeft: result.info.pelletsLeft, steps: result.info.step, interventions, eligible });
}
writeFileSync(outputPath, JSON.stringify({ mode, firstSeed, games, setting, policyPath, modelPath, rows }));
