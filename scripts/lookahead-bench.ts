import { readFileSync, writeFileSync } from 'node:fs';
import { PacmanEnvironment } from '../src/env/environment';
import { LinearQLearningAgent, type SerializedLinearPolicy } from '../src/rl/linearQlearning';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { captureFeatures } from './capture-features';

const [policyPath, modelPath, outputPath, mode, firstArg, gamesArg, studentPath] = process.argv.slice(2);
if (!policyPath || !modelPath || !outputPath || !['baseline', 'hindsight', 'sampled', 'student'].includes(mode) || (mode === 'student' && !studentPath)) throw new Error('usage: lookahead-bench POLICY MODEL OUTPUT baseline|hindsight|sampled|student FIRST_SEED GAMES [STUDENT]');
const first = Number(firstArg), games = Number(gamesArg);
if (!Number.isSafeInteger(first) || !Number.isSafeInteger(games) || games < 1) throw new Error('invalid game range');
const policy = JSON.parse(readFileSync(policyPath, 'utf8')) as SerializedLinearPolicy;
const agent = new LinearQLearningAgent(policy.hyper);
if (!agent.load(policy, 2)) throw new Error('invalid policy');
const [w1, b1, w2, b2] = JSON.parse(readFileSync(modelPath, 'utf8')).runs.spatial[0].parameters as [number[][], number[], number[], number];
const student = studentPath ? JSON.parse(readFileSync(studentPath, 'utf8')).parameters as [number[][], number[], number[], number] : undefined;
function risk(x: number[]): number {
  let z = b2;
  for (let h = 0; h < b1.length; h++) {
    let v = b1[h];
    for (let i = 0; i < x.length; i++) v += x[i] * w1[i][h];
    z += Math.max(0, v) * w2[h];
  }
  return 1 / (1 + Math.exp(-z));
}
const env = new PacmanEnvironment(), replay = new PacmanEnvironment();
const rows: object[] = [];
const decisions: object[] = [];
let calls = 0;
const started = Date.now();
for (let i = 0; i < games; i++) {
  const seed = first + i, tie = new SeededRng(seed ^ 0xE0A1);
  env.reset(seed);
  const history: Action[] = [];
  let interventions = 0, lookaheads = 0, gameCalls = 0, result;
  const step = (target: PacmanEnvironment, action: Action) => { calls++; gameCalls++; return target.step(action); };
  do {
    const obs = env.observe(), legal = env.getLegalActionIndices();
    const original = agent.actGreedy(obs, legal, () => tie.next(), 'random');
    let selected = original;
    if (mode === 'student' && student && legal.length > 1 && risk(captureFeatures(env, obs, original)) >= 0.3) {
      const [sw, sb, sv, sc] = student;
      const score = (action: Action): number => {
        const features = captureFeatures(env, obs, action);
        let z = sc;
        for (let h = 0; h < sb.length; h++) {
          let value = sb[h];
          for (let j = 0; j < features.length; j++) value += features[j] * sw[j][h];
          z += Math.max(0, value) * sv[h];
        }
        return z;
      };
      let best = score(original);
      for (const action of legal) {
        const value = score(action);
        if (value > best) { best = value; selected = action; }
      }
    } else if ((mode === 'sampled' || mode === 'hindsight') && legal.length > 1 && risk(captureFeatures(env, obs, original)) >= 0.3) {
      lookaheads++;
      const offsets = mode === 'hindsight' ? [0] : [1, 17, 53];
      let bestSurvival = -1, bestPellets = -Infinity;
      const ordered = [original, ...legal.filter(a => a !== original)];
      for (const candidate of ordered) {
        let survived = 0, pellets = 0;
        for (const offset of offsets) {
          replay.reset(seed);
          for (const action of history) step(replay, action);
          if (JSON.stringify(replay.observe()) !== JSON.stringify(obs) || replay.pelletsLeft !== env.pelletsLeft) {
            throw new Error(`replay mismatch at seed ${seed}, step ${history.length}`);
          }
          for (let n = 0; n < offset; n++) replay.nextRand();
          const branchTie = new SeededRng((seed ^ (history.length * 2654435761) ^ offset) >>> 0);
          const startPellets = replay.pelletsLeft;
          let branch = step(replay, candidate);
          for (let t = 1; t < 8 && !branch.done; t++) {
            const action = agent.actGreedy(replay.observe(), replay.getLegalActionIndices(), () => branchTie.next(), 'random');
            branch = step(replay, action);
          }
          if (!branch.info.captured) survived++;
          pellets += startPellets - branch.info.pelletsLeft;
        }
        if (survived > bestSurvival || (survived === bestSurvival && pellets > bestPellets)) {
          selected = candidate; bestSurvival = survived; bestPellets = pellets;
        }
      }
      if (mode === 'sampled') for (const candidate of legal) decisions.push({
        seed, step: history.length, spatial: captureFeatures(env, obs, candidate), captured: candidate === selected,
      });
    }
    if (selected !== original) interventions++;
    history.push(selected);
    result = step(env, selected);
  } while (!result.done);
  rows.push({ seed, won: result.info.pelletsLeft === 0, captured: result.info.captured, pelletsLeft: result.info.pelletsLeft, steps: result.info.step, interventions, lookaheads, simulatorCalls: gameCalls });
  console.log(`${mode} ${i + 1}/${games}: ${result.info.pelletsLeft === 0 ? 'won' : 'lost'}`);
}
writeFileSync(outputPath, JSON.stringify({ mode, first, games, calls, elapsedMs: Date.now() - started, rows, decisions }));
