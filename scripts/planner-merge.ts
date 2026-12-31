/** Merge planner-eval shards: outcome counts, pellets-left and completion-step
 * percentiles, and decision-latency p50/p95/p99 from the shard histograms.
 *   vite-node scripts/planner-merge.ts -- OUT.json SHARD.json ... */
import { readFileSync, writeFileSync } from 'node:fs';
import { assertClean, checkGameRows, checkShardSettings } from '../src/bench/integrity';
import { checkManifest, checkManifestsAgree, type RunManifest } from '../src/bench/manifest';
import { gameRange } from './lib/provenance';

const [output, ...paths] = process.argv.slice(2);
type Row = { seed: number; outcome: string; steps: number; left: number; lastPellet: number; maxGap: number; searches: number; nodes: number };
if (!output || paths.length === 0) throw new Error('Expected OUT.json SHARD.json ...');
const shards = paths.map(p => JSON.parse(readFileSync(p, 'utf8')));
// Every shard must come from the same policy and settings, and no game may
// appear twice; otherwise the merged summary would describe only shard 0.
assertClean([
  ...checkShardSettings(shards.map(s => s.summary), paths),
  ...shards.flatMap((s, i) => checkGameRows(s.rows, paths[i])),
  ...checkGameRows(shards.flatMap(s => s.rows), 'merged shards'),
], `planner-merge: refusing to write ${output}`);
// Shards written before manifests existed carry none; mixing the two is an error.
const withManifest = shards.filter(s => s.manifest !== undefined).length;
let manifest: RunManifest | undefined;
if (withManifest > 0) {
  assertClean([
    ...(withManifest < shards.length ? [`${shards.length - withManifest} of ${shards.length} shards have no manifest`] : []),
    ...shards.flatMap((s, i) => checkManifest(s.manifest, paths[i])),
  ], `planner-merge: refusing to write ${output}`);
  assertClean(checkManifestsAgree(shards.map(s => s.manifest), paths, ['games']), `planner-merge: shards come from different runs; refusing to write ${output}`);
}
const rows: Row[] = shards.flatMap(s => s.rows).sort((a: Row, b: Row) => a.seed - b.seed);
const { bucketUs } = shards[0].latency;
const hist: number[] = shards[0].latency.hist.map((_: number, i: number) => shards.reduce((n, s) => n + s.latency.hist[i], 0));
const decisions = hist.reduce((a, b) => a + b, 0);
const pctUs = (q: number) => {
  let seen = 0;
  for (let i = 0; i < hist.length; i++) { seen += hist[i]; if (seen >= q * decisions) return (i + 1) * bucketUs; }
  return Infinity;
};
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const n = rows.length, count = (o: string) => rows.filter(r => r.outcome === o).length;
const clears = rows.filter(r => r.outcome === 'clear');
if (withManifest > 0) manifest = { ...shards[0].manifest, games: gameRange(rows.map(r => r.seed)) };
const summary = {
  policy: shards[0].summary.policy, planner: shards[0].summary.planner,
  survival: shards[0].summary.survival, stallSteps: shards[0].summary.stallSteps, games: n,
  clears: count('clear'), captures: count('capture'), timeouts: count('timeout'),
  clearRate: count('clear') / n,
  meanLeft: rows.reduce((a, r) => a + r.left, 0) / n, p90Left: pct(rows.map(r => r.left), 0.9), p99Left: pct(rows.map(r => r.left), 0.99),
  meanStepsToClear: clears.reduce((a, r) => a + r.steps, 0) / Math.max(1, clears.length),
  p95StepsToClear: clears.length ? pct(clears.map(r => r.steps), 0.95) : null,
  meanMaxGap: rows.reduce((a, r) => a + r.maxGap, 0) / n, p95MaxGap: pct(rows.map(r => r.maxGap), 0.95),
  searchesPerGame: rows.reduce((a, r) => a + r.searches, 0) / n,
  nodesPerGame: rows.reduce((a, r) => a + r.nodes, 0) / n,
  latencyUs: { p50: pctUs(0.5), p95: pctUs(0.95), p99: pctUs(0.99), p999: pctUs(0.999), max: Math.max(...shards.map(s => s.latency.maxUs)),
    mean: shards.reduce((a, s) => a + s.summary.meanDecisionUs * s.latency.decisions, 0) / decisions },
  ...(shards[0].summary.vote ? { vote: {
    members: shards[0].summary.vote.members,
    agreement: shards[0].summary.vote.agreement.map((_: number, i: number) => shards.reduce((a, s) => a + s.summary.vote.agreement[i], 0)),
    ties: shards.reduce((a, s) => a + s.summary.vote.ties, 0),
  } } : {}),
  failures: rows.filter(r => r.outcome !== 'clear').map(r => `${r.seed}:${r.outcome}:${r.left}`),
};
console.log(JSON.stringify(summary));
writeFileSync(output, JSON.stringify({ summary, ...(manifest ? { manifest } : {}), rows }, null, 1) + '\n');
