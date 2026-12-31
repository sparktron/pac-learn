/**
 * Upper-bound check for phase 3: a frozen policy plays full games and may take
 * another move when simulated 16-step capture labels say it is safer.
 * Usage via vite-node: scripts/risk-label-play.ts -- POLICY OUT.json FIRST GAMES MODE [RATE]
 *   none     the policy alone
 *   escape   the policy behind the longest-escape filter (escape depth alone)
 *   lowest   the move with the fewest captures in 8 futures; the policy's own move wins ties
 *   margin   as lowest, only when that move has at most 1 capture and at least 2 fewer
 *   random   another legal move, at probability RATE (control)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { buildLinearAgent, preparePolicyEnv } from '../src/rl/policySchema';
import { codeProvenance, sha256 } from './lib/provenance';
import { captureCounts, leastCaptured } from './lib/riskStates';

const FUTURES = 8;
const [path, out, a, b, mode, c] = process.argv.slice(2);
const [first, games, rate] = [a, b, c].map(Number);
if (!path || !out || ![first, games].every(n => Number.isSafeInteger(n) && n > 0)
  || !['none', 'escape', 'lowest', 'margin', 'random'].includes(mode) || (mode === 'random') !== (rate >= 0 && rate <= 1)) {
  throw Error('Expected POLICY OUT.json FIRST GAMES none|escape|lowest|margin|random [RATE]');
}
const text = readFileSync(path, 'utf8');
const policy = JSON.parse(text);
const loaded = buildLinearAgent(policy, { hyper: policy.hyper });
const { agent } = loaded;
const env = new PacmanEnvironment();
preparePolicyEnv(env, loaded);
const rows = Array.from({ length: games }, (_, i) => {
  const seed = first + i;
  const started = performance.now();
  // Replacement choices draw from their own stream, so the policy's ties match across modes.
  const ties = new SeededRng(seed ^ 0xE0A1), swaps = new SeededRng(seed ^ 0x3C6EF3);
  let changed = 0, firstChange: number | null = null, unavoidable = 0;
  let result, obs = env.reset(seed);
  do {
    const legal = env.getLegalActionIndices();
    const own = agent.actGreedy(obs, mode === 'escape' ? env.getRouteActions('escape') : legal, () => ties.next());
    let action = own;
    if (mode === 'random') {
      const others = legal.filter(x => x !== own);
      if (swaps.next() < rate && others.length) action = others[swaps.int(others.length)];
    } else if (mode === 'lowest' || mode === 'margin') {
      const counts = captureCounts(env, agent, seed, own, FUTURES);
      if (counts) {
        const best = Math.min(...counts.values());
        if (best === FUTURES) unavoidable++;
        if (mode === 'lowest' || (best <= 1 && counts.get(own)! - best >= 2)) action = leastCaptured(agent, obs, counts, own, swaps);
      }
    }
    if (action !== own) { changed++; firstChange ??= env.stepCount; }
    result = env.step(action);
    obs = result.obs;
  } while (!result.done);
  const outcome = result.info.captured ? 'capture' : result.info.pelletsLeft === 0 ? 'clear' : 'timeout';
  return { seed, outcome, steps: result.info.step, left: result.info.pelletsLeft, changed, firstChange, unavoidable, ms: performance.now() - started };
});
writeFileSync(out, JSON.stringify({ policy: path, policySha256: sha256(text), code: codeProvenance(), first, games, mode, rate: rate || null, futures: FUTURES, rows }), { flag: 'wx' });
