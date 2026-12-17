import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [outDir] = process.argv.slice(2);
if (!outDir) {
  throw new Error('usage: node scripts/assert-learning-smoke.mjs <output-dir>');
}

const runDir = (name) => join(outDir, name);
const read = (name, file) => readFileSync(join(runDir(name), file), 'utf8');

const [header, ...lines] = read('run-a', 'evals.csv').trim().split('\n');
const [headerB, ...linesB] = read('run-b', 'evals.csv').trim().split('\n');
const checkpoint = (rows, episode) => rows.filter((row) => row.split(',')[0] === String(episode));
if (headerB !== header || checkpoint(linesB, 1000).length !== 4
  || linesB.length !== 8 || JSON.stringify(lines) !== JSON.stringify(checkpoint(linesB, 2000))) {
  throw new Error('expected exact checkpoints and identical final evaluations with an extra mid-run evaluation');
}

const transitions = (name) => read(name, 'episodes.csv').trim().split('\n')
  .map((row) => row.split(',').filter((_, column) => column !== 5).join(',')).join('\n');
if (transitions('run-a') !== transitions('run-b')) {
  throw new Error('adding evaluation changed completed training episodes');
}
const policy = (name) => {
  const data = JSON.parse(read(name, 'policy-latest.json'));
  delete data.timestamp;
  return JSON.stringify(data);
};
if (policy('run-a') !== policy('run-b')) {
  throw new Error('adding evaluation changed the final policy');
}

const summary = (name) => {
  const data = JSON.parse(read(name, 'summary.json'));
  delete data.elapsedSec;
  return JSON.stringify(data);
};
if (summary('run-a') !== summary('run-b')) {
  throw new Error('fixed-seed smoke is not reproducible: summary differs between runs');
}

const columns = header.split(',');
const column = (name) => {
  const index = columns.indexOf(name);
  if (index < 0) throw new Error(`evals.csv is missing ${name}`);
  return index;
};
const winsColumn = column('wins');
const winRateColumn = column('winRate');
const pelletP5Column = column('pl_p5');
const panelColumn = column('panel');
const rows = lines.map((line) => line.split(','));

if (rows.length !== 4) {
  throw new Error(`expected one final evaluation for each of four panels, got ${rows.length}`);
}
if (new Set(rows.map((row) => row[panelColumn])).size !== 4) {
  throw new Error('evaluation panels are not disjoint');
}

const winRates = rows.map((row) => Number(row[winRateColumn]));
const wins = rows.reduce((total, row) => total + Number(row[winsColumn]), 0);
const pelletP5s = rows.map((row) => Number(row[pelletP5Column]));
const meanWinRate = winRates.reduce((total, value) => total + value, 0) / winRates.length;
const worstPanelWinRate = Math.min(...winRates);
const worstPelletP5 = Math.max(...pelletP5s);

// Dec 15: guarded linear with bounded updates cleared 198/200. Requiring
// both checkpoints catches the earlier collapse despite high training scores.
const midWins = checkpoint(linesB, 1000).reduce((n, line) => n + Number(line.split(',')[winsColumn]), 0);
if (!(midWins >= 180 && wins >= 180 && meanWinRate >= 0.90 && worstPanelWinRate >= 0.80)) {
  throw new Error(`training smoke regressed: mid=${midWins}/200 final=${wins}/200 worst=${worstPanelWinRate}`);
}
// Lower pellets-left percentiles are better. Zero means every 50-game panel
// includes enough wins to place a clear at its fifth percentile.
if (worstPelletP5 > 0) {
  throw new Error(`training smoke regressed: worst pl_p5 ${worstPelletP5} > 0`);
}

console.log(
  `[learning-smoke] reproducible; wins=${wins}/200 mean=${(meanWinRate * 100).toFixed(1)}% ` +
  `worstPanel=${(worstPanelWinRate * 100).toFixed(1)}% maxPlP5=${worstPelletP5}`,
);
