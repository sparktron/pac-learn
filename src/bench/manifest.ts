/**
 * Run manifests: what a benchmark artifact was produced from, written next to
 * it so a later script can tell whether two results are comparable and
 * whether a saved checkpoint is the one that was evaluated
 * (ML_REVIEW_2026-12-17.md, phase 1 step 2).
 *
 * The bench writes `manifest.json` next to each training run. Each
 * planner-eval shard embeds one, and planner-merge combines them. This module
 * is pure; `scripts/lib/provenance.ts` collects the git, runtime and hash
 * fields with Node APIs.
 */

export const MANIFEST_SCHEMA = 'pac-learn/run-manifest@1';

export type GameRange = { count: number; first: number; last: number; seedsSha256: string };

export interface RunManifest {
  schema: typeof MANIFEST_SCHEMA;
  kind: 'train' | 'eval';
  /** Git HEAD; `dirty` with a hash of the uncommitted diff and untracked files. */
  code: { revision: string; dirty: boolean; diffSha256: string | null };
  runtime: { node: string; platform: string; arch: string };
  /** Hash of the environment parameters and maze definition actually used. */
  environment: { mazeId: string; fingerprint: string };
  /** Linear policy feature schema version, or null for a tabular policy. */
  featureSchema: number | null;
  /** Training configuration (train) or planner and tie-break settings (eval). */
  config: Record<string, unknown>;
  /** Training seed for a training run; null for an evaluation. */
  seed: number | null;
  /** Game seeds an evaluation played; null for a training run. */
  games: GameRange | null;
  /** The policy written (train) or loaded (eval). */
  checkpoint: { path: string; sha256: string };
  /** Training runs only: how the run ended. */
  status?: { reason: string; totalSteps: number };
}

const FIELDS: readonly (keyof RunManifest)[] = ['schema', 'kind', 'code', 'runtime', 'environment', 'featureSchema', 'config', 'seed', 'games', 'checkpoint', 'status'];

/** JSON with object keys sorted, so equal settings always hash and compare equal. */
export const canonicalJson = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : v);

const short = (s: string, n = 120): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Structural problems: not a manifest, wrong schema version, or missing fields. */
export const checkManifest = (m: unknown, label: string): string[] => {
  if (!m || typeof m !== 'object') return [`${label}: no manifest`];
  const r = m as Partial<RunManifest>;
  if (r.schema !== MANIFEST_SCHEMA) return [`${label}: manifest schema ${JSON.stringify(r.schema)}, expected ${MANIFEST_SCHEMA}`];
  const problems: string[] = [];
  if (r.kind !== 'train' && r.kind !== 'eval') problems.push(`${label}: manifest kind ${JSON.stringify(r.kind)}`);
  if (typeof r.code?.revision !== 'string' || !r.code.revision) problems.push(`${label}: manifest has no code revision`);
  if (typeof r.environment?.fingerprint !== 'string') problems.push(`${label}: manifest has no environment fingerprint`);
  if (typeof r.checkpoint?.sha256 !== 'string') problems.push(`${label}: manifest has no checkpoint hash`);
  if (r.kind === 'eval' && !r.games) problems.push(`${label}: evaluation manifest has no game range`);
  if (r.kind === 'train' && !r.status) problems.push(`${label}: training manifest has no status`);
  return problems;
};

/**
 * Every field of each manifest must equal the first one's, except `ignore`.
 * Shards of one evaluation ignore `games`; training seeds of one arm ignore
 * `checkpoint` (and `games` is checked separately from the rows).
 */
export const checkManifestsAgree = (
  manifests: readonly RunManifest[], labels: readonly string[], ignore: readonly (keyof RunManifest)[] = [],
): string[] => {
  const problems: string[] = [];
  const [first, ...rest] = manifests;
  rest.forEach((m, i) => {
    for (const field of FIELDS) {
      if (ignore.includes(field)) continue;
      const a = canonicalJson(first[field]), b = canonicalJson(m[field]);
      if (a !== b) problems.push(`${labels[i + 1]}: ${field} ${short(b)} differs from ${labels[0]}'s ${short(a)}`);
    }
  });
  return problems;
};

/**
 * Can a saved training run be reused? It must have finished, with the
 * requested steps and seed, and the policy file on disk must be the one its
 * manifest recorded. A different hash means the run was overwritten or
 * resumed by something else after the manifest was written.
 */
export const checkTrainingManifest = (
  m: unknown,
  expected: { trainingSteps: number; seed: number; algorithm?: string; routePlanner?: string; checkpointSha256: string | null },
): string[] => {
  const structural = checkManifest(m, 'manifest.json');
  if (structural.length) return structural;
  const r = m as RunManifest;
  const problems: string[] = [];
  if (r.kind !== 'train') problems.push(`manifest kind ${r.kind}, expected train`);
  if (r.status?.reason !== 'completed') problems.push(`manifest records reason ${JSON.stringify(r.status?.reason)}, not "completed"`);
  if (r.status?.totalSteps !== expected.trainingSteps) problems.push(`manifest records ${r.status?.totalSteps} steps, expected ${expected.trainingSteps}`);
  if (r.seed !== expected.seed) problems.push(`manifest seed ${r.seed}, expected ${expected.seed}`);
  if (expected.algorithm !== undefined && r.config.algorithm !== expected.algorithm) problems.push(`manifest algorithm ${String(r.config.algorithm)}, expected ${expected.algorithm}`);
  if (expected.routePlanner !== undefined && r.config.routePlanner !== expected.routePlanner) problems.push(`manifest routePlanner ${String(r.config.routePlanner)}, expected ${expected.routePlanner}`);
  if (expected.checkpointSha256 === null) problems.push('no policy file to compare with the manifest');
  else if (r.checkpoint.sha256 !== expected.checkpointSha256) problems.push(`policy file hash ${expected.checkpointSha256.slice(0, 12)} is not the manifest's ${r.checkpoint.sha256.slice(0, 12)} (stale or replaced checkpoint)`);
  return problems;
};
