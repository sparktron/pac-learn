// @vitest-environment node
import { execFile } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readTrainingState } from '../scripts/lib/trainingState';
import { LinearQLearningAgent } from './rl/linearQlearning';
import { QLearningAgent } from './rl/qlearning';
import { LINEAR_HYPER_DEFAULTS, TABULAR_HYPER_DEFAULTS } from './rl/hyperDefaults';

// A run stopped and continued with resume= must end exactly where an
// uninterrupted run does: same weights, target, random streams, game in
// progress, episodes and evaluations. These run the real bench.
const run = promisify(execFile);
const command = (flags: string[]): string[] => ['node_modules/vite-node/dist/cli.mjs', 'scripts/overnight-bench.ts', '--', ...flags];
const bench = (...flags: string[]) => run(process.execPath, command(flags));
const checkRun = (dir: string, ...flags: string[]) => run(process.execPath,
  ['node_modules/vite-node/dist/cli.mjs', 'scripts/check-run.ts', '--', dir, ...flags]);
const TIMEOUT = 180_000;

let root: string;
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'pac-resume-')); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

const lines = (dir: string, file: string): string[][] =>
  readFileSync(join(dir, file), 'utf8').trim().split('\n').map(line => line.split(','));

/** Everything a run leaves behind, apart from times and speeds. */
const outcome = (dir: string) => {
  const { agent, env, decision, rng, episodeRng, exploration, counters, stats, csvBytes: _bytes } = readTrainingState(join(dir, 'training-state.bin'));
  const { elapsedMs: _elapsed, episodeElapsedMs: _episode, ...counts } = counters;
  const { timestamp: _time, ...policy } = JSON.parse(readFileSync(join(dir, 'policy-latest.json'), 'utf8'));
  return {
    agent, env, decision, rng, episodeRng, exploration, counts, stats, policy,
    episodes: lines(dir, 'episodes.csv').map(row => row.filter((_, i) => i !== 5)), // stepsPerSec
    evals: lines(dir, 'evals.csv'),
  };
};

const EVAL = ['evalEpisodes=3', 'evalEvery=4', 'snapshotEvery=0'];

