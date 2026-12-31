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
  /** Resolved training inputs. Legacy and adopted manifests lack this evidence. */
  recipe?: Record<string, unknown>;
  /** Training seed for a training run; null for an evaluation. */
  seed: number | null;
  /** Game seeds an evaluation played; null for a training run. */
  games: GameRange | null;
  /** The policy written (train) or loaded (eval). */
  checkpoint: { path: string; sha256: string };
  /** Training runs only: how the run ended. */
  status?: { reason: string; totalSteps: number };
  /** Set when the run was continued with resume=: each continuation's first
   *  step, and the code that trained up to it. `code` is the last process's. */
  resumed?: Array<{ at: string; totalSteps: number; previousCode: RunManifest['code'] }>;
  /**
   * Set only on a manifest written afterwards for a run from before
   * manifests (scripts/adopt-run.ts). Code, runtime and training environment
   * are then unknown. The evidence is recorded here; see `limits`.
   */
  adopted?: Adoption;
}

export interface Adoption {
  at: string;
  /** The archived evaluation replayed, and the SHA-256 of its merged.json. */
  evaluation: { path: string; sha256: string; planner: string; games: number };
  /** Games replayed with the current code and checkpoint; all matched. */
  replayed: { games: number; nonClears: number; seedsSha256: string };
  /** File times: the policy was written with the summary, before the evaluation began. */
  written: { policy: string; summary: string; evaluationStarted: string };
  /** What this evidence cannot show. */
  limits: string;
}

/**
 * A run's policy and summary are written together when training finishes.
 * A policy written apart from its summary, or after its evaluation started,
 * was replaced. File times can be preserved by a copy, so this catches
 * accidents, not deliberate tampering.
 */
export const checkWrittenTogether = (ms: { policy: number; summary: number; evaluationStarted: number }, toleranceMs = 2000): string[] => {
  const problems: string[] = [];
  if (Math.abs(ms.policy - ms.summary) > toleranceMs) problems.push(`policy written ${((ms.policy - ms.summary) / 1000).toFixed(1)} s from its summary; expected together`);
  if (ms.policy >= ms.evaluationStarted) problems.push(`policy written ${((ms.policy - ms.evaluationStarted) / 1000).toFixed(1)} s after its evaluation started`);
  return problems;
};

/** Recorded per game by planner-eval; all deterministic given code, policy and seed. */
export const REPLAY_FIELDS = ['outcome', 'steps', 'left', 'lastPellet', 'maxGap', 'searches', 'nodes'] as const;
type ReplayRow = { seed: number } & Partial<Record<(typeof REPLAY_FIELDS)[number], unknown>>;

/**
 * Games to replay when adopting a run: every capture and timeout (where a
 * different checkpoint is most likely to diverge) plus `clears` clears spread
 * evenly across the panel. Sorted by seed.
 */
export const selectReplaySeeds = (rows: readonly ReplayRow[], clears = Infinity): number[] => {
  const won = rows.filter(r => r.outcome === 'clear');
  const lost = rows.filter(r => r.outcome !== 'clear').map(r => r.seed);
  const n = Math.min(clears, won.length);
  const picked = Array.from({ length: n }, (_, i) => won[Math.floor((i * won.length) / n)].seed);
  return [...new Set([...lost, ...picked])].sort((a, b) => a - b);
};

/** Every replayed game must reproduce the archived row field for field. */
export const checkReplay = (archived: readonly ReplayRow[], replayed: readonly ReplayRow[]): string[] => {
  const bySeed = new Map(archived.map(r => [r.seed, r]));
  const problems: string[] = [];
  for (const r of replayed) {
    const a = bySeed.get(r.seed);
    if (!a) { problems.push(`game ${r.seed}: not in the archived evaluation`); continue; }
    const diffs = REPLAY_FIELDS.filter(f => a[f] !== undefined && a[f] !== r[f]).map(f => `${f} ${String(a[f])} → ${String(r[f])}`);
    if (diffs.length) problems.push(`game ${r.seed}: ${diffs.join(', ')}`);
  }
  if (!replayed.length) problems.push('no games replayed');
  return problems;
};

const FIELDS: readonly (keyof RunManifest)[] = ['schema', 'kind', 'code', 'runtime', 'environment', 'featureSchema', 'config', 'recipe', 'seed', 'games', 'checkpoint', 'status'];

/** JSON with object keys sorted, so equal settings always hash and compare equal. */
export const canonicalJson = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : v);

export const configDifferences = (saved: Record<string, unknown>, expected: Record<string, unknown>): string[] =>
  [...new Set([...Object.keys(saved), ...Object.keys(expected)])]
    .filter(key => canonicalJson(saved[key]) !== canonicalJson(expected[key])).sort();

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
  expected: {
    trainingSteps: number;
    seed: number;
    recipe: Record<string, unknown>;
    environment: RunManifest['environment'];
    featureSchema: number | null;
    checkpointSha256: string | null;
  },
): string[] => {
  const structural = checkManifest(m, 'manifest.json');
  if (structural.length) return structural;
  const r = m as RunManifest;
  const problems: string[] = [];
  if (r.kind !== 'train') problems.push(`manifest kind ${r.kind}, expected train`);
  if (r.status?.reason !== 'completed') problems.push(`manifest records reason ${JSON.stringify(r.status?.reason)}, not "completed"`);
  if (r.status?.totalSteps !== expected.trainingSteps) problems.push(`manifest records ${r.status?.totalSteps} steps, expected ${expected.trainingSteps}`);
  if (r.seed !== expected.seed) problems.push(`manifest seed ${r.seed}, expected ${expected.seed}`);
  if (canonicalJson(r.environment) !== canonicalJson(expected.environment)) problems.push('manifest environment differs');
  if (r.featureSchema !== expected.featureSchema) problems.push('manifest feature schema differs');
  if (!r.recipe || typeof r.recipe !== 'object' || Array.isArray(r.recipe)) {
    problems.push('manifest has no full training recipe');
  } else {
    for (const field of configDifferences(r.recipe, expected.recipe)) problems.push(`training recipe differs: ${field}`);
  }
  if (expected.checkpointSha256 === null) problems.push('no policy file to compare with the manifest');
  else if (r.checkpoint.sha256 !== expected.checkpointSha256) problems.push(`policy file hash ${expected.checkpointSha256.slice(0, 12)} is not the manifest's ${r.checkpoint.sha256.slice(0, 12)} (stale or replaced checkpoint)`);
  return problems;
};
