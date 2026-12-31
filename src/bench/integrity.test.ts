/// <reference types="node" /> // the jobs.sh test spawns bash; src/ tsconfig lists only vitest types
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import {
  assertClean, checkCompletedRun, checkGameRows, checkGameSeeds, checkSameGames,
  checkShardSettings, checkTrainingSeeds, MAX_GAME_SEED,
} from './integrity';

const rows = (seeds: number[], outcome = 'clear') => seeds.map(seed => ({ seed, outcome }));
const range = (base: number, n: number) => Array.from({ length: n }, (_, i) => base + i);

describe('checkGameRows', () => {
  test('accepts a complete panel', () => {
    expect(checkGameRows(rows(range(153_000_000, 10)), 'p')).toEqual([]);
  });

  test('rejects empty, duplicate, out-of-range and unknown-outcome panels', () => {
    expect(checkGameRows([], 'p')).toEqual(['p: no games']);
    expect(checkGameRows({ rows: [] }, 'p')).toEqual(['p: rows is not an array']);
    expect(checkGameRows(rows([1, 2, 2]), 'p').join()).toMatch(/duplicate games 2/);
    expect(checkGameRows(rows([MAX_GAME_SEED + 1]), 'p').join()).toMatch(/not integers/);
    expect(checkGameRows([{ seed: 1, outcome: 'won' }], 'p').join()).toMatch(/outcome outside/);
  });
});

describe('checkGameSeeds', () => {
  test('rejects seeds that SeededRng would truncate to another game', () => {
    expect(checkGameSeeds([0, MAX_GAME_SEED], 's')).toEqual([]);
    for (const bad of [-1, 2 ** 32, 1.5, Number.NaN, '7']) expect(checkGameSeeds([bad], 's')).toHaveLength(1);
  });
});

describe('checkSameGames', () => {
  // Review reproduction: a one-game reference and a two-game candidate printed
  // 100% vs 50% with a paired difference of exactly zero.
  test('rejects a candidate with an extra game', () => {
    expect(checkSameGames(rows([1]), rows([1, 2]), 'extra')).toEqual(['extra: 1 games not in the reference (2)']);
  });

  test('rejects equal-length panels that are shifted', () => {
    const problems = checkSameGames(rows(range(100, 5)), rows(range(101, 5)), 'shifted');
    expect(problems).toEqual(['shifted: missing 1 reference games (100)', 'shifted: 1 games not in the reference (105)']);
  });

  test('accepts the same games in any order', () => {
    expect(checkSameGames(rows([1, 2, 3]), rows([3, 1, 2]), 'x')).toEqual([]);
  });
});

describe('checkTrainingSeeds', () => {
  test('rejects duplicate, missing and non-integer training seeds', () => {
    expect(checkTrainingSeeds([31, 43, 59])).toEqual([]);
    expect(checkTrainingSeeds([31, 43, 31])).toEqual(['duplicate training seeds 31']);
    expect(checkTrainingSeeds([])).toEqual(['no training seeds']);
    expect(checkTrainingSeeds([Number.NaN])).toHaveLength(1);
  });
});

describe('checkShardSettings', () => {
  const shard = { policy: 'p.json', planner: 'verified-endgame', survival: { mode: 'm', depth: 8 }, stallSteps: 40 };

  test('accepts shards with identical settings', () => {
    expect(checkShardSettings([shard, { ...shard }], ['a', 'b'])).toEqual([]);
  });

  test('rejects mixed planner overrides, which merge used to drop', () => {
    const problems = checkShardSettings([shard, { ...shard, survival: { mode: 'm', depth: 16 } }, { ...shard, stallSteps: 60 }], ['a', 'b', 'c']);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^b: survival/);
    expect(problems[1]).toMatch(/^c: stallSteps 60/);
  });

  test('rejects shards of different policies or planners', () => {
    expect(checkShardSettings([shard, { ...shard, policy: 'q.json', planner: 'escape' }], ['a', 'b'])).toHaveLength(2);
  });
});

