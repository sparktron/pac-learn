/** Matched natural-endgame experiment. Run under Node 22 for the native GPU backend. */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { cpus } from 'node:os';
import { promisify } from 'node:util';

const [stage, destination, screenDirectory] = process.argv.slice(2).filter(value => value !== '--resume');
const resume = process.argv.slice(2).includes('--resume');
const presets = {
  smoke: { seeds: [89], steps: 320, every: 32, fixtureBase: 59_000_000, cases: 2, fullPanels: [60_000_000], fullGames: 2 },
  screen: { seeds: [89, 97, 139], steps: 250_000, every: 25_000, fixtureBase: 51_000_000, cases: 40, fullPanels: [55_000_000, 56_000_000], fullGames: 30 },
  confirm: { seeds: [149, 151, 157], steps: 500_000, every: 50_000, fixtureBase: 52_000_000, cases: 40, fullPanels: [57_000_000, 58_000_000], fullGames: 50 },
  'demo-smoke': { seeds: [163], steps: 640, every: 64, fixtureBase: 59_000_000, cases: 2, fullPanels: [60_000_000], fullGames: 2 },
  'demo-screen': { seeds: [163, 167, 173], steps: 250_000, every: 25_000, fixtureBase: 61_000_000, cases: 40, fullPanels: [63_000_000, 64_000_000], fullGames: 30 },
  'demo-confirm': {
    seeds: [179, 181, 191, 193, 197, 199], steps: 1_000_000, every: 50_000,
    fixtureBase: 65_000_000, cases: 40, fullPanels: [67_000_000, 68_000_000], fullGames: 50,
  },
  'bridge-smoke': {
    seeds: [211], steps: 1600, every: 160, fixtureBase: 59_000_000, cases: 2,
    fullPanels: [60_000_000], fullGames: 1,
  },
  'bridge-screen': {
    seeds: [211, 223, 227], steps: 500_000, every: 50_000, fixtureBase: 71_000_000, cases: 40,
    fullPanels: [73_000_000, 74_000_000], fullGames: 40,
  },
  'full-demo-smoke': {
    seeds: [229], steps: 2000, every: 200, fixtureBase: 59_000_000, cases: 2,
    fullPanels: [60_000_000], fullGames: 1,
  },
  'full-demo-screen': {
    seeds: [229, 233, 239], steps: 500_000, every: 50_000, fixtureBase: 77_000_000, cases: 40,
    fullPanels: [79_000_000, 80_000_000], fullGames: 40,
  },
};
if (!Object.hasOwn(presets, stage) || !destination) {
  throw new Error('Usage: node scripts/cnn-endgame-experiment.mjs STAGE OUTPUT_DIR [SCREEN_DIR] [--resume]\n'
    + `Stages: ${Object.keys(presets).join(', ')}`);
}
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const smoke = stage.endsWith('smoke');
const bridgeExperiment = stage.startsWith('bridge-');
const fullDemo = stage.startsWith('full-demo-');
const demonstration = stage.startsWith('demo-') || bridgeExperiment || fullDemo;
const confirmation = stage.endsWith('confirm');
const backend = process.env.PAC_CNN_BACKEND ?? (smoke ? 'cpu' : 'native-gpu');
function stop(message) {
  console.error(`[cnn-endgame] ${message}`);
  process.exit(1);
}
if (backend.startsWith('native-') && Number(process.versions.node.split('.')[0]) >= 23) {
  stop(`The ${backend} backend requires Node 22 or earlier. You are running ${process.version}. Run 'nvm use 22' and retry.`);
}
if (confirmation) {
  if (!screenDirectory) stop('Confirmation requires the output directory from a completed screen.');
  const reportPath = join(screenDirectory, 'report.json');
  let screen;
  try {
    screen = readJson(reportPath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    stop(`No completed screen report at ${reportPath}. Finish the screen before running confirmation.`);
  }
  const expectedStage = demonstration ? 'demo-screen' : 'screen';
  if (screen.stage !== expectedStage || screen.passesEndgameGate !== true) {
    stop(`Confirmation requires a passing ${expectedStage} report. See ${reportPath}.`);
  }
}

const settings = presets[stage];
const out = resolve(destination);
const mix = smoke ? 0.5 : 0.2;
const teacherMix = demonstration ? (stage === 'demo-smoke' ? 1 : 0.5) : 0;
const fixtureFile = join(out, 'fixtures.json');
const startedAt = performance.now();
const workers = Number(process.env.PAC_CNN_WORKERS ?? (resume ? '1' : '2'));
if (![1, 2].includes(workers)) stop('PAC_CNN_WORKERS must be 1 or 2.');
if (!resume) {
  try {
    mkdirSync(out);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    stop(`Output path already exists at ${out}. Use --resume for an interrupted run or use a fresh directory.`);
  }
}
const files = [
  'scripts/cnn-bench.ts', 'scripts/tensor-backend.ts', 'scripts/cnn-endgame-fixtures.ts',
  'scripts/cnn-endgame-experiment.mjs', 'src/env/environment.ts', 'src/rl/cnnDqn.ts',
  'src/rl/frozenPlayer.ts', 'src/rl/frozenLookahead.json', 'src/rl/lookahead.ts', 'package-lock.json',
];
const exec = promisify(execFile);
const git = async (...args) => (await exec('git', args, { encoding: 'utf8' })).stdout.trim();
const common = [
  `backend=${backend}`, 'preset=ghost-hunting', 'observation=legacy', 'episodes=10000000',
  'maze=pacman-classic', 'ghosts=2', 'maxSteps=1000', 'endgameCurriculum=0', 'captureExamples=0',
  `endgameFixtures=${fixtureFile}`, `trainingSteps=${settings.steps}`, `checkpointEvery=${settings.every}`,
  `evalPanels=${settings.fullPanels.join(',')}`, `evalEpisodes=${settings.fullGames}`,
  'trainEvery=16', `warmupTransitions=${smoke ? 16 : 512}`, 'batchSize=16', 'replayCapacity=50000',
  'gamma=0.99', 'learningRate=0.001', 'targetSyncSteps=2000', 'eps=0.3', 'epsDecay=0.9995', 'epsMin=0.05',
  `reportEverySteps=${settings.every}`, 'saveWeights=1',
];
const candidateArm = fullDemo ? 'full-teacher' : bridgeExperiment ? 'bridge' : demonstration ? 'teacher' : 'endgame';
const jobs = settings.seeds.flatMap(seed => ['control', candidateArm].map(arm => {
  const fixtureMix = arm === 'control' && !demonstration ? 0 : mix;
  const finishMix = arm === 'teacher' || bridgeExperiment || fullDemo ? teacherMix : 0;
  const bridge = Number(arm === 'bridge');
  const fullTeacherMix = arm === 'full-teacher' ? (smoke ? 0.5 : 0.05) : 0;
  const dir = join(out, `seed-${seed}-${arm}`);
  const args = [...common, `seed=${seed}`, `fixedEndgameMix=${fixtureMix}`, `teacherFinishMix=${finishMix}`,
    `teacherBridge=${bridge}`, `fullBoardTeacherMix=${fullTeacherMix}`, `outDir=${dir}`];
  return { seed, arm, dir, fixtureMix, finishMix, bridge, fullTeacherMix, args };
}));
const threads = {
  TF_NUM_INTRAOP_THREADS: process.env.TF_NUM_INTRAOP_THREADS ?? '2',
  TF_NUM_INTEROP_THREADS: process.env.TF_NUM_INTEROP_THREADS ?? '1',
};
const fixtureArgs = [fixtureFile, String(settings.fixtureBase), String(settings.cases)];
const minimumImprovedSeeds = demonstration && confirmation ? 4 : 2;
const gate = fullDemo
  ? 'Trailing five checkpoints: +5 percentage points on reaching 60 from a full board, positive on at least two seeds, and no pooled decline in full-board, 30-pellet or 10-pellet clears.'
  : bridgeExperiment
  ? 'Trailing five checkpoints: +5 percentage points on reaching 10 from 30, positive on at least two seeds, and no pooled 30-pellet, 10-pellet, or full-board clear-rate regression.'
  : `Trailing five checkpoints: +5 percentage points on 10-pellet clears, positive on at least ${minimumImprovedSeeds} seeds, and no pooled full-board win-rate regression.`;
const planPath = join(out, 'plan.json');
const reportPath = join(out, 'report.json');
const plan = {
  stage, settings, backend, mix, teacherMix, gate, jobs, fixtureArgs, threads, screenDirectory,
  hypothesis: fullDemo
    ? 'Successful full-board demonstrations help the CNN reach late game from spawn and preserve finishing skill.'
    : bridgeExperiment
    ? 'Teacher 30-to-10 routes help the CNN reach the last 10 pellets on its own and preserve finishing skill.'
    : demonstration
    ? 'Adding successful teacher finishes to real late-game starts improves held-out late-game clears without reducing full-board clears.'
    : 'Practice from real late-game starts improves held-out late-game clears without reducing full-board clears.',
  gitHead: await git('rev-parse', 'HEAD'), gitStatus: await git('status', '--porcelain'),
  sha256: Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])),
  node: process.version, cpu: cpus()[0]?.model, tfjs: readJson('node_modules/@tensorflow/tfjs/package.json').version, workers,
};
if (resume) {
  if (existsSync(reportPath)) stop(`Run already has a report at ${reportPath}.`);
  if (!existsSync(planPath) || !existsSync(fixtureFile)) stop('Resume requires the original plan and fixture file.');
  const previous = readJson(planPath);
  for (const key of ['stage', 'backend', 'node', 'tfjs', 'jobs', 'fixtureArgs', 'threads']) {
    assert.deepEqual(plan[key], previous[key], `Cannot resume because ${key} differs from the original plan.`);
  }
  for (const [file, hash] of Object.entries(plan.sha256)) {
    if (file !== 'scripts/cnn-endgame-experiment.mjs') {
      assert.equal(hash, previous.sha256[file], `Cannot resume because ${file} changed.`);
    }
  }
} else {
  writeFileSync(planPath, JSON.stringify(plan, null, 2), { flag: 'wx' });
}

