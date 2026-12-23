/** Isolate learning from the route filter, on identical full-board game and tie seeds.
 *   vite-node scripts/route-study.ts -- OUTPUT.json SEED_BASE GAMES [POLICY.json ...]
 *   vite-node scripts/route-study.ts -- OUTPUT.json SEED_BASE GAMES --recovery RUN_DIR
 * No weight updates, oracle branches, or assistance from a teacher. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { supportsRouteGuard } from '../src/env/escapeRoutes';
import { LINEAR_HYPER_DEFAULTS } from '../src/rl/hyperDefaults';
import { LinearQLearningAgent } from '../src/rl/linearQlearning';
import { buildLinearAgent, requirePolicyEnv } from '../src/rl/policySchema';

const [output, baseArg, gamesArg, ...paths] = process.argv.slice(2);
const base = Number(baseArg), games = Number(gamesArg);
if (!output || !Number.isSafeInteger(base) || base < 1_000_000 || !Number.isSafeInteger(games)
    || games < 1 || base + games > 2 ** 32) throw new Error('Expected OUTPUT.json held-out SEED_BASE GAMES');
const env = new PacmanEnvironment();
if (!supportsRouteGuard(env.params)) throw new Error('Unsupported route study environment');
type Decide = (legal: Action[], random: () => number) => Action | Promise<Action>;
async function evaluate(source: string, decide: Decide, guarded: boolean) {
  const outcomes = [];
  let filtered = 0;
  for (let seed = base; seed < base + games; seed++) {
    env.reset(seed);
    const ties = new SeededRng(seed ^ 0xE0A1);
    for (;;) {
      const legal = env.getLegalActionIndices();
      const candidates = guarded ? env.getRouteActions() : legal;
      if (candidates.length < legal.length) filtered++;
      const action = await decide(candidates, () => ties.next());
      const { done, info } = env.step(action);
      if (!done) continue;
      const outcome = info.captured ? 'capture' : info.pelletsLeft === 0 ? 'clear' : 'timeout';
      outcomes.push({ seed, outcome, steps: info.step, left: info.pelletsLeft });
      break;
    }
  }
  const summary = {
    source, guarded, games, filtered,
    clears: outcomes.filter(r => r.outcome === 'clear').length,
    captures: outcomes.filter(r => r.outcome === 'capture').length,
    timeouts: outcomes.filter(r => r.outcome === 'timeout').length,
    meanLeft: outcomes.reduce((n, r) => n + r.left, 0) / games,
  };
  console.log(JSON.stringify(summary));
  return { ...summary, outcomes };
}
const rows = [];
if (paths[0] === '--recovery') {
  const dir = paths[1];
  const { initializeBenchBackend } = await import('./tensor-backend');
  const { loadCnnWeights } = await import('./cnn-checkpoint');
  const { CnnDqnAgent, parseCnnObservation } = await import('../src/rl/cnnDqn');
  await initializeBenchBackend('wasm');
  const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  if (report.mode !== 'recovery-screen') throw new Error('Expected recovery-screen');
  for (const { seed, arm } of report.rows) {
    if (arm !== 'recovery-sequence') continue;
    const agent = new CnnDqnAgent({ seed, epsilon: 0 }, parseCnnObservation(plan.observation));
    try {
      const source = join(dir, `seed-${seed}-${arm}-online.f32`);
      const hash = loadCnnWeights(agent, source);
      for (const guarded of [false, true]) {
        rows.push({ ...await evaluate(source, legal => agent.act(agent.encode(env), legal,
          () => { throw new Error('Unexpected exploration'); }), guarded), hash });
      }
    } finally { agent.dispose(); }
  }
} else {
  for (const path of paths.length ? paths : ['zero']) {
    let agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS);
    if (path !== 'zero') {
      const loaded = buildLinearAgent(JSON.parse(readFileSync(path, 'utf8')), { hyper: LINEAR_HYPER_DEFAULTS });
      requirePolicyEnv(loaded.schema, env.params);
      // This study runs the default observation; it cannot score feature variants.
      if (loaded.schema.corridorExitFeature || loaded.schema.escapeFeatures) throw new Error('Expected default features in ' + path);
      agent = loaded.agent;
    }
    for (const guarded of [false, true]) {
      rows.push(await evaluate(path, (legal, random) => agent.actGreedy(env.observe(), legal, random), guarded));
    }
  }
}
writeFileSync(output, JSON.stringify({ base, games, rows }, null, 2) + '\n', { flag: 'wx' });
