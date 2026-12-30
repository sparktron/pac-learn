// Frozen development replay. Optional arguments are unfiltered Gate 1 policies.
// Emit one JSON row per game so comparisons can be paired by game seed.
import { readFileSync } from 'node:fs';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import type { GhostAIType } from '../src/ghosts/ghostAi';
import { LinearQLearningAgent, type SerializedLinearPolicy } from '../src/rl/linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from '../src/rl/hyperDefaults';
import { effectiveActions, policyActions } from '../src/rl/trainingController';

const bundle = 'policies/linear-endgame-seed31.json';
function replay(policy: string, opponent: GhostAIType, assisted: boolean) {
  const env = new PacmanEnvironment();
  const data: SerializedLinearPolicy = JSON.parse(readFileSync(policy === 'zero' ? bundle : policy, 'utf8'));
  const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, undefined, data.escapeFeatures);
  if (data.mazeId !== env.params.mazeId || !agent.load(data, env.params.numGhosts)) {
    throw new Error('Incompatible Classic policy: ' + policy);
  }
  if (policy === 'zero') agent.w.fill(0); // every move ties, use seeded uniform choice
  if (!assisted) agent.playActions = 'none';
  env.setParams({ ghostAIType: opponent, escapeFeatures: agent.escapeFeatures });
  const play = effectiveActions(env, agent, 'play');
  if (play !== agent.playActions) throw new Error('Unexpected planner fallback');
  for (let seed = 153000000; seed < 153000100; seed++) {
    const rng = new SeededRng(seed ^ 0xE0A1);
    let obs = env.reset(seed);
    let forced = 0, filtered = 0, expiry = 0;
    while (true) {
      const legal = env.getLegalActionIndices();
      const moves = policyActions(env, agent, 'play');
      if (moves.length < legal.length) {
        filtered++;
        if (moves.length === 1) forced++;
      }
      const expiring = env.ghosts.some(g => !g.inBox && !g.releaseDelay && g.edibleTimer === 1);
      if (expiring) expiry++;
      const action = agent.actGreedy(obs, moves, () => rng.next());
      const { outcome, info, obs: next } = env.step(action);
      if (outcome !== null) {
        console.log(JSON.stringify({ policy, opponent, play, seed, outcome, steps: info.step,
          left: info.pelletsLeft, forced, filtered, expiry, expiring }));
        break;
      }
      obs = next;
    }
  }
}

const paths = process.argv.slice(2);
if (paths.length === 1 && paths[0] === 'zero') {
  replay('zero', 'classic', false);
  replay('zero', 'classic', true);
} else {
  for (const policy of [bundle, ...paths]) {
    for (const opponent of ['classic', 'heatmap', 'hybrid'] as const) replay(policy, opponent, false);
  }
  replay(bundle, 'classic', true);
}
