/** Retrospective: why the verified-endgame filter still loses games. Replays a
 * policy's lost games and prints one JSON line per game.
 *   vite-node scripts/filter-loss-trace.ts -- POLICY.json MERGED.json
 * Timeouts: for steps 40+ after the last pellet, what blocks pellet progress.
 * Captures: the exact future is searched at several leads before the capture,
 * so "escapable" is hindsight, not something a player could know. */
import { readFileSync } from 'node:fs';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { ESCAPE_FEATURES_PER_ACTION as K } from '../src/env/escapeRoutes';
import { survivalDepth } from '../src/env/survivalPlanner';
import { LINEAR_HYPER_DEFAULTS } from '../src/rl/hyperDefaults';
import { buildLinearAgent, preparePolicyEnv } from '../src/rl/policySchema';

const [policy, merged] = process.argv.slice(2);
const loaded = buildLinearAgent(JSON.parse(readFileSync(policy, 'utf8')), { hyper: LINEAR_HYPER_DEFAULTS });
const env = new PacmanEnvironment();
preparePolicyEnv(env, loaded);
const LEADS = [1, 2, 4, 8, 12, 16, 24];
for (const row of JSON.parse(readFileSync(merged, 'utf8')).rows) {
  if (row.outcome === 'clear') continue;
  env.reset(row.seed);
  const ties = new SeededRng(row.seed ^ 0xE0A1);
  const stall: Record<string, number> = {};
  const add = (k: string) => { stall[k] = (stall[k] ?? 0) + 1; };
  const escape: Record<number, string> = {};
  let info;
  for (let left = row.steps; left > 0; left--) {
    const legal = env.getLegalActionIndices();
    const allowed = env.getRouteActions('verified-endgame');
    if (row.outcome === 'timeout' && env.stepCount - env.lastPelletStep >= 40) {
      const g = env.escapeGraph();
      const f = g.actionFeatures(env.world, env.getPacmen()[0].pos, env.ghosts, env.pelletsLeft, env.isScatterPhase());
      const d = legal.map(a => f[a * K + 4]);
      const near = Math.min(...d);
      const phase = env.isScatterPhase() ? 'scatter' : 'chase';
      const kept = env.getRouteActions('escape');
      const good = legal.filter((_, i) => d[i] === near);
      add(`${phase}:${near === 1 ? 'no safe route' : good.some(a => kept.includes(a)) ? 'route allowed' : 'route removed by depth rule'}`);
    }
    if (row.outcome === 'capture' && LEADS.includes(left)) {
      const safe = legal.filter(a => {
        const b = env.fork();
        const r = b.step(a);
        // Survive 12 steps beyond the real capture.
        return !r.info.captured && (r.done || survivalDepth(b, left + 11, { left: 20000 }) >= left + 11);
      });
      escape[left] = !safe.length ? 'none' : safe.some(a => allowed.includes(a)) ? 'allowed' : 'removed';
    }
    info = env.step(loaded.agent.actGreedy(env.observe(), allowed, () => ties.next())).info;
  }
  if (info!.captured !== (row.outcome === 'capture') || info!.pelletsLeft !== row.left) throw Error(`Replay of ${row.seed} differs`);
  const pellets = env.world.pellets.flatMap((r, y) => r.flatMap((p, x) => p ? [`${x},${y}`] : []));
  console.log(JSON.stringify({ seed: row.seed, outcome: row.outcome, ...(row.outcome === 'timeout' ? { stall, pellets } : { escape }) }));
}
