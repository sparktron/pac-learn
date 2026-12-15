// Run with Node 22. Each job is a fresh model and uses common evaluation scoring.
import { mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { factorialDesign } from './cnn-factorial-design.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const [mode, requestedRoot, ...extra] = process.argv.slice(2);
if (!['smoke', 'overnight', 'quick', 'factorial', 'factorial-quick'].includes(mode) || extra.length) {
  throw new Error('Usage: node scripts/cnn-overnight-rewards.mjs smoke|overnight|quick|factorial|factorial-quick [new-output-dir]');
}
const quick = mode === 'quick' || mode === 'factorial-quick';
const factorial = mode.startsWith('factorial');
const design = factorial ? factorialDesign(quick) : null;
const overnight = mode === 'overnight';
const backend = quick ? 'cpu' : 'native-gpu';
const workerOption = process.env.PAC_CNN_WORKERS ?? '1';
if (!['1', '2'].includes(workerOption)) throw new Error('PAC_CNN_WORKERS must be 1 or 2');
const workers = Number(workerOption);
const minimumMinutes = overnight ? 480 : quick || factorial ? 0 : 30;
const [screenSteps, shortlistSteps, confirmSteps, extraSteps] = overnight
  ? [100_000, 500_000, 1_000_000, 100_000]
  : quick ? [16, 16, 16, 16] : factorial ? [50_000, 500_000, 1_000_000, 0] : [8_000, 20_000, 30_000, 16_000];
const baseline = { id: 'default', options: {} };
const preset = id => ({ id, options: { preset: id } });
const reward = (id, field, value) => ({ id, options: { [`reward.${field}`]: value } });
const hyper = (id, key, value) => ({ id, options: { [key]: value } });
const candidates = [
  baseline,
  ...['ghost-hunting', 'pellet-collection', 'survival', 'less-ghost-bonus', 'capture-penalty-120'].map(preset),
  reward('capture-250', 'deathPenalty', -250),
  reward('step-0', 'stepPenalty', 0),
  reward('step-05', 'stepPenalty', -0.5),
  reward('reverse-0', 'reversePenalty', 0),
  reward('reverse-5', 'reversePenalty', -5),
  reward('pellet-10', 'pelletReward', 10),
  reward('power-5', 'powerPelletReward', 5),
  reward('escalation-1', 'pelletEscalationMax', 1),
  reward('escalation-4', 'pelletEscalationMax', 4),
  reward('capture-25', 'deathPenalty', -25),
  reward('ghost-bonus-10', 'ghostEatReward', 10),
  { id: 'shaping-25', options: { 'reward.potentialShapingScale': 25, 'reward.potentialShapingGamma': 0.99 } },
  hyper('gamma-0985', 'gamma', 0.985),
  hyper('gamma-0995', 'gamma', 0.995),
  hyper('lr-0005', 'learningRate', 0.0005),
  hyper('lr-0002', 'learningRate', 0.002),
  hyper('epsilon-min-010', 'epsMin', 0.10),
  hyper('target-sync-500', 'targetSyncSteps', 500),
];
const ghostControl = preset('ghost-hunting');
const screen = design ? [baseline, ghostControl, ...design.rows] : quick ? [baseline, candidates[4], candidates[9]] : candidates;
const screenSeeds = quick ? [7] : [7, 11];
const shortlistSeeds = quick ? [17] : [17, 23, 31];
const confirmSeeds = quick ? [37] : [37, 43, 53];
const evalPanels = stage => {
  const start = { screen: 1, shortlist: 11, confirm: 21, extra: 31 }[stage];
  return Array.from({ length: quick ? 1 : 4 }, (_, i) => (start + i) * 1_000_000);
};
const evalEpisodes = stage => {
  if (quick) return 1;
  if (stage === 'screen' && factorial) return 10;
  if (overnight || factorial) return stage === 'screen' ? 25 : 50;
  return 5;
};

mkdirSync('bench-out', { recursive: true });
const root = requestedRoot ?? mkdtempSync(`bench-out/cnn-rewards-${mode}.`);
if (requestedRoot) mkdirSync(root); // Fail if the destination already exists.
const started = Date.now();
const runs = [];
const ranking = {};
const save = (file, value) => writeFileSync(join(root, file), JSON.stringify(value, null, 2) + '\n');
save('plan.json', {
  mode, backend, workers, minimumMinutes, startedAt: new Date(started).toISOString(),
  factors: design?.factors, screen, screenSeeds, shortlistSeeds, confirmSeeds, screenSteps, shortlistSteps,
  confirmSteps, extraSteps,
  evaluation: Object.fromEntries(['screen', 'shortlist', 'confirm', 'extra'].map(stage =>
    [stage, { panels: evalPanels(stage), gamesPerPanel: evalEpisodes(stage) }])),
});
console.log(`Results directory: ${root}`);

async function run(stage, candidate, seed, steps) {
  const dir = join(root, stage, `seed-${seed}-${candidate.id}`);
  mkdirSync(dir, { recursive: true });
  const log = join(dir, 'run.log');
  const options = {
    backend, observation: 'legacy', seed, gamma: 0.99, trainingSteps: steps,
    episodes: 10_000_000, maxSteps: quick ? 24 : 1000,
    maze: 'pacman-classic', ghosts: 2, endgameCurriculum: 0, trainEvery: 16,
    warmupTransitions: factorial ? (quick ? 16 : 512) : 16, batchSize: 16, replayCapacity: 50_000,
    learningRate: 0.001, targetSyncSteps: 2000, eps: 0.3, epsDecay: 0.9995, epsMin: 0.05,
    ...candidate.options,
    evalEpisodes: evalEpisodes(stage), evalPanels: evalPanels(stage).join(','),
    reportEverySteps: quick ? 0 : overnight ? 25_000 : 4_000,
    saveWeights: 1, outDir: dir,
  };
  writeFileSync(join(dir, 'args.json'), JSON.stringify(options, null, 2) + '\n');
  console.log(`[${new Date().toISOString()}] ${stage} ${candidate.id} seed=${seed} steps=${steps} log=${log}`);
  const fd = openSync(log, 'wx');
  try {
    const args = Object.entries(options).map(([key, value]) => `${key}=${value}`);
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        './node_modules/vite-node/dist/cli.mjs', 'scripts/cnn-bench.ts', '--', ...args,
      ], { stdio: ['ignore', fd, fd] });
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`Benchmark failed (${signal ?? code}). See ${log}`));
      });
    });
  } finally {
    closeSync(fd);
  }
  const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  const panels = summary.panels;
  if (summary.totalSteps !== steps || summary.runtime.updates !== Math.max(0, Math.floor(steps / options.trainEvery)
        - Math.ceil(options.warmupTransitions / options.trainEvery) + 1)
      || panels.length !== evalPanels(stage).length) {
    throw new Error(`Incomplete benchmark at ${dir}`);
  }
  const sum = key => panels.reduce((total, panel) => total + panel[key], 0);
  const result = {
    stage, id: candidate.id, seed, steps, dir,
    games: panels.length * options.evalEpisodes, wins: sum('wins'),
    captures: sum('captures'), timeouts: sum('timeouts'),
    meanPelletsLeft: sum('meanPelletsLeft') / panels.length,
    score: sum('avgScore') / panels.length,
    reversals: sum('reversals'), moves: sum('steps'),
  };
  runs.push(result);
  save('runs.json', runs);
  console.log(`  ${result.wins}/${result.games} wins, ${result.meanPelletsLeft.toFixed(1)} mean pellets left, score ${result.score.toFixed(1)}`);
}

