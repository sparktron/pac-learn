/** Replay clone failures and hand the same live states to the frozen teacher. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Action } from '../src/engine/types';
import { PacmanEnvironment, type StepResult } from '../src/env/environment';
import { CnnDqnAgent, parseCnnObservation } from '../src/rl/cnnDqn';
import { FrozenLookaheadPlayer, incompatibleLookahead } from '../src/rl/frozenPlayer';
import { DEFAULT_REWARD } from '../src/rl/rewardPresets';
import { loadCnnWeights } from './cnn-checkpoint';
import { initializeBenchBackend } from './tensor-backend';

const [runDir, output, count = '40'] = process.argv.slice(2);
const games = Number(count);
if (!runDir || !output || !Number.isInteger(games) || games < 1 || games > 100) {
  throw new Error('Usage: cnn-clone-recovery.ts CLONE_RUN_DIR NEW_REPORT_JSON [GAMES_PER_CLONE]');
}
if (existsSync(output)) throw new Error(`Output already exists: ${output}`);
const plan = JSON.parse(readFileSync(join(runDir, 'plan.json'), 'utf8')) as { observation: string };
const report = JSON.parse(readFileSync(join(runDir, 'report.json'), 'utf8')) as {
  mode: string;
  rows: { seed: number }[];
};
if (report.mode !== 'screen' || !report.rows.length) throw new Error('Expected a completed clone screen');

const gameSeedBase = 87_000_000;
const started = performance.now();
const makeBoard = (seed: number) => {
  const env = new PacmanEnvironment();
  const unsupported = incompatibleLookahead(env.params);
  if (unsupported.length) throw new Error(`Unsupported teacher environment: ${unsupported.join(', ')}`);
  env.setParams({ reward: DEFAULT_REWARD });
  env.reset(seed);
  return env;
};
const makeTeacher = (seed: number) => new FrozenLookaheadPlayer(seed ^ 0x541c, seed ^ 0x32ed);
const unexpectedRandom = () => { throw new Error('Frozen clone asked for exploration'); };
const steps = { original: 0, cloneBranch: 0, teacherBranch: 0, teacherSpawn: 0, teacherPrefix: 0, teacherSearch: 0 };

function teacherAction(teacher: FrozenLookaheadPlayer, board: PacmanEnvironment) {
  const { selected, calls } = teacher.decide(board);
  steps.teacherSearch += calls;
  return selected;
}

function terminal({ info }: StepResult) {
  return {
    outcome: info.pelletsLeft === 0 ? 'clear' : info.captured ? 'capture' : 'timeout',
    tick: info.step, pelletsLeft: info.pelletsLeft, score: info.score,
  };
}

function finishWithTeacher(board: PacmanEnvironment, teacher: FrozenLookaheadPlayer, counter: 'teacherSpawn' | 'teacherBranch') {
  for (;;) {
    const turn = board.step(teacherAction(teacher, board));
    steps[counter]++;
    if (turn.done) return terminal(turn);
  }
}

async function chooseClone(agent: CnnDqnAgent, board: PacmanEnvironment) {
  return agent.act(agent.encode(board), board.getLegalActionIndices(), unexpectedRandom);
}

async function followClone(board: PacmanEnvironment, agent: CnnDqnAgent) {
  for (;;) {
    const turn = board.step(await chooseClone(agent, board));
    steps.cloneBranch++;
    if (turn.done) return terminal(turn);
  }
}

const backend = await initializeBenchBackend('wasm');
const spawn = Array.from({ length: games }, (_, i) => {
  const gameSeed = gameSeedBase + i;
  return { gameSeed, ...finishWithTeacher(makeBoard(gameSeed), makeTeacher(gameSeed), 'teacherSpawn') };
});
const rows = [];
for (const { seed } of report.rows) {
  const agent = new CnnDqnAgent({ seed, epsilon: 0 }, parseCnnObservation(plan.observation));
  const weightsSha256 = loadCnnWeights(agent, join(runDir, `seed-${seed}-online.f32`));
  const outcomes = [];
  for (const { gameSeed } of spawn) {
    const env = makeBoard(gameSeed);
    const teacher = makeTeacher(gameSeed);
    const actions: Action[] = [];
    let first: { tick: number; cloneAction: Action; teacherAction: Action; fatal: boolean } | undefined;
    for (;;) {
      const action = await chooseClone(agent, env);
      const expected = first ? undefined : teacherAction(teacher, env);
      actions.push(action);
      const turn = env.step(action);
      steps.original++;
      if (!first && expected !== undefined && expected !== action) {
        first = { tick: env.stepCount, cloneAction: action, teacherAction: expected, fatal: turn.info.captured };
      }
      if (!turn.done) continue;

      const original = terminal(turn);
      const handoffs = [];
      const points = [
        { name: 'afterFirstDisagreement', tick: first && first.tick < original.tick ? first.tick : undefined },
        { name: 'fourBeforeCapture', tick: original.outcome === 'capture' && original.tick >= 4 ? original.tick - 4 : undefined },
        { name: 'lastDecision', tick: original.outcome === 'capture' ? original.tick - 1 : undefined },
      ];
      for (const point of points) {
        if (point.tick === undefined) continue;
        const board = makeBoard(gameSeed);
        const continuation = makeTeacher(gameSeed);
        // Advance teacher tie/search RNG on the real clone prefix, discarding its decisions.
        for (const action of actions.slice(0, point.tick)) {
          teacherAction(continuation, board);
          const prefixTurn = board.step(action);
          steps.teacherPrefix++;
          assert(!prefixTurn.done);
        }
        assert.equal(board.stepCount, point.tick);
        const clone = await followClone(board.fork(), agent);
        assert.deepEqual(clone, original, 'Replaying the same clone state changed the outcome');
        const recovered = finishWithTeacher(board.fork(), continuation, 'teacherBranch');
        handoffs.push({ ...point, pelletsAtHandoff: board.pelletsLeft, clone, teacher: recovered });
      }
      outcomes.push({ gameSeed, original, first, handoffs });
      break;
    }
  }
  agent.dispose();
  rows.push({ seed, weightsSha256, outcomes });
  console.log(`[clone-recovery] seed=${seed} paired games=${games}`);
}
writeFileSync(output, JSON.stringify({
  runDir, backend, gameSeedBase, games, spawn, rows, steps, wallSeconds: (performance.now() - started) / 1000,
}, null, 2) + '\n', { flag: 'wx' });
