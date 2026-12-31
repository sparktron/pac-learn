/** Node-side fields for run manifests (see src/bench/manifest.ts). */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EnvParams } from '../../src/env/environment';
import { MAZES } from '../../src/mazes/mazes';
import { canonicalJson, MANIFEST_SCHEMA, type GameRange, type RunManifest } from '../../src/bench/manifest';

export const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
export const sha256File = (path: string): string | null => (existsSync(path) ? sha256(readFileSync(path)) : null);

const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const UNTRACKED_HASH_LIMIT = 8 * 1024 * 1024;

let cached: RunManifest['code'] | undefined;
/**
 * HEAD plus, when the tree is dirty, one hash over the uncommitted diff and the
 * untracked files (contents up to 8 MiB each; larger ones by path and size).
 * Ignored files such as bench-out/ are left out.
 * Call at startup so the manifest describes the code the process loaded,
 * not whatever the checkout holds when the run finishes.
 */
export const codeProvenance = (): RunManifest['code'] => {
  if (cached) return cached;
  try {
    const revision = git('rev-parse', 'HEAD').trim();
    const untracked = git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean).sort();
    const diff = git('diff', 'HEAD', '--binary');
    const dirty = diff.length > 0 || untracked.length > 0;
    let diffSha256: string | null = null;
    if (dirty) {
      const h = createHash('sha256').update(diff);
      for (const path of untracked) {
        // A link (a worktree's shared node_modules, say) counts by its target
        // path: reading through it would fail on a directory.
        const stat = lstatSync(path);
        const size = stat.size;
        h.update(`\0${path}\0${size}\0`);
        if (stat.isSymbolicLink()) h.update(readlinkSync(path));
        else if (stat.isFile() && size <= UNTRACKED_HASH_LIMIT) h.update(readFileSync(path));
      }
      diffSha256 = h.digest('hex');
    }
    cached = { revision, dirty, diffSha256 };
  } catch {
    cached = { revision: 'unknown (not a git checkout)', dirty: true, diffSha256: null };
  }
  return cached;
};

export const runtimeInfo = (): RunManifest['runtime'] => ({ node: process.version, platform: process.platform, arch: process.arch });

/** Bind training to its implementation without including review notes or UI edits. */
export const trainingCodeFingerprint = (): string => {
  const root = new URL('../../', import.meta.url);
  const sources = ['engine', 'env', 'ghosts', 'mazes', 'rl'].flatMap(dir =>
    readdirSync(fileURLToPath(new URL(`src/${dir}/`, root)), { recursive: true, encoding: 'utf8' })
      .filter(path => path.endsWith('.ts') && !path.endsWith('.test.ts'))
      .map(path => `src/${dir}/${path}`));
  const files = [...sources, 'scripts/overnight-bench.ts'].sort();
  return sha256(canonicalJson(files.map(path => [path, sha256(readFileSync(new URL(path, root)))])));
};

/** The environment parameters and maze definition a run used, as one hash. */
export const environmentInfo = (params: EnvParams): RunManifest['environment'] => {
  const maze = MAZES.find(m => m.id === params.mazeId) ?? MAZES[0];
  return { mazeId: maze.id, fingerprint: sha256(canonicalJson({ params, maze })) };
};

export const gameRange = (seeds: readonly number[]): GameRange => {
  const sorted = [...seeds].sort((a, b) => a - b);
  return { count: sorted.length, first: sorted[0], last: sorted[sorted.length - 1], seedsSha256: sha256(sorted.join(',')) };
};

export const buildManifest = (fields: Omit<RunManifest, 'schema' | 'code' | 'runtime'>): RunManifest =>
  ({ schema: MANIFEST_SCHEMA, code: codeProvenance(), runtime: runtimeInfo(), ...fields });
