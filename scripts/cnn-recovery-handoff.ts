/** Test how long the teacher needs control when the frozen CNN is about to be captured. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PacmanEnvironment } from '../src/env/environment';
import { CnnDqnAgent, parseCnnObservation } from '../src/rl/cnnDqn';
import { FrozenLookaheadPlayer, incompatibleLookahead } from '../src/rl/frozenPlayer';
import { DEFAULT_REWARD } from '../src/rl/rewardPresets';
import { loadCnnWeights } from './cnn-checkpoint';
import { initializeBenchBackend } from './tensor-backend';

const [runDir, output, count = '40', seedBaseArg = '109000000'] = process.argv.slice(2);
const games = Number(count);
const seedBase = Number(seedBaseArg);
if (!runDir || !output || !Number.isInteger(games) || games < 1 || games > 100 ||
    !Number.isSafeInteger(seedBase) || seedBase < 1 || seedBase + games > 0x7fffffff) {
  throw new Error('Usage: cnn-recovery-handoff.ts RECOVERY_RUN_DIR NEW_REPORT_JSON [GAMES_PER_CNN] [GAME_SEED_BASE]');
}
if (existsSync(output)) throw new Error(`Output already exists: ${output}`);
const plan = JSON.parse(readFileSync(join(runDir, 'plan.json'), 'utf8')) as { observation: string };
const report = JSON.parse(readFileSync(join(runDir, 'report.json'), 'utf8')) as {
  mode: string;
  rows: { seed: number; arm: string }[];
};
const checkpoints = report.rows.filter(row => row.arm === 'recovery-sequence');
if (report.mode !== 'recovery-screen' || checkpoints.length !== 3) {
  throw new Error('Expected a completed three-seed recovery sequence screen');
}

const started = performance.now();
const backend = await initializeBenchBackend('wasm');
const unexpectedRandom = () => { throw new Error('Frozen clone asked for exploration'); };
const variants = [
  { name: 'cnn', teacherBudget: 0 },
  { name: 'one-move', teacherBudget: 1 },
  { name: '16-move', teacherBudget: 16 },
  { name: 'until-terminal', teacherBudget: Infinity },
];

async function play(agent: CnnDqnAgent, gameSeed: number, teacherBudget: number) {
  const board = new PacmanEnvironment();
  const unsupported = incompatibleLookahead(board.params);
  if (unsupported.length) throw new Error(`Unsupported teacher environment: ${unsupported.join(', ')}`);
  board.setParams({ reward: DEFAULT_REWARD });
  board.reset(gameSeed);
  const teacher = new FrozenLookaheadPlayer(gameSeed ^ 0x541c, gameSeed ^ 0x32ed);
  let remaining = 0;
  let firstHandoff: { tick: number; pelletsLeft: number } | undefined;
  let interventions = 0;
  let teacherMoves = 0;
  let probeSteps = 0;
  let teacherSearchSteps = 0;
  let minAlivePellets = board.pelletsLeft;
  for (;;) {
    let action;
    if (remaining === 0) {
      action = await agent.act(agent.encode(board), board.getLegalActionIndices(), unexpectedRandom);
      if (teacherBudget > 0) {
        const { info } = board.fork().step(action);
        probeSteps++;
        if (info.captured && info.pelletsLeft > 0) {
          firstHandoff ??= { tick: info.step - 1, pelletsLeft: board.pelletsLeft };
          interventions++;
          remaining = teacherBudget;
        }
      }
    }
    if (remaining > 0) {
      const { selected, calls } = teacher.decide(board);
      action = selected;
      remaining--;
      teacherMoves++;
      teacherSearchSteps += calls;
    }
    if (action === undefined) throw new Error('Missing action');
    const { done, info } = board.step(action);
    const { step, captured, pelletsLeft } = info;
    if (!captured || pelletsLeft === 0) minAlivePellets = Math.min(minAlivePellets, pelletsLeft);
    if (done) {
      return {
        gameSeed, step, pelletsLeft, minAlivePellets, firstHandoff: firstHandoff ?? null,
        interventions, teacherMoves, probeSteps, teacherSearchSteps,
        outcome: pelletsLeft === 0 ? 'clear' : captured ? 'capture' : 'timeout',
      };
    }
  }
}

const rows = [];
for (const { seed } of checkpoints) {
  const agent = new CnnDqnAgent({ seed, epsilon: 0 }, parseCnnObservation(plan.observation));
  try {
    const weightsSha256 = loadCnnWeights(agent, join(runDir, `seed-${seed}-recovery-sequence-online.f32`));
    for (const { name, teacherBudget } of variants) {
      const outcomes = [];
      for (let i = 0; i < games; i++) outcomes.push(await play(agent, seedBase + i, teacherBudget));
      const summary = {
        clears: outcomes.filter(game => game.outcome === 'clear').length,
        reach60: outcomes.filter(game => game.minAlivePellets <= 60).length,
        reach30: outcomes.filter(game => game.minAlivePellets <= 30).length,
        meanPelletsLeft: outcomes.reduce((sum, game) => sum + game.pelletsLeft, 0) / games,
        teacherMoves: outcomes.reduce((sum, game) => sum + game.teacherMoves, 0),
      };
      rows.push({ seed, variant: name, weightsSha256, summary, outcomes });
      console.log(`[recovery-handoff] seed=${seed} mode=${name} clears=${summary.clears}/${games} reach60=${summary.reach60}/${games}`);
    }
  } finally {
    agent.dispose();
  }
}
writeFileSync(output, JSON.stringify({
  runDir, backend, seedBase, games, wallSeconds: (performance.now() - started) / 1000, rows,
}, null, 2) + '\n', { flag: 'wx' });