function rank(stage, pool) {
  const results = pool.map(candidate => {
    const cells = runs.filter(run => run.stage === stage && run.id === candidate.id)
      .sort((a, b) => a.seed - b.seed);
    const sum = key => cells.reduce((total, cell) => total + cell[key], 0);
    return {
      id: candidate.id, seeds: cells.map(cell => cell.seed), games: sum('games'), wins: sum('wins'),
      pelletsLeft: sum('meanPelletsLeft') / cells.length, score: sum('score') / cells.length,
      captures: sum('captures'), timeouts: sum('timeouts'),
      reversalRate: sum('reversals') / sum('moves'),
    };
  });
  results.sort((a, b) => b.wins - a.wins || a.pelletsLeft - b.pelletsLeft || b.score - a.score || a.id.localeCompare(b.id));
  ranking[stage] = results;
  save('rankings.json', ranking);
  return results;
}

async function stage(name, pool, seeds, steps) {
  const jobs = seeds.flatMap(seed => pool.map(candidate => ({ seed, candidate })));
  let nextJob = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && nextJob < jobs.length) {
      const { seed, candidate } = jobs[nextJob++];
      try {
        await run(name, candidate, seed, steps);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(workers, jobs.length) }, worker));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  return rank(name, pool);
}

const screened = await stage('screen', screen, screenSeeds, screenSteps);
let shortlist;
let control = baseline;
if (design) {
  const analysis = design.analyze(screened);
  save('effects.json', analysis);
  const observed = screened.filter(row => row.id.startsWith('factor-'))
    .map(row => screen.find(candidate => candidate.id === row.id));
  const bestObserved = observed[0];
  // A full factorial already contains the model's proposed combination.
  const modeled = observed.find(candidate => JSON.stringify(candidate.options) === JSON.stringify(analysis.proposal.options));
  if (!modeled) throw new Error('Model proposal is missing from the full factorial');
  shortlist = [baseline, ghostControl, bestObserved, modeled.id === bestObserved.id ? observed[1] : modeled];
  control = ghostControl;
} else {
  shortlist = [
    baseline,
    ...screened.filter(row => row.id !== baseline.id).slice(0, quick ? 1 : 3)
      .map(row => screen.find(candidate => candidate.id === row.id)),
  ];
}
const shortResults = await stage('shortlist', shortlist, shortlistSeeds, shortlistSteps);
const finalistsByRank = shortResults.filter(row => row.id !== control.id && (!factorial || row.id !== baseline.id));
const finalist = shortlist.find(candidate => candidate.id === finalistsByRank[0].id);
const finalists = [control, finalist];
const confirmation = await stage('confirm', finalists, confirmSeeds, confirmSteps);

// If throughput is high, use the remaining time for additional matched pairs.
// These have their own step budget and are reported separately.
let extraSeed = 101;
while (Date.now() - started < minimumMinutes * 60_000) {
  await stage('extra', finalists, [extraSeed], extraSteps);
  extraSeed++;
}
const elapsedMinutes = (Date.now() - started) / 60_000;
save('result.json', { mode, workers, elapsedMinutes, finalist: finalist.id, confirmation, extra: ranking.extra ?? [] });
console.log(`Completed ${mode} in ${elapsedMinutes.toFixed(1)} minutes. See ${join(root, 'result.json')}`);