describe('checkCompletedRun', () => {
  const expected = { trainingSteps: 250_000, seed: 31, algorithm: 'linear', routePlanner: 'endgame' };
  const done = { reason: 'completed', totalSteps: 250_000, config: { algorithm: 'linear', seed: 31, routePlanner: 'endgame', trainingStepLimit: 250_000 } };

  test('accepts a run that completed with the requested settings', () => {
    expect(checkCompletedRun(done, expected)).toEqual([]);
  });

  test('rejects a partial run interrupted after writing its policy', () => {
    const problems = checkCompletedRun({ ...done, reason: 'SIGINT', totalSteps: 120_000 }, expected);
    expect(problems).toEqual(['run ended with reason "SIGINT", not "completed"', 'trained 120000 steps, expected 250000']);
  });

  test('rejects a stale run trained with other settings', () => {
    const stale = { ...done, totalSteps: 50_000, config: { ...done.config, trainingStepLimit: 50_000, seed: 43, routePlanner: 'escape' } };
    expect(checkCompletedRun(stale, expected)).toHaveLength(4);
  });

  test('rejects a run with no summary', () => {
    expect(checkCompletedRun(null, expected)).toEqual(['no summary.json']);
  });
});

describe('assertClean', () => {
  test('throws with every problem listed', () => {
    expect(() => assertClean([], 'ctx')).not.toThrow();
    expect(() => assertClean(['a', 'b'], 'ctx')).toThrow('ctx:\n  - a\n  - b');
  });
});

describe('scripts/lib/jobs.sh', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-jobs-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const lib = resolve('scripts/lib/jobs.sh') // vitest runs from the repo root;
  const run = (body: string) => spawnSync('bash', ['-c', `source "${lib}"\n${body}`], { cwd: dir, encoding: 'utf8' });

  // Review reproduction: a child that exits 7 before the wait loop starts was
  // missed by `jobs -p`, and the helper reported success.
  test('reports a job that failed before the wait started', () => {
    const r = run(`bg_launch fast fast.log sh -c 'echo boom; exit 7'\nsleep 0.2\nbg_launch slow slow.log sleep 0.1\nbg_wait stage; echo "rc=$?"`);
    expect(r.stdout.trim()).toBe('rc=1');
    expect(r.stderr).toContain('[stage] fast failed (exit 7); log: fast.log');
    expect(r.stderr).toContain('boom');
    expect(r.stderr).not.toContain('slow failed');
  });

  test('returns 0 when every job succeeds, and resets for the next stage', () => {
    const r = run(`bg_launch a a.log true\nbg_launch b b.log true\nbg_wait one; echo "rc=$?"\nbg_wait two; echo "rc=$?"`);
    expect(r.stdout.trim().split('\n')).toEqual(['rc=0', 'rc=0']);
    expect(r.stderr).toBe('');
  });
});

describe('overnight bench inputs', () => {
  test.each([
    ['ghostAIType=hybrid', 'Unknown bench option'],
    ['preset=misspelled', 'Unknown preset'],
    ['evalPanels=4294967295', 'Invalid panel range'],
    ['tdClip=-1', 'tdClip must be nonnegative'],
  ])('rejects %s before touching existing results', (flag, message) => {
    const dir = mkdtempSync(join(tmpdir(), 'pac-bench-input-'));
    try {
      const manifest = join(dir, 'manifest.json');
      writeFileSync(manifest, 'previous result');
      const run = spawnSync(process.execPath, [
        resolve('node_modules/vite-node/dist/cli.mjs'), 'scripts/overnight-bench.ts', '--',
        'trainingSteps=1', 'evalEvery=0', 'evalEpisodes=2', 'outDir=' + dir, flag,
      ], { encoding: 'utf8' });
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain(message);
      expect(readFileSync(manifest, 'utf8')).toBe('previous result');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
});
