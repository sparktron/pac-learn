/** Frozen-policy evaluation of a route planner on held-out full-board games.
 *   vite-node scripts/planner-eval.ts -- OUT.json POLICY.json PLANNER SEED_BASE GAMES [SEED ...]
 * PLANNER: escape | verified | endgame | verified-endgame | none.
 * Same protocol as route-study.ts (reset(seed), tie RNG seed ^ 0xE0A1). Extra
 * seeds after GAMES replace the range (development cases). Records per-game
 * outcomes, steps since the last pellet, and per-decision planner latency
 * (route filter plus policy argmax) as a 10 µs histogram for merging shards,
 * and a run manifest (src/bench/manifest.ts) naming code, environment and checkpoint. */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { supportsRouteGuard } from '../src/env/escapeRoutes';
import { isRoutePlanner, STALL, SURVIVAL } from '../src/env/survivalPlanner';
import { assertClean, checkGameSeeds } from '../src/bench/integrity';
import { LINEAR_HYPER_DEFAULTS } from '../src/rl/hyperDefaults';
import { buildLinearAgent, preparePolicyEnv } from '../src/rl/policySchema';
import { ENV_RULES_VERSION, isRulesVersion, type RulesVersion } from '../src/env/rulesVersion';
import { buildManifest, codeProvenance, environmentInfo, gameRange, sha256 } from './lib/provenance';

// Experiment overrides: --survival mode,depth,samples,budget[,radius]  --stall steps
const argv = process.argv.slice(2);
let rulesOverride: RulesVersion | undefined;
for (let i = argv.length - 2; i >= 0; i--) {
  if (argv[i] === '--survival') {
    const [mode, depth, samples, budget, radius = '0'] = argv[i + 1].split(',');
    Object.assign(SURVIVAL, { mode, depth: Number(depth), samples: Number(samples), budget: Number(budget), radius: Number(radius) });
    argv.splice(i, 2);
  } else if (argv[i] === '--stall') { STALL.steps = Number(argv[i + 1]); argv.splice(i, 2); }
  else if (argv[i] === '--rules') {
    const version = Number(argv[i + 1]);
    if (!isRulesVersion(version)) throw new Error('--rules must be 1 or 2');
    rulesOverride = version;
    argv.splice(i, 2);
  }
}
const [output, policyPath, planner, baseArg, gamesArg, ...extra] = argv;
const base = Number(baseArg), games = Number(gamesArg);
if (!output || !policyPath || !(planner === 'none' || isRoutePlanner(planner)) || !Number.isSafeInteger(base)
  || !Number.isSafeInteger(games)) throw new Error('Expected OUT.json POLICY.json PLANNER SEED_BASE GAMES [SEED...]');
const seeds = extra.length ? extra.map(Number) : Array.from({ length: games }, (_, i) => base + i);
// SeededRng keeps the low 32 bits, so a larger seed would silently replay another game.
assertClean(checkGameSeeds(seeds, 'game seeds'), 'planner-eval');
codeProvenance(); // snapshot the code this process loaded, before the games run

const policyText = readFileSync(policyPath, 'utf8');
const loaded = buildLinearAgent(JSON.parse(policyText), { hyper: LINEAR_HYPER_DEFAULTS });
const env = new PacmanEnvironment();
const rulesVersion = rulesOverride ?? loaded.schema.rulesVersion;
if (rulesVersion !== ENV_RULES_VERSION) env.setParams({ rulesVersion });
preparePolicyEnv(env, loaded, rulesOverride !== undefined);
if (planner !== 'none' && !supportsRouteGuard(env.params)) throw new Error('Route planner is unsupported for these rules and settings');
const { agent } = loaded;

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
    const { outcome, info } = env.step(action);
    maxGap = Math.max(maxGap, env.stepCount - env.lastPelletStep);
    if (outcome === null) continue;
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
const manifest = buildManifest({
  kind: 'eval', environment: environmentInfo(env.params), featureSchema: loaded.schema.version,
  config: { planner, ...(rulesVersion === ENV_RULES_VERSION ? {} : { rulesVersion }), survival: { ...SURVIVAL }, stallSteps: STALL.steps, ties: 'SeededRng(gameSeed ^ 0xE0A1)', policyActions: 'greedy' },
  seed: null, games: gameRange(seeds), checkpoint: { path: policyPath, sha256: sha256(policyText) },
});
writeFileSync(output, JSON.stringify({ summary, manifest, latency: { bucketUs: BUCKET_US, hist, maxUs, decisions }, rows }) + '\n');
