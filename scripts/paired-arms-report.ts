/** Paired report for any arms evaluated by scripts/planner-panel.sh on the same games.
 *   vite-node scripts/paired-arms-report.ts -- OUT.md SEEDS LABEL=EVAL_DIR[:TRAIN_DIR] ...
 * SEEDS is a comma list of training seeds; `{s}` in each directory is replaced
 * by the seed. EVAL_DIR holds merged.json; the optional TRAIN_DIR holds the
 * bench's summary.json. Every arm is compared with the first, paired per
 * (training seed, game seed); the 95% interval resamples game seeds (cluster
 * bootstrap), as in planner-arms-report.ts.
 *
 * Before computing anything it refuses a malformed comparison: duplicate
 * training seeds, an empty or invalid panel, games that differ from the
 * reference arm's, or one checkpoint used for two training seeds of an arm
 * (by content hash when manifested, by path otherwise).
 * Games are paired by seed, never by position.
 *
 * Runs whose merged.json carries a manifest (src/bench/manifest.ts) are also
 * checked. Within an arm, every training seed must share code, runtime,
 * environment, feature schema, settings and games. Across arms, the
 * environment must match, except for the policy inputs it computes (the
 * fingerprint covers them): arms with different feature schemas are accepted
 * only if every fingerprint is today's default environment plus exactly the
 * inputs its schema names, and the report says so. When TRAIN_DIR holds manifest.json, the evaluated
 * checkpoint must be the one training wrote. Older runs have no manifest and
 * are listed as unknown in the provenance table; an archived evaluation is
 * accepted next to an adopted training run (scripts/adopt-run.ts) only if it
 * is the exact file the adoption replayed. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeededRng } from '../src/engine/prng';
import { assertClean, checkGameRows, checkSameGames, checkTrainingSeeds } from '../src/bench/integrity';
import { checkManifest, checkManifestsAgree, type RunManifest } from '../src/bench/manifest';
import { PacmanEnvironment } from '../src/env/environment';
import { SCHEMA_FEATURES } from '../src/rl/policySchema';
import { environmentInfo, sha256 } from './lib/provenance';

type Row = { seed: number; outcome: string; steps: number; left: number };
const [outPath, seedList, ...specs] = process.argv.slice(2);
if (!outPath || !seedList || specs.length < 2) throw new Error('Expected OUT.md SEEDS LABEL=EVAL_DIR[:TRAIN_DIR] LABEL=...');
const seeds = seedList.split(',').map(Number);
assertClean(checkTrainingSeeds(seeds), 'paired-arms-report');

const arms = specs.map(spec => {
  const [label, dirs] = spec.split('=');
  const [evalDir, trainDir] = dirs.split(':');
  const runs = seeds.map(s => {
    const mergedText = readFileSync(join(evalDir.split('{s}').join(String(s)), 'merged.json'), 'utf8');
    const merged = JSON.parse(mergedText);
    const summaryPath = trainDir && join(trainDir.split('{s}').join(String(s)), 'summary.json');
    const train = summaryPath && existsSync(summaryPath) ? JSON.parse(readFileSync(summaryPath, 'utf8')) : null;
    const trainManifestPath = trainDir && join(trainDir.split('{s}').join(String(s)), 'manifest.json');
    const trainManifest: RunManifest | null = trainManifestPath && existsSync(trainManifestPath) ? JSON.parse(readFileSync(trainManifestPath, 'utf8')) : null;
    const rows = merged.rows as Row[];
    rows.sort((a, b) => a.seed - b.seed);
    return { seed: s, rows, mergedSha256: sha256(mergedText), train, trainManifest, manifest: (merged.manifest ?? null) as RunManifest | null, policy: merged.summary.policy as unknown, latency: merged.summary.latencyUs as Record<'p50' | 'p95' | 'p99', number> };
  });
  return { label, runs };
});

const problems: string[] = [];
for (const { label, runs } of arms) {
  for (const r of runs) problems.push(...checkGameRows(r.rows, `${label} seed ${r.seed}`));
  // A manifest names the checkpoint by content, so a copy under another path
  // is still caught; archived runs fall back to the policy path.
  const keys = runs.map(r => r.manifest?.checkpoint?.sha256 ? `sha256 ${r.manifest.checkpoint.sha256}` : r.policy === undefined ? undefined : JSON.stringify(r.policy));
  runs.forEach((r, i) => { if (keys[i] !== undefined && keys.indexOf(keys[i]) !== i) problems.push(`${label} seed ${r.seed}: same checkpoint as seed ${runs[keys.indexOf(keys[i])].seed} (${keys[i]})`); });
}
assertClean(problems, 'paired-arms-report: malformed panel');
const reference = arms[0].runs[0].rows;
for (const { label, runs } of arms) for (const r of runs) problems.push(...checkSameGames(reference, r.rows, `${label} seed ${r.seed}`));
assertClean(problems, `paired-arms-report: arms must play exactly ${arms[0].label} seed ${seeds[0]}'s ${reference.length} games`);

for (const { label, runs } of arms) {
  const known = runs.filter(r => r.manifest);
  if (known.length && known.length < runs.length) problems.push(`${label}: seeds ${runs.filter(r => !r.manifest).map(r => r.seed).join(', ')} have no manifest, the others do`);
  for (const r of known) problems.push(...checkManifest(r.manifest, `${label} seed ${r.seed}`));
  for (const r of runs) {
    // An adopted run (scripts/adopt-run.ts) vouches for one archived evaluation by hash.
    const adoptedFor = r.trainManifest?.adopted?.evaluation.sha256;
    if (r.trainManifest && !r.manifest && adoptedFor !== r.mergedSha256) {
      problems.push(`${label} seed ${r.seed}: training has a manifest but the evaluation does not`
        + (adoptedFor ? ' and is not the archived evaluation its adoption replayed' : '') + '; re-run the evaluation');
    }
    if (r.trainManifest && r.manifest && r.trainManifest.checkpoint?.sha256 !== r.manifest.checkpoint?.sha256) {
      problems.push(`${label} seed ${r.seed}: evaluated checkpoint ${String(r.manifest.checkpoint?.sha256).slice(0, 12)} is not the one training wrote (${String(r.trainManifest.checkpoint?.sha256).slice(0, 12)})`);
    }
  }
}
assertClean(problems, 'paired-arms-report: missing or malformed manifests');
for (const { label, runs } of arms) {
  const known = runs.filter(r => r.manifest);
  problems.push(...checkManifestsAgree(known.map(r => r.manifest!), known.map(r => `${label} seed ${r.seed}`), ['checkpoint']));
}
const allKnown = arms.flatMap(a => a.runs.filter(r => r.manifest).map(r => ({ m: r.manifest!, label: `${a.label} seed ${r.seed}` })));
// Arms may differ in the inputs the environment computes for the policy, and in nothing else about it.
const defaults = new PacmanEnvironment().params;
const onlyInputsDiffer = new Set(allKnown.map(k => k.m.featureSchema)).size > 1 && allKnown.every(({ m }) => {
  const inputs = m.featureSchema === null ? undefined : SCHEMA_FEATURES[m.featureSchema];
  return inputs !== undefined && environmentInfo({ ...defaults, ...inputs }).fingerprint === m.environment.fingerprint;
});
problems.push(...checkManifestsAgree(allKnown.map(k => k.m), allKnown.map(k => k.label),
  [...(onlyInputsDiffer ? ['environment' as const] : []), 'kind', 'code', 'runtime', 'featureSchema', 'config', 'seed', 'games', 'checkpoint', 'status']));
assertClean(problems, 'paired-arms-report: runs differ in ways the arms do not declare');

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
const games = reference.map(r => r.seed);
const won = (rows: Row[]) => new Map(rows.map(r => [r.seed, Number(r.outcome === 'clear')]));
// Per game seed, the clear-rate difference averaged over the chosen training seeds.
const pairedDiff = (arm: typeof ref, use: number[]) => {
  const a = use.map(t => won(ref.runs[t].rows)), b = use.map(t => won(arm.runs[t].rows));
  return games.map(g => use.reduce((d, _, k) => d + b[k].get(g)! - a[k].get(g)!, 0) / use.length);
};
const meanOf = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const allSeeds = seeds.map((_, t) => t);
for (const arm of arms.slice(1)) {
  let wins = 0, losses = 0;
  for (let t = 0; t < seeds.length; t++) {
    const a = won(ref.runs[t].rows), b = won(arm.runs[t].rows);
    for (const g of games) { const x = b.get(g)! - a.get(g)!; if (x > 0) wins++; else if (x < 0) losses++; }
  }
  const diff = pairedDiff(arm, allSeeds);
  const rng = new SeededRng(20261215);
  const boots = Array.from({ length: 4000 }, () => {
    let s = 0;
    for (let i = 0; i < diff.length; i++) s += diff[Math.floor(rng.next() * diff.length)];
    return s / diff.length;
  });
  lines.push(`| ${arm.label} | ${wins} | ${losses} | ${fmt(meanOf(diff), 4)} | [${fmt(pct(boots, 0.025), 4)}, ${fmt(pct(boots, 0.975), 4)}] |`);
}
if (seeds.length > 1) {
  lines.push('', `Δ clear rate against ${ref.label} with one training seed left out (sensitivity):`, '',
    '| Arm | ' + seeds.map(s => `without ${s}`).join(' | ') + ' |', '|---|' + seeds.map(() => '---:').join('|') + '|');
  for (const arm of arms.slice(1)) {
    lines.push(`| ${arm.label} | ` + allSeeds.map(t => fmt(meanOf(pairedDiff(arm, allSeeds.filter(u => u !== t))), 4)).join(' | ') + ' |');
  }
}
lines.push('', '## Provenance', '', '| Arm | Revision | Dirty diff | Node | Environment | Feature schema | Checkpoints match training |', '|---|---|---|---|---|---:|---|');
for (const { label, runs } of arms) {
  const m = runs[0].manifest;
  if (!m) {
    const adopted = runs.filter(r => r.trainManifest?.adopted && r.trainManifest.adopted.evaluation.sha256 === r.mergedSha256).length;
    lines.push(`| ${label} | unknown (no manifest) | — | — | — | — | ${adopted ? `${adopted}/${runs.length} adopted by replay` : '—'} |`);
    continue;
  }
  const verified = runs.filter(r => r.trainManifest).length;
  lines.push(`| ${label} | ${m.code.revision.slice(0, 12)} | ${m.code.dirty ? (m.code.diffSha256 ?? '?').slice(0, 12) : 'clean'} | ${m.runtime.node}`
    + ` | ${m.environment.mazeId} ${m.environment.fingerprint.slice(0, 12)} | ${m.featureSchema ?? '—'} | ${verified}/${runs.length} |`);
}
if (onlyInputsDiffer) lines.push('', 'Environments differ only in the policy inputs each feature schema names; mazes, rules and rewards are the same (rebuilt and compared by fingerprint).');
const text = lines.join('\n') + '\n';
writeFileSync(outPath, text);
console.log(text);
