// @vitest-environment node
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readTrainingState } from '../scripts/lib/trainingState';
import { LinearQLearningAgent } from './rl/linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from './rl/hyperDefaults';

// A run stopped and continued with resume= must end exactly where an
// uninterrupted run does: same weights, target, random streams, game in
// progress, episodes and evaluations. These run the real bench.
const run = promisify(execFile);
const command = (flags: string[]): string[] => ['node_modules/vite-node/dist/cli.mjs', 'scripts/overnight-bench.ts', '--', ...flags];
const bench = (...flags: string[]) => run(process.execPath, command(flags));
const TIMEOUT = 180_000;

let root: string;
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'pac-resume-')); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

const lines = (dir: string, file: string): string[][] =>
  readFileSync(join(dir, file), 'utf8').trim().split('\n').map(line => line.split(','));

/** Everything a run leaves behind, apart from times and speeds. Stopping also
 *  evaluates, so rows at the stops (`extraEvals`) are left out. */
const outcome = (dir: string, extraEvals: number[] = []) => {
  const { agent, env, decision, rng, episodeRng, exploration, counters, stats, csvBytes: _bytes } = readTrainingState(join(dir, 'training-state.bin'));
  const { elapsedMs: _elapsed, episodeElapsedMs: _episode, ...counts } = counters;
  const { timestamp: _time, ...policy } = JSON.parse(readFileSync(join(dir, 'policy-latest.json'), 'utf8'));
  const [header, ...evals] = lines(dir, 'evals.csv');
  const steps = header.indexOf('trainingSteps');
  return {
    agent, env, decision, rng, episodeRng, exploration, counts, stats, policy,
    episodes: lines(dir, 'episodes.csv').map(row => row.filter((_, i) => i !== 5)), // stepsPerSec
    evals: evals.filter(row => !extraEvals.includes(Number(row[steps]))),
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
    { name: 'depth input, step-based exploration and split streams', stops: [1_501, 3_207], total: 4_600,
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
    expect(outcome(parts, stops)).toEqual(outcome(whole));

    const manifest = JSON.parse(readFileSync(join(parts, 'manifest.json'), 'utf8'));
    expect(manifest.resumed.map((r: { totalSteps: number }) => r.totalSteps)).toEqual(stops);
    expect(manifest.status).toEqual({ reason: 'completed', totalSteps: total });

    // Loading the stopped policy for the same remaining steps is a different run.
    await bench(...all.filter(f => !f.startsWith('loadPolicy=')), `loadPolicy=${stoppedPolicy}`, `outDir=${warmStart}`, `trainingSteps=${total - stops[0]}`);
    expect(outcome(warmStart).agent).not.toEqual(outcome(whole).agent);
  }, TIMEOUT);

  test('continues from the last snapshot after a kill, dropping the rows it repeats', async () => {
    const whole = join(root, 'kill-whole');
    const killed = join(root, 'killed');
    const flags = ['algorithm=tabular', 'evalEvery=10', 'evalEpisodes=2', 'seed=5'];
    const child = spawn(process.execPath, command([...flags, 'snapshotEvery=0.001', `outDir=${killed}`]), { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve) => {
      child.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('[snapshot')) child.kill('SIGKILL'); });
      child.on('exit', () => resolve());
    });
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
});
