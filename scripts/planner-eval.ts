/** Frozen-policy evaluation of a route planner on held-out full-board games.
 *   vite-node scripts/planner-eval.ts -- OUT.json POLICY.json PLANNER SEED_BASE GAMES [SEED ...]
 * PLANNER: escape | verified | endgame | verified-endgame | none.
 * Same protocol as route-study.ts (reset(seed), tie RNG seed ^ 0xE0A1). Extra
 * seeds after GAMES replace the range (development cases). Records per-game
 * outcomes, steps since the last pellet, and per-decision planner latency
 * (route filter plus policy argmax) as a 10 µs histogram for merging shards. */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { supportsRouteGuard } from '../src/env/escapeRoutes';
import { isRoutePlanner, STALL, SURVIVAL } from '../src/env/survivalPlanner';
import { LINEAR_HYPER_DEFAULTS } from '../src/rl/hyperDefaults';
import { LinearQLearningAgent, type SerializedLinearPolicy } from '../src/rl/linearQlearning';

// Experiment overrides: --survival mode,depth,samples,budget[,radius]  --stall steps
const argv = process.argv.slice(2);
for (let i = argv.length - 2; i >= 0; i--) {
  if (argv[i] === '--survival') {
    const [mode, depth, samples, budget, radius = '0'] = argv[i + 1].split(',');
    Object.assign(SURVIVAL, { mode, depth: Number(depth), samples: Number(samples), budget: Number(budget), radius: Number(radius) });
    argv.splice(i, 2);
  } else if (argv[i] === '--stall') { STALL.steps = Number(argv[i + 1]); argv.splice(i, 2); }
}
const [output, policyPath, planner, baseArg, gamesArg, ...extra] = argv;
const base = Number(baseArg), games = Number(gamesArg);
if (!output || !policyPath || !(planner === 'none' || isRoutePlanner(planner)) || !Number.isSafeInteger(base)
  || !Number.isSafeInteger(games)) throw new Error('Expected OUT.json POLICY.json PLANNER SEED_BASE GAMES [SEED...]');
const seeds = extra.length ? extra.map(Number) : Array.from({ length: games }, (_, i) => base + i);

const file: SerializedLinearPolicy = JSON.parse(readFileSync(policyPath, 'utf8'));
const env = new PacmanEnvironment();
if (file.escapeFeatures) env.setParams({ escapeFeatures: true });
if (!supportsRouteGuard(env.params)) throw new Error('Unsupported environment');
const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, false, 'escape', null, file.escapeFeatures === true);
if (file.algorithm !== 'linear-qlearning' || !agent.load(file, 2)) throw new Error('Incompatible policy ' + policyPath);

const BUCKET_US = 10, BUCKETS = 2000;
const hist = new Array<number>(BUCKETS + 1).fill(0);
let maxUs = 0, decisions = 0, totalUs = 0;
const rows: { seed: number; outcome: string; steps: number; left: number; lastPellet: number; maxGap: number; searches: number; nodes: number }[] = [];
const started = performance.now();
for (const seed of seeds) {
  env.reset(seed);
  env.routeStats = { decisions: 0, searches: 0, nodes: 0 };
  const ties = new SeededRng(seed ^ 0xE0A1);
  let maxGap = 0;
  for (;;) {
    const t0 = performance.now();
    const candidates: Action[] = planner === 'none' ? env.getLegalActionIndices() : env.getRouteActions(planner);
    const action = agent.actGreedy(env.observe(), candidates, () => ties.next());
    const us = (performance.now() - t0) * 1000;
    hist[Math.min(BUCKETS, Math.floor(us / BUCKET_US))]++;
    if (us > maxUs) maxUs = us;
    decisions++; totalUs += us;
    const { done, info } = env.step(action);
    maxGap = Math.max(maxGap, env.stepCount - env.lastPelletStep);
    if (!done) continue;
    const outcome = info.captured ? 'capture' : info.pelletsLeft === 0 ? 'clear' : 'timeout';
    rows.push({ seed, outcome, steps: info.step, left: info.pelletsLeft, lastPellet: env.lastPelletStep,
      maxGap, searches: env.routeStats.searches, nodes: env.routeStats.nodes });
    break;
  }
}
const count = (o: string) => rows.filter(r => r.outcome === o).length;
const summary = {
  policy: policyPath, planner, survival: { ...SURVIVAL }, stallSteps: STALL.steps, games: rows.length, clears: count('clear'), captures: count('capture'), timeouts: count('timeout'),
  meanLeft: rows.reduce((n, r) => n + r.left, 0) / rows.length,
  meanDecisionUs: totalUs / decisions, maxDecisionUs: maxUs, wallSeconds: (performance.now() - started) / 1000,
  searchesPerGame: rows.reduce((n, r) => n + r.searches, 0) / rows.length,
};
console.log(JSON.stringify(summary));
writeFileSync(output, JSON.stringify({ summary, latency: { bucketUs: BUCKET_US, hist, maxUs, decisions }, rows }) + '\n');
