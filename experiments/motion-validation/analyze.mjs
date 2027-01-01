import { readFileSync } from 'node:fs';
import console from 'node:console';
import { join } from 'node:path';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';

const directory = process.argv[2];
if (!directory) throw new Error('Expected a directory containing the three JSONL panels');
const members = [103, 107, 109, 113, 127, 131, 137, 139, 149, 151];
const first = 836000000;
const games = 500;
const replicates = 20000;
const outcomes = ['clear', 'capture', 'timeout'];
const panels = ['neutral', 'random', 'linear'].map(arm => {
  const path = join(directory, arm + '.jsonl');
  let raw;
  try {
    raw = readFileSync(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    raw = gunzipSync(readFileSync(path + '.gz'));
  }
  const rows = raw.toString().trim().split('\n').map(line => JSON.parse(line));
  const byKey = new Map(rows.map(row => [row.member + '/' + row.seed, row]));
  if (rows.length !== members.length * games || rows.length !== byKey.size) {
    throw new Error(arm + ' has missing or duplicate games');
  }
  const matrix = members.map(member => Array.from({ length: games }, (_, offset) => {
    const row = byKey.get(member + '/' + (first + offset));
    if (!row || !outcomes.includes(row.outcome) || !row.fingerprint ||
      !/^[0-9a-f]{64}$/.test(row.hash)) throw new Error('Invalid row in ' + arm);
    return row;
  }));
  const fingerprints = new Set(rows.map(row => row.fingerprint));
  const hashes = matrix.map(memberRows => new Set(memberRows.map(row => row.hash)));
  if (fingerprints.size !== 1 || hashes.some(set => set.size !== 1) ||
    new Set(hashes.map(set => [...set][0])).size !== members.length) {
    throw new Error('Mismatched maze or checkpoints in ' + arm);
  }
  return { arm, matrix, fingerprint: rows[0].fingerprint };
});
if (new Set(panels.map(panel => panel.fingerprint)).size !== 1) throw new Error('Maze differs between arms');

const countOutcomes = rows => Object.fromEntries(outcomes.map(outcome =>
  [outcome, rows.filter(row => row.outcome === outcome).length]));
for (const { arm, matrix } of panels) {
  const perMember = matrix.map((rows, index) => ({ member: members[index], ...countOutcomes(rows) }));
  console.log(JSON.stringify({ arm, total: countOutcomes(matrix.flat()), perMember }));
}

function compare(control, candidate) {
  const delta = candidate.matrix.map((rows, m) => Int8Array.from(rows, (row, g) =>
    Number(row.outcome === 'clear') - Number(control.matrix[m][g].outcome === 'clear')));
  let state = 20270101;
  const draw = limit => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state * limit / 2 ** 32);
  };
  const gameCounts = new Uint16Array(games);
  const memberSums = new Int32Array(members.length);
  const draws = new Int32Array(replicates);
  for (let r = 0; r < replicates; r++) {
    gameCounts.fill(0);
    for (let g = 0; g < games; g++) gameCounts[draw(games)]++;
    for (let m = 0; m < members.length; m++) {
      let sum = 0;
      for (let g = 0; g < games; g++) sum += gameCounts[g] * delta[m][g];
      memberSums[m] = sum;
    }
    for (let m = 0; m < members.length; m++) draws[r] += memberSums[draw(members.length)];
  }
  draws.sort();
  const totals = delta.map(row => row.reduce((sum, value) => sum + value, 0));
  const points = value => value * 100 / (games * members.length);
  console.log(JSON.stringify({
    comparison: candidate.arm + ' vs ' + control.arm,
    points: points(totals.reduce((sum, value) => sum + value, 0)),
    interval: [points(draws[0.025 * replicates]), points(draws[0.975 * replicates - 1])],
    improvedMembers: totals.filter(total => total > 0).length,
  }));
}
compare(panels[1], panels[0]);
compare(panels[2], panels[0]);
