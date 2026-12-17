import { readFileSync, writeFileSync } from 'node:fs';
import { PacmanEnvironment } from '../src/env/environment';
import { LinearQLearningAgent, extractFeatures, type SerializedLinearPolicy } from '../src/rl/linearQlearning';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { captureFeatures } from './capture-features';

// Run with vite-node. The policy and games must be chosen before collection.
const [policyFile, outputFile, firstSeedArg, gamesArg, strideArg] = process.argv.slice(2);
if (!policyFile || !outputFile) throw new Error('usage: collect-capture-data <policy.json> <output.json> [firstSeed=11000000] [games=20] [stride=15]');
const firstSeed = Number(firstSeedArg ?? 11000000);
const games = Number(gamesArg ?? 20);
const stride = Number(strideArg ?? 15);
if (![firstSeed, games, stride].every(Number.isSafeInteger) || games < 1 || stride < 1) throw new Error('invalid seed, game count or stride');
const policy = JSON.parse(readFileSync(policyFile, 'utf8')) as SerializedLinearPolicy;
const agent = new LinearQLearningAgent(policy.hyper);
if (!agent.load(policy, 2)) throw new Error('invalid two-ghost linear policy');
const env = new PacmanEnvironment();
const replay = new PacmanEnvironment();
const rows: object[] = [];
let simulatorSteps = 0;

for (let game = 0; game < games; game++) {
  const seed = firstSeed + game;
  env.reset(seed);
  const rng = new SeededRng(seed ^ 0xE0A1);
  const randomValues: number[] = [];
  const random = (): number => {
    const value = rng.next();
    randomValues.push(value);
    return value;
  };
  const history: Action[] = [];
  const samples: Array<{ step: number; action: Action; selected: Action; basic: number[]; rich: number[]; spatial: number[]; tieOffset: number }> = [];
  const outcomes: Array<{ done: boolean; captured: boolean; score: number; pelletsLeft: number }> = [];
  let result;
  do {
    const obs = env.observe();
    const legal = env.getLegalActionIndices();
    const selected = agent.actGreedy(obs, legal, random, 'random');
    if (history.length % stride === 0) {
      const { world } = env;
      const patch: number[] = [];
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const x = (obs.pac.x + dx + world.width) % world.width;
        const y = obs.pac.y + dy;
        const inBounds = y >= 0 && y < world.height;
        patch.push(inBounds && !world.isWall(x, y) && !world.isGhostHouse(x, y) ? 0 : 1);
        patch.push(inBounds && world.powerPellets[y]?.[x] ? 1 : 0);
      }
      for (const action of legal) {
        const basic = Array.from(extractFeatures(obs, action));
        samples.push({ step: history.length, action, selected, basic, rich: [...basic, ...patch, ...obs.ghostHeadings], spatial: captureFeatures(env, obs, action), tieOffset: randomValues.length });
      }
    }
    history.push(selected);
    result = env.step(selected);
    outcomes.push({ done: result.done, captured: result.info.captured, score: result.info.score, pelletsLeft: result.info.pelletsLeft });
    simulatorSteps++;
  } while (!result.done);
  const won = result.info.pelletsLeft === 0;
  for (const sample of samples) {
    replay.reset(seed);
    for (let i = 0; i < sample.step; i++) { replay.step(history[i]); simulatorSteps++; }
    let branch = replay.step(sample.action);
    const immediateCapture = branch.info.captured;
    simulatorSteps++;
    const checkControl = (index: number): void => {
      if (sample.action !== sample.selected) return;
      const expected = outcomes[index];
      if (!expected || branch.done !== expected.done || branch.info.captured !== expected.captured
        || branch.info.score !== expected.score || branch.info.pelletsLeft !== expected.pelletsLeft) {
        throw new Error(`control replay mismatch seed=${seed} step=${index}`);
      }
    };
    checkControl(sample.step);
    let offset = sample.tieOffset;
    // Continue the original tie stream, with a deterministic extension.
    const extension = new SeededRng(seed ^ 0xE0A1);
    for (let i = 0; i < randomValues.length; i++) extension.next();
    for (let tick = 1; tick < 8 && !branch.done; tick++) {
      const action = agent.actGreedy(replay.observe(), replay.getLegalActionIndices(), () => randomValues[offset++] ?? extension.next(), 'random');
      if (sample.action === sample.selected && action !== history[sample.step + tick]) throw new Error(`control action mismatch seed=${seed} step=${sample.step + tick}`);
      branch = replay.step(action);
      simulatorSteps++;
      checkControl(sample.step + tick);
    }
    rows.push({ seed, step: sample.step, action: sample.action, basic: sample.basic, rich: sample.rich, spatial: sample.spatial, captured: branch.info.captured, immediateCapture, baselineWon: won });
  }
  console.log(`game ${game + 1}/${games}, examples ${rows.length}`);
}
writeFileSync(outputFile, JSON.stringify({ version: 1, policyFile, firstSeed, games, stride, horizon: 8, simulatorSteps, rows }));
