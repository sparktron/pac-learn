#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const MEMBERS = [31, 43, 59, 71, 89];
const confirmation = process.argv[4] === '--confirmation';
const START = confirmation ? 721000000 : 153000000;
const GAMES = confirmation ? 500 : 200;
const REPLICATES = 20_000;
const OUTCOMES = ['clear', 'capture', 'timeout'];

async function readRows(filename) {
  const rows = new Map();
  const lines = createInterface({ input: createReadStream(filename), crlfDelay: Infinity });
  let lineNumber = 0;
  for await (const line of lines) {
    lineNumber++;
    if (!line.trim()) continue;
    const fail = (message) => {
      throw new Error(`${filename}:${lineNumber}: ${message}`);
    };
    let row;
    try { row = JSON.parse(line); } catch { fail('invalid JSON'); }
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail('expected a row object');
    if (!row.fingerprint || typeof row.fingerprint !== 'string') fail('missing maze fingerprint');
    if (!MEMBERS.includes(row.member)) fail('invalid member');
    if (!Number.isInteger(row.seed) || row.seed < START || row.seed >= START + GAMES) {
      fail(`seed outside ${START}..${START + GAMES - 1}`);
    }
    if (!OUTCOMES.includes(row.outcome)) fail('outcome must be clear, capture, or timeout');
    for (const field of ['steps', 'left']) {
      if (!Number.isSafeInteger(row[field]) || row[field] < 0) fail(`${field} must be a nonnegative safe integer`);
    }
    const key = `${row.member}:${row.seed}`;
    if (rows.has(key)) fail(`duplicate pair ${key}`);
    rows.set(key, row);
  }
  const missing = [];
  for (const member of MEMBERS) {
    for (let seed = START; seed < START + GAMES; seed++) {
      if (!rows.has(`${member}:${seed}`)) missing.push(`${member}:${seed}`);
    }
  }
  if (missing.length) {
    throw new Error(`${filename}: missing ${missing.length} pairs (first: ${missing.slice(0, 5).join(', ')})`);
  }
  return rows;
}

// Fixed-seed Mulberry32; no dependence on input row ordering or Math.random().
function randomGenerator() {
  let state = 0x15300000;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const filenames = process.argv.slice(2);
  if (filenames.length !== (confirmation ? 3 : 2)) throw new Error('Usage: node scripts/compare-stability.mjs FIRST.jsonl SECOND.jsonl [--confirmation]');
  const [first, second] = await Promise.all(filenames.slice(0, 2).map(readRows));
  const fingerprints = new Set([...first.values(), ...second.values()].map(row => row.fingerprint));
  if (fingerprints.size !== 1) throw new Error('Cannot pair different maze fingerprints');
  const groups = MEMBERS.map((member) => {
    const a = [], b = [];
    for (let seed = START; seed < START + GAMES; seed++) {
      a.push(first.get(`${member}:${seed}`));
      b.push(second.get(`${member}:${seed}`));
    }
    return { label: String(member), a, b };
  });
  const differences = groups.map(({ a, b }) => a.map((row, i) =>
    Number(b[i].outcome === 'clear') - Number(row.outcome === 'clear')));
  const aggregate = Array.from({ length: GAMES }, (_, i) =>
    differences.reduce((sum, values) => sum + values[i], 0) / MEMBERS.length);
  const samples = [...differences, aggregate].map(() => []);
  const random = randomGenerator();
  // Resample paired seed clusters, keeping all five members together per game.
  for (let replicate = 0; replicate < REPLICATES; replicate++) {
    const totals = samples.map(() => 0);
    for (let game = 0; game < GAMES; game++) {
      const index = Math.floor(random() * GAMES);
      differences.forEach((values, i) => { totals[i] += values[index]; });
      totals[MEMBERS.length] += aggregate[index];
    }
    totals.forEach((total, i) => samples[i].push(total / GAMES));
  }
  groups.push({ label: 'aggregate', a: groups.flatMap(g => g.a), b: groups.flatMap(g => g.b) });
  const counts = rows => OUTCOMES.map(outcome => rows.filter(row => row.outcome === outcome).length).join('/');
  const pp = value => `${(100 * value).toFixed(2)}`;
  console.log(`First: ${filenames[0]}\nSecond: ${filenames[1]}`);
  console.log('Counts: clear/capture/timeout; delta and CI in percentage points (second minus first).');
  console.log('95% percentile CI: 20,000 paired seed-cluster bootstrap replicates, fixed RNG seed 0x15300000.');
  console.log('member\tn\tfirst C/C/T\tsecond C/C/T\tgained\tlost\tdelta pp\t95% CI pp');
  groups.forEach(({ label, a, b }, i) => {
    const gained = a.filter((row, j) => row.outcome !== 'clear' && b[j].outcome === 'clear').length;
    const lost = a.filter((row, j) => row.outcome === 'clear' && b[j].outcome !== 'clear').length;
    const sorted = samples[i].sort((x, y) => x - y);
    const quantile = p => {
      const position = (sorted.length - 1) * p;
      const lower = Math.floor(position), upper = Math.ceil(position);
      return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
    };
    console.log([label, a.length, counts(a), counts(b), gained, lost,
      pp((gained - lost) / a.length), `[${pp(quantile(0.025))}, ${pp(quantile(0.975))}]`].join('\t'));
  });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
