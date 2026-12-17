/** Phase 4 report for scripts/planner-arms.sh output.
 *   vite-node scripts/planner-arms-report.ts -- ARMS_DIR [OUT.md] [EVAL_SUBDIR=eval]
 * Training seeds share the same evaluation games, so arm differences are
 * paired per (training seed, game seed) and the confidence interval resamples
 * game seeds (cluster bootstrap), not the 5,000 pairs. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeededRng } from '../src/engine/prng';

const [dir, outPath = join(dir, 'report.md'), evalSubdir = 'eval'] = process.argv.slice(2);
const ARMS = { A: 'escape (baseline)', B: 'verified (survival search)', C: 'endgame (stall routing)', D: 'verified-endgame', E: 'C weights, verified-endgame at play' } as const;
type Arm = keyof typeof ARMS;
type Row = { seed: number; outcome: string; steps: number; left: number; maxGap: number };
const seeds = [31, 43, 59, 71, 89];

const load = (arm: Arm, s: number) => {
  const evalPath = join(dir, evalSubdir, `${arm}-${s}`, 'merged.json');
  const trainPath = join(dir, `${arm}-${s}`, 'summary.json');
  if (!existsSync(evalPath) || !existsSync(trainPath)) return null;
  const evaluation = JSON.parse(readFileSync(evalPath, 'utf8'));
  return { evaluation: evaluation.summary, rows: evaluation.rows as Row[], train: JSON.parse(readFileSync(trainPath, 'utf8')) };
};
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const fmt = (x: number, d = 3) => Number.isFinite(x) ? x.toFixed(d) : '—';

const lines = ['# Planner arms', '', `Source: \`${dir}/${evalSubdir}\`. Five training seeds × 1,000 shared evaluation games per arm.`, ''];
lines.push('| Arm | Clears | Captures | Timeouts | Clear rate | Mean left | p99 left | Steps to clear | p95 max gap | Train wins | Train s | Eval p50/p95/p99 µs |');
lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
const byArm: Partial<Record<Arm, NonNullable<ReturnType<typeof load>>[]>> = {};
for (const arm of Object.keys(ARMS) as Arm[]) {
  const runs = seeds.map(s => load(arm, s)).filter((r): r is NonNullable<typeof r> => r !== null);
  if (!runs.length) continue;
  byArm[arm] = runs;
  const rows = runs.flatMap(r => r.rows);
  const clears = rows.filter(r => r.outcome === 'clear');
  const lat = runs.map(r => r.evaluation.latencyUs);
  lines.push(`| ${arm} ${ARMS[arm]} | ${clears.length} | ${rows.filter(r => r.outcome === 'capture').length} | ${rows.filter(r => r.outcome === 'timeout').length}`
    + ` | ${fmt(clears.length / rows.length, 4)} | ${fmt(rows.reduce((a, r) => a + r.left, 0) / rows.length)} | ${pct(rows.map(r => r.left), 0.99)}`
    + ` | ${fmt(clears.reduce((a, r) => a + r.steps, 0) / clears.length, 1)} | ${pct(rows.map(r => r.maxGap), 0.95)}`
    + ` | ${runs.reduce((a, r) => a + r.train.trainingWins, 0)}/${runs.reduce((a, r) => a + r.train.episodes, 0)}`
    + ` | ${fmt(runs.reduce((a, r) => a + r.train.elapsedSec, 0) / runs.length, 0)}`
    + ` | ${Math.max(...lat.map(l => l.p50))}/${Math.max(...lat.map(l => l.p95))}/${Math.max(...lat.map(l => l.p99))} |`);
}
lines.push('', 'Latency columns are the worst training seed, measured during parallel evaluation (CPU contention inflates them).', '');
lines.push('Per training seed (clears / captures / timeouts):', '', '| Arm | ' + seeds.join(' | ') + ' |', '|---|' + seeds.map(() => '---:').join('|') + '|');
for (const [arm, runs] of Object.entries(byArm)) {
  lines.push(`| ${arm} | ` + runs!.map(r => `${r.evaluation.clears}/${r.evaluation.captures}/${r.evaluation.timeouts}`).join(' | ') + ' |');
}

lines.push('', '## Paired comparisons', '', '| Arm vs reference | Wins (reference lost) | Losses (reference cleared) | Δ clear rate | 95% CI (game-seed bootstrap) |', '|---|---:|---:|---:|---|');
for (const [arm, ref] of [['B', 'A'], ['C', 'A'], ['D', 'A'], ['E', 'A'], ['D', 'C'], ['E', 'C']] as [Arm, Arm][]) {
  const base = byArm[ref], runs = byArm[arm];
  {
    if (!base || !runs || runs.length !== base.length) continue;
    const games = base[0].rows.map(r => r.seed);
    let wins = 0, losses = 0;
    // Per game seed: mean clear difference across training seeds.
    const diff = games.map((_, g) => {
      let d = 0;
      for (let t = 0; t < runs.length; t++) {
        const a = base[t].rows[g], b = runs[t].rows[g];
        if (a.seed !== b.seed) throw new Error('Unpaired rows');
        const x = Number(b.outcome === 'clear') - Number(a.outcome === 'clear');
        if (x > 0) wins++; else if (x < 0) losses++;
        d += x;
      }
      return d / runs.length;
    });
    const mean = diff.reduce((a, b) => a + b, 0) / diff.length;
    const rng = new SeededRng(20261215);
    const boots = Array.from({ length: 4000 }, () => {
      let s = 0;
      for (let i = 0; i < diff.length; i++) s += diff[Math.floor(rng.next() * diff.length)];
      return s / diff.length;
    });
    lines.push(`| ${arm} vs ${ref} | ${wins} | ${losses} | ${fmt(mean, 4)} | [${fmt(pct(boots, 0.025), 4)}, ${fmt(pct(boots, 0.975), 4)}] |`);
  }
}
const text = lines.join('\n') + '\n';
writeFileSync(outPath, text);
console.log(text);
