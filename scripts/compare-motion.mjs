#!/usr/bin/env node
// Usage: node scripts/compare-motion.mjs results.jsonl [neural-*/rows.jsonl]
// Each bootstrap draw resamples game seeds, keeping all paired members together.
import { readFileSync } from 'node:fs';

const MEMBERS = [31, 43, 59, 71, 89];
const REPLICATES = 20000;
const RNG_SEED = 0x6d6f746e;
const clear = row => Number(row.outcome === 'clear');
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
const pp = value => `${(100 * value).toFixed(2)} pp`;

function main() {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error('Expected a baseline JSONL file and optional neural evaluation files');
  const candidate = files.length === 1 ? 'motion' : 'neural';
  const arms = candidate === 'motion' ? ['A', 'motion'] : ['A', 'motion', 'neural'];
  const baselines = [...arms.slice(0, -1), 'fixed'];
  const games = new Map();
  const rows = [];
  for (const [index, line] of files.map(path => readFileSync(path, 'utf8')).join('\n').split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); }
    catch { throw new Error(`Line ${index + 1}: invalid JSON`); }
    const fail = message => { throw new Error(`Line ${index + 1}: ${message}`); };
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail('expected an object');
    if (row.arm !== 'fixed' && !arms.includes(row.arm)) fail('invalid arm');
    if (!Number.isSafeInteger(row.member)) fail('member must be a safe integer');
    if (row.arm !== 'fixed' && !MEMBERS.includes(row.member)) fail('unexpected member');
    if (!Number.isSafeInteger(row.seed)) fail('seed must be a safe integer');
    if (!['clear', 'capture', 'timeout'].includes(row.outcome)) fail('invalid outcome');
    for (const key of ['steps', 'left']) {
      if (!Number.isSafeInteger(row[key]) || row[key] < 0) fail(`${key} must be a nonnegative safe integer`);
    }
    if (!games.has(row.seed)) games.set(row.seed, new Map());
    const game = games.get(row.seed);
    const key = row.arm === 'fixed' ? 'fixed' : `${row.arm}/${row.member}`;
    if (game.has(key)) fail(`duplicate ${key} for seed ${row.seed}`);
    game.set(key, row);
    rows.push(row);
  }
  if (!games.size) throw new Error('No data rows');
  // Rows written before fingerprints were recorded have none; they only pair with each other.
  if (new Set(rows.map(row => row.fingerprint)).size > 1) throw new Error('Cannot pair rows from different or unrecorded mazes');
  const expected = ['fixed', ...arms.flatMap(arm => MEMBERS.map(m => `${arm}/${m}`))];
  for (const [seed, game] of games) {
    const missing = expected.filter(key => !game.has(key));
    if (missing.length) throw new Error(`Seed ${seed}: missing ${missing.join(', ')}`);
  }

  const seeds = [...games.keys()].sort((a, b) => a - b);
  console.log(`${seeds.length} paired game seeds; ${rows.length} rows`);
  console.log('arm/member     n  clear capture timeout  clear%  meanSteps meanLeft');
  function summary(label, subset) {
    const counts = ['clear', 'capture', 'timeout'].map(outcome => subset.filter(r => r.outcome === outcome).length);
    console.log(`${label.padEnd(12)} ${String(subset.length).padStart(5)} ${counts.map(n => String(n).padStart(6)).join(' ')} ${(100 * mean(subset.map(clear))).toFixed(2).padStart(7)} ${mean(subset.map(r => r.steps)).toFixed(1).padStart(10)} ${mean(subset.map(r => r.left)).toFixed(1).padStart(8)}`);
  }
  for (const arm of arms) {
    for (const member of MEMBERS) summary(`${arm}/${member}`, rows.filter(r => r.arm === arm && r.member === member));
    summary(`${arm}/all`, rows.filter(r => r.arm === arm));
  }
  summary('fixed', rows.filter(r => r.arm === 'fixed'));

  const differences = {};
  console.log(`\nClear gains/losses for ${candidate} against each baseline`);
  for (const baseline of baselines) {
    let totalGains = 0, totalLosses = 0;
    for (const member of MEMBERS) {
      let gains = 0, losses = 0;
      for (const seed of seeds) {
        const game = games.get(seed);
        const d = clear(game.get(`${candidate}/${member}`)) - clear(game.get(baseline === 'fixed' ? 'fixed' : `${baseline}/${member}`));
        gains += Number(d > 0);
        losses += Number(d < 0);
      }
      totalGains += gains;
      totalLosses += losses;
      console.log(`vs ${baseline}, member ${member}: +${gains} / -${losses}; ties ${seeds.length - gains - losses}`);
    }
    console.log(`vs ${baseline}, all member-game pairs: +${totalGains} / -${totalLosses}; ties ${5 * seeds.length - totalGains - totalLosses}`);
    differences[baseline] = seeds.map(seed => {
      const game = games.get(seed);
      return mean(MEMBERS.map(member => clear(game.get(`${candidate}/${member}`)) - clear(game.get(baseline === 'fixed' ? 'fixed' : `${baseline}/${member}`))));
    });
  }

  // Mulberry32: fixed initial state and sorted seeds make input order irrelevant.
  let state = RNG_SEED;
  function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const samples = Object.fromEntries(baselines.map(key => [key, []]));
  for (let b = 0; b < REPLICATES; b++) {
    const sums = baselines.map(() => 0);
    for (let i = 0; i < seeds.length; i++) {
      const index = Math.floor(random() * seeds.length);
      for (let j = 0; j < baselines.length; j++) sums[j] += differences[baselines[j]][index];
    }
    baselines.forEach((key, j) => samples[key].push(sums[j] / seeds.length));
  }
  function quantile(sorted, p) {
    const index = (sorted.length - 1) * p;
    const lo = Math.floor(index), hi = Math.ceil(index);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
  }
  console.log(`\nPaired game-cluster bootstrap: ${REPLICATES} draws, RNG seed ${RNG_SEED}, percentile 95% CI`);
  for (const baseline of baselines) {
    const sorted = samples[baseline].sort((a, b) => a - b);
    console.log(`${candidate} - ${baseline}: ${pp(mean(differences[baseline]))} [${pp(quantile(sorted, 0.025))}, ${pp(quantile(sorted, 0.975))}]`);
  }
  console.log('Equal weight per game and member; fixed reused across members within each game. Intervals condition on these five members.');
  if (seeds.length === 1) console.log('Only one game cluster: bootstrap intervals are degenerate.');
}

try { main(); }
catch (error) { console.error(`Error: ${error.message}`); process.exitCode = 1; }