const lock = join(out, '.running');
try {
  writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  stop(`A launcher lock exists at ${lock}. Check the PID in it before retrying.`);
}
process.on('exit', () => unlinkSync(lock));

function run(script, args, path) {
  return new Promise((resolveJob, reject) => {
    const log = openSync(path, 'w');
    try {
      const processJob = spawn(process.execPath, ['./node_modules/vite-node/dist/cli.mjs', script, '--', ...args], {
        env: { ...process.env, ...threads },
        stdio: ['ignore', log, log],
      });
      processJob.once('error', reject);
      processJob.once('close', (code, signal) => {
        if (code === 0) resolveJob();
        else reject(new Error(`Job exited with ${signal ?? code}. See ${path}`));
      });
    } finally {
      closeSync(log);
    }
  });
}
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
function rate(panels, metric) {
  return panels.reduce((sum, panel) => sum + panel[metric], 0)
    / panels.reduce((sum, panel) => sum + panel.games, 0);
}
function summarizeJob({ seed, arm, dir, fixtureMix, finishMix, bridge, fullTeacherMix }) {
  const summary = readJson(join(dir, 'summary.json'));
  assert.equal(summary.totalSteps, settings.steps);
  assert.equal(summary.config.seed, seed);
  assert.equal(summary.config.fixedEndgameMix, fixtureMix);
  assert.equal(summary.config.teacherFinishMix, finishMix);
  assert.equal(summary.config.teacherBridge, bridge);
  assert.equal(summary.config.fullBoardTeacherMix, fullTeacherMix);
  assert.equal(summary.runtime.requestedBackend, backend);
  assert(readFileSync(join(dir, 'online.f32')).length > 0);
  const warmup = smoke ? 16 : 512;
  assert.equal(summary.runtime.updates, Math.floor(settings.steps / 16) - warmup / 16 + 1);
  assert.equal(summary.fixtureEpisodes > 0, fixtureMix > 0);
  assert.equal(summary.teacherSteps > 0, finishMix > 0);
  assert.equal(summary.teacherClears > 0, finishMix > 0);
  assert.equal(summary.bridgeHandoffs > 0, bridge > 0);
  assert.equal(summary.fullTeacherClears > 0, fullTeacherMix > 0);
  const checkpoints = readFileSync(join(dir, 'checkpoints.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(checkpoints.map(value => value.trainingSteps),
    Array.from({ length: Math.floor(settings.steps / settings.every) }, (_, index) => settings.every * (index + 1)));
  const curve = checkpoints.map(checkpoint => {
    const { panels, endgames, trainingSteps } = checkpoint;
    assert.equal(panels.length, settings.fullPanels.length);
    const from10 = [endgames.from10];
    const from30 = [endgames.from30];
    assert(from10[0].games === settings.cases && from30[0].games === settings.cases);
    for (const panel of [...panels, ...from10, ...from30]) {
      assert.equal(panel.wins + panel.captures + panel.timeouts, panel.games);
      assert.equal(panel.outcomes.length, panel.games);
    }
    return {
      trainingSteps,
      clearFrom10: rate(from10, 'wins'),
      clearFrom30: rate(from30, 'wins'),
      reach10From30: rate(from30, 'reach10'),
      pelletsLeftFrom10: from10[0].meanPelletsLeft,
      pelletsLeftFrom30: from30[0].meanPelletsLeft,
      fullBoardClear: rate(panels, 'wins'),
      fullBoardReach30: rate(panels, 'reach30'),
      fullBoardReach60: rate(panels, 'reach60'),
      fullBoardReach10: rate(panels, 'reach10'),
      fullBoardPelletsLeft: mean(panels.map(panel => panel.meanPelletsLeft)),
      fullBoardScore: mean(panels.map(panel => panel.avgScore)),
    };
  });
  const metrics = Object.keys(curve[0]).filter(key => key !== 'trainingSteps');
  const rolling = curve.slice(4).map((point, index) => ({
    trainingSteps: point.trainingSteps,
    ...Object.fromEntries(metrics.map(metric => [metric, mean(curve.slice(index, index + 5).map(value => value[metric]))])),
  }));
  return {
    seed, arm, curve, rolling, trailingFive: rolling.at(-1),
    trainingSteps: summary.totalSteps, fixtureReplaySteps: summary.fixtureReplaySteps,
    evalSteps: summary.evalSteps, fixtureEpisodes: summary.fixtureEpisodes, fixtureWins: summary.fixtureWins,
    fixtureTrainingSteps: summary.fixtureTrainingSteps,
    teacherEpisodes: summary.teacherEpisodes, teacherClears: summary.teacherClears, teacherSteps: summary.teacherSteps,
    bridgeStarts: summary.bridgeStarts, bridgeHandoffs: summary.bridgeHandoffs, bridgeSteps: summary.bridgeSteps,
    fullTeacherStarts: summary.fullTeacherStarts, fullTeacherClears: summary.fullTeacherClears, fullTeacherSteps: summary.fullTeacherSteps,
    trainingSeconds: summary.trainingSec, fixtureSetupSeconds: summary.fixtureSetupSec,
    jobSecondsAfterSetup: summary.runtime.elapsedSec,
  };
}

if (!resume) await run('scripts/cnn-endgame-fixtures.ts', fixtureArgs, join(out, 'fixtures.log'));
const pending = jobs.filter(job => {
  if (!resume || !existsSync(join(job.dir, 'summary.json'))) return true;
  summarizeJob(job);
  console.log(`[cnn-endgame] Keeping completed seed ${job.seed} ${job.arm}`);
  return false;
});
if (resume && pending.length) {
  const archive = mkdtempSync(join(out, 'resume-'));
  writeFileSync(join(archive, 'attempt.json'), JSON.stringify({
    started: new Date().toISOString(), workers, pending,
    fixturesSha256: createHash('sha256').update(readFileSync(fixtureFile)).digest('hex'),
    launcherSha256: plan.sha256['scripts/cnn-endgame-experiment.mjs'],
  }, null, 2));
  for (const job of pending) {
    if (existsSync(job.dir)) renameSync(job.dir, join(archive, basename(job.dir)));
  }
}
for (let i = 0; i < pending.length; i += workers) {
  const group = pending.slice(i, i + workers);
  const outcomes = await Promise.allSettled(group.map(async job => {
    mkdirSync(job.dir);
    await run('scripts/cnn-bench.ts', job.args, join(job.dir, 'run.log'));
    console.log(`[cnn-endgame] Finished seed ${job.seed} ${job.arm}`);
  }));
  for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason;
}

const rows = jobs.map(summarizeJob);
const paired = settings.seeds.map(seed => {
  const [control, treatment] = rows.filter(row => row.seed === seed);
  const diff = metric => treatment.trailingFive[metric] - control.trailingFive[metric];
  return {
    seed, clearFrom10: diff('clearFrom10'), clearFrom30: diff('clearFrom30'),
    reach10From30: diff('reach10From30'), fullBoardClear: diff('fullBoardClear'),
    fullBoardReach60: diff('fullBoardReach60'),
  };
});
const lateGain = mean(paired.map(pair => pair.clearFrom10));
const fullGain = mean(paired.map(pair => pair.fullBoardClear));
const bridgeGain = mean(paired.map(pair => pair.reach10From30));
const from30Gain = mean(paired.map(pair => pair.clearFrom30));
const primary = fullDemo ? 'fullBoardReach60' : bridgeExperiment ? 'reach10From30' : 'clearFrom10';
const primaryGain = mean(paired.map(pair => pair[primary]));
const preservesFinishing = !(bridgeExperiment || fullDemo) || (lateGain >= -1e-10 && from30Gain >= -1e-10);
const passesEndgameGate = !smoke && primaryGain >= 0.05 - 1e-10 && fullGain >= -1e-10 && preservesFinishing
  && paired.filter(pair => pair[primary] > 1e-10).length >= minimumImprovedSeeds;
const clearsPromotionGate = confirmation && passesEndgameGate && fullGain > 1e-10
  && paired.filter(pair => pair.fullBoardClear > 1e-10).length >= minimumImprovedSeeds;
const { groups, steps: fixtureGenerationSteps, searchSteps: fixtureSearchSteps, wallSeconds: fixtureBuildSeconds } = readJson(fixtureFile);
const teacher = Object.fromEntries(Object.entries(groups).map(([group, { fixtures, attempts }]) => [
  group, { attempts, games: fixtures.length, clears: fixtures.filter(fixture => fixture.teacherOutcome === 'clear').length },
]));
const report = {
  stage, rows, paired, primary, primaryGain, lateGain, fullGain, bridgeGain, from30Gain, passesEndgameGate, clearsPromotionGate,
  teacher, fixtureGenerationSteps, fixtureSearchSteps, fixtureBuildSeconds, resumed: resume,
  jobsKept: jobs.length - pending.length, wallSeconds: (performance.now() - startedAt) / 1000,
};
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(`[cnn-endgame] Report saved to ${join(out, 'report.json')}`);
