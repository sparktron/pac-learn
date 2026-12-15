import { readFileSync, writeFileSync } from 'node:fs';
import { PacmanEnvironment } from '../src/env/environment';
import { LinearQLearningAgent, type SerializedLinearPolicy } from '../src/rl/linearQlearning';
import { SeededRng } from '../src/engine/prng';
import { captureFeatures } from './capture-features';

const [policyPath, modelPath, outputPath, mode, seedArg, countArg, settingArg, traceOption, safeArg, immediatePath] = process.argv.slice(2);
if (!policyPath || !modelPath || !outputPath || !['predict', 'strict', 'combined', 'random', 'baseline'].includes(mode)) {
  throw new Error('usage: eval-capture-predictor POLICY MODELS OUTPUT predict|random|baseline FIRST_SEED GAMES THRESHOLD_OR_RATE');
}
const firstSeed = Number(seedArg), games = Number(countArg), setting = Number(settingArg);
if (![firstSeed, games, setting].every(Number.isFinite) || !Number.isSafeInteger(firstSeed) || !Number.isSafeInteger(games) || games < 1 || setting < 0 || setting > 1) throw new Error('invalid arguments');
const policy = JSON.parse(readFileSync(policyPath, 'utf8')) as SerializedLinearPolicy;
const agent = new LinearQLearningAgent(policy.hyper);
if (!agent.load(policy, 2)) throw new Error('invalid policy');
const model = JSON.parse(readFileSync(modelPath, 'utf8')).runs.spatial[0].parameters as [number[][], number[], number[], number];
const immediate = immediatePath ? JSON.parse(readFileSync(immediatePath, 'utf8')).runs.spatial[0].parameters as typeof model : undefined;
const safe = safeArg === undefined ? 0.1 : Number(safeArg);
if (!Number.isFinite(safe) || safe < 0 || safe > 1 || (mode === 'combined' && !immediate)) throw new Error('invalid safety threshold or immediate model');
const predict = (x: number[], weights: typeof model): number => {
  const [w1, b1, w2, b2] = weights;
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
  let interventions = 0, eligible = 0, result, suppressed = false;
  const trace: object[] = [];
  do {
    const obs = env.observe(), legal = env.getLegalActionIndices();
    const original = agent.actGreedy(obs, legal, () => tie.next(), 'random');
    let action = original;
    if (legal.length > 1) {
      eligible++;
      if (mode === 'random' && override.next() < setting) {
        const alternatives = legal.filter(a => a !== original);
        action = alternatives[Math.floor(override.next() * alternatives.length)];
      } else if (mode === 'predict' || mode === 'strict' || mode === 'combined') {
        const features = legal.map(a => captureFeatures(env, obs, a));
        const risks = features.map(f => predict(f, model));
        const current = risks[legal.indexOf(original)];
        const candidates = legal.map((a, i) => ({ a, risk: risks[i], immediate: immediate ? predict(features[i], immediate) : 0 }))
          .filter(x => x.a !== original && x.risk < current && (mode === 'predict' || x.risk < safe) && (mode !== 'combined' || x.immediate < 0.1))
          .sort((a, b) => a.risk - b.risk);
        if (current >= setting && candidates.length > 0) action = candidates[0].a;
      }
    }
    const proposed = action;
    if (action !== original && traceOption === 'suppress-first' && !suppressed) {
      action = original;
      suppressed = true;
    }
    if (action !== original) interventions++;
    if (traceOption) trace.push({ step: env.stepCount, original, proposed, action, legal,
      features: captureFeatures(env, obs, action), pac: obs.pac, ghostRel: obs.nearestGhostRel,
      headings: obs.ghostHeadings, pelletsBucket: obs.pelletsRemainingBucket });
    result = env.step(action);
  } while (!result.done);
  rows.push({ seed, won: result.info.pelletsLeft === 0, captured: result.info.captured, pelletsLeft: result.info.pelletsLeft, steps: result.info.step, interventions, eligible, ...(traceOption ? { trace } : {}) });
}
writeFileSync(outputPath, JSON.stringify({ mode, firstSeed, games, setting, safe, immediatePath, policyPath, modelPath, rows }));