describe('bench resume', () => {
  test.each([
    // Stops fall mid-episode, before the first target sync (2,000 updates) and after it.
    { name: 'the defaults', flags: [], stops: [1_501, 3_207], total: 4_600 },
    { name: 'tabular with 3-step returns, curriculum and a decaying floor', stops: [1_501, 3_207], total: 4_600,
      flags: ['algorithm=tabular', 'nStep=3', 'endgameCurriculum=0.5', 'eps=0.21', 'epsDecay=0.99', 'epsMinDecay=0.99', 'epsMinFloor=0.05', 'seed=31'] },
    { name: 'a warm-started 14-feature policy with 4-step returns', stops: [1_501], total: 3_200, warm: true,
      flags: ['nStep=4', 'trainActions=none', 'playActions=escape', 'seed=43'] },
    { name: 'escape depth only with a step schedule and split streams', stops: [1_501, 3_207], total: 4_600,
      flags: ['escapeFeatures=depth', 'trainActions=none', 'playActions=none', 'epsSteps=5000', 'epsEnd=0.07', 'splitStreams=1', 'seed=31'] },
  ])('matches an uninterrupted run: $name', async ({ name, flags, stops, total, warm }) => {
    const base = join(root, name.replace(/\W+/g, '-'));
    const start = `${base}-start.json`;
    const all = [...EVAL, ...flags];
    if (warm) {
      const agent = new LinearQLearningAgent({ ...LINEAR_HYPER_DEFAULTS, lambda: 0.001 }, false, { train: 'none', play: 'none' }, true);
      agent.w.forEach((_, i) => { agent.w[i] = Math.sin(i + 1); });
      writeFileSync(start, JSON.stringify(agent.serialize('pacman-classic', 2)));
      all.push(`loadPolicy=${start}`);
    }
    const whole = `${base}-whole`;
    const parts = `${base}-parts`;
    await Promise.all([
      bench(...all, `outDir=${whole}`, `trainingSteps=${total}`),
      bench(...all, `outDir=${parts}`, `trainingSteps=${stops[0]}`),
    ]);
    if (warm) rmSync(start); // a resume must not need the original file
    const warmStart = `${base}-warm`;
    const stoppedPolicy = `${base}-stopped.json`;
    cpSync(join(parts, 'policy-latest.json'), stoppedPolicy);

    // The stop is a real one: unfinished episode, decayed exploration, target behind the weights.
    const stopped = readTrainingState(join(parts, 'training-state.bin'));
    expect(stopped.env.fields.stepCount).toBeGreaterThan(0);
    expect(stopped.decision).toBeTruthy();
    expect(stopped.agent.pending).toHaveLength(Number(flags.find(f => f.startsWith('nStep='))?.slice(6) ?? 1) - 1);
    if (stopped.agent.algorithm === 'linear') expect(stopped.agent.wTarget).not.toEqual(stopped.agent.w);

    for (const limit of [...stops.slice(1), total]) await bench(`resume=${parts}`, `trainingSteps=${limit}`);
    expect(outcome(parts)).toEqual(outcome(whole));

    const manifest = JSON.parse(readFileSync(join(parts, 'manifest.json'), 'utf8'));
    expect(manifest.resumed.map((r: { totalSteps: number }) => r.totalSteps)).toEqual(stops);
    expect(manifest.status).toEqual({ reason: 'completed', totalSteps: total });

    // Loading the stopped policy for the same remaining steps is a different run.
    await bench(...all.filter(f => !f.startsWith('loadPolicy=')), `loadPolicy=${stoppedPolicy}`, `outDir=${warmStart}`, `trainingSteps=${total - stops[0]}`);
    expect(outcome(warmStart).agent).not.toEqual(outcome(whole).agent);
  }, TIMEOUT);

  test('resumes linear training with step-based exploration and split random streams exactly', async () => {
    const whole = join(root, 'linear-eps-steps-whole');
    const parts = join(root, 'linear-eps-steps-parts');
    const flags = [...EVAL, 'algorithm=linear', 'epsSteps=250000', 'epsEnd=0.07',
      'eps=0.30', 'epsMin=0.05', 'splitStreams=1', 'trainActions=none', 'playActions=none'];
    await Promise.all([
      bench(...flags, `outDir=${whole}`, 'trainingSteps=4600'),
      bench(...flags, `outDir=${parts}`, 'trainingSteps=1501'),
    ]);
    const stopped = outcome(parts);
    expect(stopped.episodeRng).toEqual(expect.any(Number));
    expect(stopped.exploration?.requested).toBeCloseTo(
      Array.from({ length: 1501 }, (_, t) => 0.30 * (0.07 / 0.30) ** (t / 250000)).reduce((a, b) => a + b), 9);
    await bench(`resume=${parts}`, 'trainingSteps=4600');
    expect(outcome(parts)).toEqual(outcome(whole));
  }, TIMEOUT);

  test('recovers a snapshot with missing final manifest and torn trailing rows', async () => {
    const whole = join(root, 'kill-whole');
    const killed = join(root, 'killed');
    const flags = ['algorithm=tabular', 'evalEvery=10', 'evalEpisodes=2', 'seed=5'];
    await bench(...flags, 'snapshotEvery=0.001', 'trainingSteps=5001', `outDir=${killed}`);
    rmSync(join(killed, 'manifest.json'));
    expect(existsSync(join(killed, 'manifest.json'))).toBe(false);
    const { counters, csvBytes } = readTrainingState(join(killed, 'training-state.bin'));
    // Rows written between the snapshot and the kill, ending in a torn one.
    appendFileSync(join(killed, 'episodes.csv'), '999,1,1,0.5,1,1,1,died\n999,1');
    expect(readFileSync(join(killed, 'episodes.csv')).length).toBeGreaterThan(csvBytes['episodes.csv']);
    const total = counters.totalSteps + 2_000;
    await Promise.all([
      bench(`resume=${killed}`, 'snapshotEvery=0', `trainingSteps=${total}`),
      bench(...flags, 'snapshotEvery=0', `outDir=${whole}`, `trainingSteps=${total}`),
    ]);
    expect(outcome(killed)).toEqual(outcome(whole));
  }, TIMEOUT);

  test('refuses what it cannot continue exactly, and leaves the run untouched', async () => {
    const dir = join(root, 'refuse');
    await bench('outDir=' + dir, 'trainingSteps=300', 'evalEvery=0', 'snapshotEvery=0');
    const files = ['episodes.csv', 'evals.csv', 'manifest.json', 'policy-latest.json', 'summary.json', 'training-state.bin'];
    const contents = () => files.map(file => readFileSync(join(dir, file), 'base64'));
    const before = contents();
    const refused = (...flags: string[]) => expect(bench(...flags).then(() => '', (e: { stderr: string }) => e.stderr)).resolves;
    await refused(`resume=${dir}`, 'alpha=0.5').toMatch(/alpha=0.5 cannot change on resume/);
    await refused(`resume=${dir}`, 'seed=8').toMatch(/seed=8 cannot change on resume/);
    await refused(`resume=${dir}`, `loadPolicy=${dir}/policy-latest.json`).toMatch(/loadPolicy=.* cannot change on resume/);
    await refused(`resume=${root}/missing`).toMatch(/cannot read training state/);
    expect(contents()).toEqual(before);

    renameSync(join(dir, 'episodes.csv'), join(dir, 'kept.csv'));
    writeFileSync(join(dir, 'episodes.csv'), 'episode\n');
    await refused(`resume=${dir}`, 'trainingSteps=400').toMatch(/fewer than/);
    expect(existsSync(join(dir, 'manifest.json'))).toBe(true);
  }, TIMEOUT);

  test('resumes a warm-started tabular run without the original policy', async () => {
    const whole = join(root, 'tabular-whole');
    const parts = join(root, 'tabular-parts');
    const start = join(root, 'tabular-source.json');
    const agent = new QLearningAgent({ ...TABULAR_HYPER_DEFAULTS, optimisticInit: 32 });
    writeFileSync(start, JSON.stringify(agent.serialize('pacman-classic', 2)));
    const flags = ['algorithm=tabular', 'nStep=3', 'evalEvery=0', 'snapshotEvery=0', `loadPolicy=${start}`];
    await Promise.all([
      bench(...flags, `outDir=${whole}`, 'trainingSteps=1000'),
      bench(...flags, `outDir=${parts}`, 'trainingSteps=453'),
    ]);
    rmSync(start);
    await bench(`resume=${parts}`, 'trainingSteps=1000');
    expect(outcome(parts)).toEqual(outcome(whole));
  }, TIMEOUT);

  test('run reuse resolves the requested options and is read-only', async () => {
    const dir = join(root, 'reuse');
    const flags = ['trainingSteps=20', 'evalEvery=0', 'snapshotEvery=0', 'trainActions=none', 'playActions=none'];
    await bench(...flags, `outDir=${dir}`);
    const manifest = join(dir, 'manifest.json');
    const before = readFileSync(manifest, 'utf8');
    await expect(checkRun(dir, ...flags)).resolves.toBeDefined();
    const mismatches = [
      ['tdClip=100', 'tdClip'], ['winBonus=20', 'reward'], ['playActions=escape', 'effectiveActions'],
      ['escapeFeatures=1', 'featureSchema'], ['eps=0.1', 'initialHyper'], ['evalTieBreak=pellet', 'evaluation'],
    ];
    await Promise.all(mismatches.map(async ([flag, field]) => {
      await expect(checkRun(dir, ...flags, flag)).rejects.toMatchObject({ stderr: expect.stringContaining(`training recipe differs: ${field}`) });
    }));
    expect(readFileSync(manifest, 'utf8')).toBe(before);
  }, TIMEOUT);

  test('a warm start across mazes requires explicit transfer', async () => {
    const start = join(root, 'transfer-source.json');
    const dir = join(root, 'transfer');
    const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS);
    writeFileSync(start, JSON.stringify(agent.serialize('pacman-classic', 2)));
    const flags = ['maze=proc-102', 'trainingSteps=20', 'evalEvery=0', 'snapshotEvery=0', `outDir=${dir}`];
    await expect(bench(...flags, `loadPolicy=${start}`)).rejects.toMatchObject({ stderr: expect.stringContaining('use transferPolicy=') });
    expect(existsSync(dir)).toBe(false);
    await bench(...flags, `transferPolicy=${start}`);
    const policy = JSON.parse(readFileSync(join(dir, 'policy-latest.json'), 'utf8'));
    const state = readTrainingState(join(dir, 'training-state.bin'));
    expect(policy).toMatchObject({ mazeId: 'proc-102', mazeFingerprint: expect.stringMatching(/^maze@1:/) });
    expect(state.config.warmStart).toMatchObject({ transfer: true });
  }, TIMEOUT);
});
