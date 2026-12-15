/** Evaluate saved CNNs at progressively earlier states of the same held-out teacher games. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PacmanEnvironment } from '../src/env/environment';
import { FrozenLookaheadPlayer, incompatibleLookahead } from '../src/rl/frozenPlayer';
import { DEFAULT_REWARD } from '../src/rl/rewardPresets';
import { loadCnnCheckpoint } from './cnn-checkpoint';
import { initializeBenchBackend } from './tensor-backend';

const [runDir, output, gamesArg = '40'] = process.argv.slice(2);
const games = Number(gamesArg);
if (!runDir || !output || !Number.isInteger(games) || games < 1 || games > 100) {
  throw new Error('Usage: cnn-endgame-handoff.ts RUN_DIR NEW_REPORT_JSON [TEACHER_GAMES]');
}
if (existsSync(output)) throw new Error(`Output already exists: ${output}`);

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const run = readJson(join(runDir, 'report.json'));
if (run.stage !== 'demo-confirm' || !run.passesEndgameGate) {
  throw new Error('Expected a completed demonstration confirmation with passing endgame results');
}

const thresholds = [150, 100, 60, 30, 10];
const sourceSeed = 69_000_000;
const started = performance.now();
const cases: { seed: number; states: Map<number, PacmanEnvironment> }[] = [];
const env = new PacmanEnvironment();
const unsupported = incompatibleLookahead(env.params);
if (unsupported.length) throw new Error(`Unsupported teacher environment: ${unsupported.join(', ')}`);
env.setParams({ reward: DEFAULT_REWARD });
let attempts = 0;
let teacherSteps = 0;
let teacherSearchSteps = 0;
while (cases.length < games && attempts < games * 8) {
  const seed = sourceSeed + attempts++;
  env.reset(seed);
  const teacher = new FrozenLookaheadPlayer(seed ^ 0x541c, seed ^ 0x32ed);
  const states = new Map<number, PacmanEnvironment>();
  for (;;) {
    const { selected, calls } = teacher.decide(env);
    teacherSteps++;
    teacherSearchSteps += calls;
    const turn = env.step(selected);
    if (turn.done) {
      if (turn.info.pelletsLeft === 0 && states.size === thresholds.length) cases.push({ seed, states });
      break;
    }
    if (thresholds.includes(turn.info.pelletsLeft) && !states.has(turn.info.pelletsLeft)) {
      states.set(turn.info.pelletsLeft, env.fork());
    }
  }
}
if (cases.length !== games) throw new Error(`Found only ${cases.length}/${games} complete teacher trajectories`);

async function main() {
  const backend = await initializeBenchBackend('wasm');
  let evalSteps = 0;
  const rows = [];
  for (const { seed, arm } of run.rows as { seed: number; arm: string }[]) {
    const dir = join(runDir, `seed-${seed}-${arm}`);
    const { agent, weightsSha256 } = loadCnnCheckpoint(dir, 1_000_000);
    const panel = [];
    for (const [index, from] of thresholds.entries()) {
      const next = thresholds[index + 1] ?? 0;
      const outcomes = [];
      for (const fixture of cases) {
        const snapshot = fixture.states.get(from);
        if (!snapshot) throw new Error(`Missing ${from}-pellet start for seed ${fixture.seed}`);
        const board = snapshot.fork();
        let reachedNext = false;
        for (;;) {
          const action = await agent.act(agent.encode(board), board.getLegalActionIndices(), Math.random);
          evalSteps++;
          const turn = board.step(action);
          const { pelletsLeft, captured, step } = turn.info;
          reachedNext ||= pelletsLeft <= next && (!captured || pelletsLeft === 0);
          if (!turn.done) continue;
          outcomes.push({
            gameSeed: fixture.seed, pelletsLeft, reachedNext,
            outcome: pelletsLeft === 0 ? 'clear' : captured ? 'capture' : 'timeout',
            steps: step - snapshot.stepCount,
          });
          break;
        }
      }
      panel.push({
        from, next, games: outcomes.length,
        clears: outcomes.filter(game => game.outcome === 'clear').length,
        reachNext: outcomes.filter(game => game.reachedNext).length,
        meanPelletsLeft: outcomes.reduce((sum, game) => sum + game.pelletsLeft, 0) / outcomes.length,
        outcomes,
      });
    }
    agent.dispose();
    rows.push({ seed, arm, weightsSha256, panel });
    console.log(`[handoff] seed ${seed} ${arm}`);
  }
  writeFileSync(output, JSON.stringify({
    backend, runDir, sourceSeed, attempts, thresholds, teacherSteps, teacherSearchSteps,
    evalSteps, wallSeconds: (performance.now() - started) / 1000, rows,
  }, null, 2) + '\n', { flag: 'wx' });
}

void main();
