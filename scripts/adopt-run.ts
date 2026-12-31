/** Give a training run from before manifests a manifest, if it earns one.
 *   vite-node scripts/adopt-run.ts -- RUN_DIR EVAL_DIR [CLEARS=all] [SHARDS=4]
 * RUN_DIR holds the bench's summary.json and policy-latest.json; EVAL_DIR the
 * merged.json of an archived planner-panel evaluation of that policy.
 *
 * Evidence required, all of it:
 *  1. summary.json records a completed run, with its seed and step limit;
 *  2. the evaluation names this policy file, and the file was written with
 *     the summary (within 2 s) and before the evaluation's first shard;
 *  3. replaying the evaluation with the current code and checkpoint
 *     (scripts/planner-eval.ts, same planner) reproduces every row exactly:
 *     all captures and timeouts plus CLEARS clears (default: every game).
 * Then manifest.json is written, marked `adopted`, with code, runtime and
 * training environment unknown and the evidence recorded. Archived reports
 * can verify the checkpoint hash. Reuse for new runs requires a full recipe.
 *
 * Limit: replay checks behaviour, not identity. Different training seeds of
 * one arm can play every game of a panel identically (A-31 and A-43 of
 * bench-out/planner/arms do, on all 1,000), so (2) is what ties the file to
 * the run. An existing manifest is never overwritten. */
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertClean, checkCompletedRun, checkGameRows } from '../src/bench/integrity';
import { checkReplay, checkWrittenTogether, MANIFEST_SCHEMA, selectReplaySeeds, type RunManifest } from '../src/bench/manifest';
import { gameRange, sha256 } from './lib/provenance';

const [runDir, evalDir, clearsArg = 'all', shardsArg = '4'] = process.argv.slice(2);
if (!runDir || !evalDir) throw new Error('Expected RUN_DIR EVAL_DIR [CLEARS]');
const label = `adopt-run ${runDir}`;
const manifestPath = join(runDir, 'manifest.json');
const policyPath = join(runDir, 'policy-latest.json');
if (existsSync(manifestPath)) { console.log(`${runDir} already has a manifest; nothing to do`); process.exit(0); }
assertClean(existsSync(policyPath) ? [] : ['no policy-latest.json'], label);

const summary = JSON.parse(readFileSync(join(runDir, 'summary.json'), 'utf8'));
const seed = summary.config?.seed, steps = summary.config?.trainingStepLimit;
assertClean(checkCompletedRun(summary, { trainingSteps: steps, seed }), label);

const mergedPath = join(evalDir, 'merged.json');
const mergedText = readFileSync(mergedPath, 'utf8');
const merged = JSON.parse(mergedText);
const rows = merged.rows as { seed: number; outcome: string }[];
const planner = merged.summary?.planner as string;
assertClean([
  ...checkGameRows(rows, mergedPath),
  ...(resolve(String(merged.summary?.policy)) === resolve(policyPath) ? [] : [`${mergedPath} evaluated ${merged.summary?.policy}, not ${policyPath}`]),
  ...(typeof planner === 'string' ? [] : [`${mergedPath} names no planner`]),
], label);

const mtime = (p: string) => statSync(p).mtimeMs;
const evalFiles = readdirSync(evalDir).filter(f => /^(shard-\d+|merged)\.json$/.test(f)).map(f => join(evalDir, f));
const written = { policy: mtime(policyPath), summary: mtime(join(runDir, 'summary.json')), evaluationStarted: Math.min(...evalFiles.map(mtime)) };
assertClean(checkWrittenTogether(written), label);

const seeds = selectReplaySeeds(rows, clearsArg === 'all' ? Infinity : Number(clearsArg));
const shards = Math.max(1, Math.min(Number(shardsArg), seeds.length));
const scratch = mkdtempSync(join(tmpdir(), 'adopt-run-'));
let replayed: typeof rows;
try {
  const parts = Array.from({ length: shards }, (_, k) => seeds.filter((_, i) => i % shards === k));
  replayed = (await Promise.all(parts.map(async (part, k) => {
    const out = join(scratch, `replay-${k}.json`);
    await promisify(execFile)(process.execPath, ['./node_modules/vite-node/dist/cli.mjs', 'scripts/planner-eval.ts', '--', out, policyPath, planner, '0', '0', ...part.map(String)], { maxBuffer: 1 << 26 });
    return JSON.parse(readFileSync(out, 'utf8')).rows as typeof rows;
  }))).flat();
} finally { rmSync(scratch, { recursive: true, force: true }); }
assertClean(checkReplay(rows, replayed), `${label}: the current checkpoint and code do not reproduce ${mergedPath}`);

const policy = JSON.parse(readFileSync(policyPath, 'utf8'));
const unknown = 'unknown (adopted; run predates manifests)';
const manifest: RunManifest = {
  schema: MANIFEST_SCHEMA, kind: 'train',
  code: { revision: unknown, dirty: true, diffSha256: null },
  runtime: { node: unknown, platform: unknown, arch: unknown },
  environment: { mazeId: String(policy.mazeId ?? summary.config?.maze ?? 'unknown'), fingerprint: unknown },
  featureSchema: policy.algorithm === 'linear-qlearning' ? policy.version : null,
  config: summary.config, seed, games: null,
  checkpoint: { path: policyPath, sha256: sha256(readFileSync(policyPath, 'utf8')) },
  status: { reason: summary.reason, totalSteps: summary.totalSteps },
  adopted: {
    at: new Date().toISOString(),
    evaluation: { path: mergedPath, sha256: sha256(mergedText), planner, games: rows.length },
    replayed: { games: seeds.length, nonClears: rows.filter(r => r.outcome !== 'clear').length, seedsSha256: gameRange(seeds).seedsSha256 },
    written: { policy: new Date(written.policy).toISOString(), summary: new Date(written.summary).toISOString(), evaluationStarted: new Date(written.evaluationStarted).toISOString() },
    limits: 'Replay shows the current code reproduces this evaluation; it cannot tell apart checkpoints that play these games identically. The file times tie the policy to this run. Code, runtime and training environment are unknown.',
  },
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`${runDir}: adopted; ${seeds.length} games of ${mergedPath} (${planner}) replayed exactly`);
