/** Paired report for any arms evaluated by scripts/planner-panel.sh on the same games.
 *   vite-node scripts/paired-arms-report.ts -- OUT.md SEEDS LABEL=EVAL_DIR[:TRAIN_DIR] ...
 * SEEDS is a comma list of training seeds; `{s}` in each directory is replaced
 * by the seed. EVAL_DIR holds merged.json; the optional TRAIN_DIR holds the
 * bench's summary.json. Every arm is compared with the first, paired per
 * (training seed, game seed); the 95% interval resamples game seeds (cluster
 * bootstrap), as in planner-arms-report.ts. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeededRng } from '../src/engine/prng';

type Row = { seed: number; outcome: string; steps: number; left: number };
const [outPath, seedList, ...specs] = process.argv.slice(2);
if (!outPath || !seedList || specs.length < 2) throw new Error('Expected OUT.md SEEDS LABEL=EVAL_DIR[:TRAIN_DIR] LABEL=...');
const seeds = seedList.split(',').map(Number);

const arms = specs.map(spec => {
  const [label, dirs] = spec.split('=');
  const [evalDir, trainDir] = dirs.split(':');
  const runs = seeds.map(s => {
    const merged = JSON.parse(readFileSync(join(evalDir.split('{s}').join(String(s)), 'merged.json'), 'utf8'));
    const summaryPath = trainDir && join(trainDir.split('{s}').join(String(s)), 'summary.json');
    const train = summaryPath && existsSync(summaryPath) ? JSON.parse(readFileSync(summaryPath, 'utf8')) : null;
    const rows = merged.rows as Row[];
    rows.sort((a, b) => a.seed - b.seed);
    return { seed: s, rows, train, latency: merged.summary.latencyUs as Record<'p50' | 'p95' | 'p99', number> };
  });
  return { label, runs };
});

const fmt = (x: number, d = 3) => Number.isFinite(x) ? x.toFixed(d) : '—';
const count = (rows: Row[], o: string) => rows.filter(r => r.outcome === o).length;
const lines = [`# Paired arms`, '', `Training seeds ${seeds.join(', ')}; every arm plays the same evaluation games.`, '',
  '| Arm | Clears | Captures | Timeouts | Clear rate | Mean left | Train wins | p50/p95/p99 µs (contended) |', '|---|---:|---:|---:|---:|---:|---:|---|'];
for (const { label, runs } of arms) {
  const rows = runs.flatMap(r => r.rows);
  const train = runs.every(r => r.train) ? `${runs.reduce((a, r) => a + r.train.trainingWins, 0)}/${runs.reduce((a, r) => a + r.train.episodes, 0)}` : '—';
  const lat = (q: 'p50' | 'p95' | 'p99') => Math.max(...runs.map(r => r.latency[q]));
  lines.push(`| ${label} | ${count(rows, 'clear')} | ${count(rows, 'capture')} | ${count(rows, 'timeout')} | ${fmt(count(rows, 'clear') / rows.length, 4)}`
    + ` | ${fmt(rows.reduce((a, r) => a + r.left, 0) / rows.length)} | ${train} | ${lat('p50')}/${lat('p95')}/${lat('p99')} |`);
}
lines.push('', 'Per training seed (clears / captures / timeouts):', '', '| Arm | ' + seeds.join(' | ') + ' |', '|---|' + seeds.map(() => '---:').join('|') + '|');
for (const { label, runs } of arms) {
  lines.push(`| ${label} | ` + runs.map(r => `${count(r.rows, 'clear')}/${count(r.rows, 'capture')}/${count(r.rows, 'timeout')}`).join(' | ') + ' |');
}

lines.push('', `## Paired against ${arms[0].label}`, '', '| Arm | Wins (reference lost) | Losses (reference cleared) | Δ clear rate | 95% CI (game-seed bootstrap) |', '|---|---:|---:|---:|---|');
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const ref = arms[0];
for (const arm of arms.slice(1)) {
  let wins = 0, losses = 0;
  const games = ref.runs[0].rows.map(r => r.seed);
  const diff = games.map((game, g) => {
    let d = 0;
    for (let t = 0; t < seeds.length; t++) {
      const a = ref.runs[t].rows[g], b = arm.runs[t].rows[g];
      if (a.seed !== game || b.seed !== game) throw new Error('Unpaired rows');
      const x = Number(b.outcome === 'clear') - Number(a.outcome === 'clear');
      if (x > 0) wins++; else if (x < 0) losses++;
      d += x;
    }
    return d / seeds.length;
  });
  const mean = diff.reduce((a, b) => a + b, 0) / diff.length;
  const rng = new SeededRng(20261215);
  const boots = Array.from({ length: 4000 }, () => {
    let s = 0;
    for (let i = 0; i < diff.length; i++) s += diff[Math.floor(rng.next() * diff.length)];
    return s / diff.length;
  });
  lines.push(`| ${arm.label} | ${wins} | ${losses} | ${fmt(mean, 4)} | [${fmt(pct(boots, 0.025), 4)}, ${fmt(pct(boots, 0.975), 4)}] |`);
}
const text = lines.join('\n') + '\n';
writeFileSync(outPath, text);
console.log(text);
