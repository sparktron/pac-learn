/** Merge planner-eval shards: outcome counts, pellets-left and completion-step
 * percentiles, and decision-latency p50/p95/p99 from the shard histograms.
 *   vite-node scripts/planner-merge.ts -- OUT.json SHARD.json ... */
import { readFileSync, writeFileSync } from 'node:fs';

const [output, ...paths] = process.argv.slice(2);
type Row = { seed: number; outcome: string; steps: number; left: number; lastPellet: number; maxGap: number; searches: number; nodes: number };
const shards = paths.map(p => JSON.parse(readFileSync(p, 'utf8')));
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
const summary = {
  policy: shards[0].summary.policy, planner: shards[0].summary.planner, games: n,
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
  failures: rows.filter(r => r.outcome !== 'clear').map(r => `${r.seed}:${r.outcome}:${r.left}`),
};
console.log(JSON.stringify(summary));
writeFileSync(output, JSON.stringify({ summary, rows }, null, 1) + '\n');
