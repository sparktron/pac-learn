/**
 * Checks that benchmark artifacts describe the run they claim to before a
 * script reuses or compares them (ML_REVIEW_2026-12-17.md, phase 1).
 *
 * Each check returns a list of problems; an empty list means the artifact is
 * usable. Scripts call `assertClean`, which throws with every problem listed,
 * so a malformed panel fails loudly instead of printing a plausible number.
 */

export const OUTCOMES = ['clear', 'capture', 'timeout'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type GameRow = { seed: number; outcome: string };

/** Game seeds feed `SeededRng`, which keeps only the low 32 bits. */
export const MAX_GAME_SEED = 0xffff_ffff;

const isGameSeed = (seed: unknown): seed is number =>
  typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= MAX_GAME_SEED;

const sample = (xs: readonly number[], n = 5): string =>
  xs.slice(0, n).join(', ') + (xs.length > n ? `, … (${xs.length} total)` : '');

export const assertClean = (problems: readonly string[], context: string): void => {
  if (problems.length) throw new Error(`${context}:\n  - ${problems.join('\n  - ')}`);
};

/** Seeds that `SeededRng` would read as a different game, or not at all. */
export const checkGameSeeds = (seeds: readonly unknown[], label: string): string[] => {
  const bad = seeds.filter(s => !isGameSeed(s));
  return bad.length ? [`${label}: ${bad.length} game seeds are not integers in [0, ${MAX_GAME_SEED}] (e.g. ${bad.slice(0, 3).join(', ')})`] : [];
};

/** One evaluated panel: non-empty, valid seeds and outcomes, each game once. */
export const checkGameRows = (rows: unknown, label: string): string[] => {
  if (!Array.isArray(rows)) return [`${label}: rows is not an array`];
  if (rows.length === 0) return [`${label}: no games`];
  const problems = checkGameSeeds(rows.map((r: GameRow) => r?.seed), label);
  const badOutcomes = rows.filter((r: GameRow) => !(OUTCOMES as readonly string[]).includes(r?.outcome));
  if (badOutcomes.length) problems.push(`${label}: ${badOutcomes.length} rows have an outcome outside ${OUTCOMES.join('/')} (e.g. ${JSON.stringify(badOutcomes[0]?.outcome)})`);
  const seen = new Set<number>(), dup: number[] = [];
  for (const r of rows as GameRow[]) { if (seen.has(r.seed)) dup.push(r.seed); seen.add(r.seed); }
  if (dup.length) problems.push(`${label}: duplicate games ${sample(dup)}`);
  return problems;
};

/** Paired comparison needs exactly the same games, not just the same count. */
export const checkSameGames = (reference: readonly GameRow[], rows: readonly GameRow[], label: string): string[] => {
  const ref = new Set(reference.map(r => r.seed)), own = new Set(rows.map(r => r.seed));
  const missing = [...ref].filter(s => !own.has(s)), extra = [...own].filter(s => !ref.has(s));
  const problems: string[] = [];
  if (missing.length) problems.push(`${label}: missing ${missing.length} reference games (${sample(missing)})`);
  if (extra.length) problems.push(`${label}: ${extra.length} games not in the reference (${sample(extra)})`);
  return problems;
};

/** Training seeds within one report: integers, each used once. */
export const checkTrainingSeeds = (seeds: readonly number[]): string[] => {
  const problems: string[] = [];
  if (seeds.length === 0) problems.push('no training seeds');
  const bad = seeds.filter(s => !Number.isSafeInteger(s));
  if (bad.length) problems.push(`training seeds must be integers (got ${bad.join(', ')})`);
  const ok = seeds.filter(s => Number.isSafeInteger(s)); // NaN never matches indexOf
  const dup = ok.filter((s, i) => ok.indexOf(s) !== i);
  if (dup.length) problems.push(`duplicate training seeds ${[...new Set(dup)].join(', ')}`);
  return problems;
};

export type ShardSummary = { policy?: unknown; planner?: unknown; survival?: unknown; stallSteps?: unknown };

/** Settings every shard of one panel must share; merge keeps only one copy. */
const SHARD_SETTINGS = ['policy', 'planner', 'survival', 'stallSteps'] as const;

export const checkShardSettings = (summaries: readonly ShardSummary[], labels: readonly string[]): string[] => {
  if (summaries.length === 0) return ['no shards'];
  const problems: string[] = [];
  for (const key of SHARD_SETTINGS) {
    const first = JSON.stringify(summaries[0][key]);
    summaries.forEach((s, i) => {
      if (JSON.stringify(s[key]) !== first) problems.push(`${labels[i]}: ${key} ${JSON.stringify(s[key])} differs from ${labels[0]}'s ${first}`);
    });
  }
  return problems;
};

export type RunSummary = {
  reason?: unknown;
  totalSteps?: unknown;
  config?: { algorithm?: unknown; seed?: unknown; routePlanner?: unknown; trainingStepLimit?: unknown; [k: string]: unknown };
};
export type ExpectedRun = { trainingSteps: number; seed: number; algorithm?: string; routePlanner?: string | null };

/**
 * A training run is reusable only if it finished normally with the requested
 * budget and settings. An interrupted bench still writes a policy and a
 * summary (reason SIGINT/SIGTERM), so a policy file alone proves nothing.
 */
export const checkCompletedRun = (summary: RunSummary | null | undefined, expected: ExpectedRun): string[] => {
  if (!summary) return ['no summary.json'];
  const problems: string[] = [];
  const c = summary.config ?? {};
  if (summary.reason !== 'completed') problems.push(`run ended with reason ${JSON.stringify(summary.reason)}, not "completed"`);
  if (summary.totalSteps !== expected.trainingSteps) problems.push(`trained ${String(summary.totalSteps)} steps, expected ${expected.trainingSteps}`);
  if (c.trainingStepLimit !== expected.trainingSteps) problems.push(`step limit ${String(c.trainingStepLimit)}, expected ${expected.trainingSteps}`);
  if (c.seed !== expected.seed) problems.push(`training seed ${String(c.seed)}, expected ${expected.seed}`);
  if (expected.algorithm !== undefined && c.algorithm !== expected.algorithm) problems.push(`algorithm ${String(c.algorithm)}, expected ${expected.algorithm}`);
  if (expected.routePlanner !== undefined && c.routePlanner !== expected.routePlanner) problems.push(`routePlanner ${String(c.routePlanner)}, expected ${expected.routePlanner}`);
  return problems;
};
