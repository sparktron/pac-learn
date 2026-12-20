/**
 * Retrospective Gate 1 diagnosis only. Reads a frozen features policy and
 * its unfiltered planner-panel result. Prints one JSON summary to stdout.
 * Exact forks see the realized RNG stream. No branch chooses a live move.
 * Usage via vite-node: scripts/review-escape-replay.ts -- POLICY MERGED [captures-only]
 */
import { readFileSync } from 'node:fs';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { ESCAPE_FEATURES_PER_ACTION } from '../src/env/escapeRoutes';
import { LinearQLearningAgent, type SerializedLinearPolicy } from '../src/rl/linearQlearning';

type Row = { seed: number; outcome: 'capture' | 'clear' | 'timeout'; steps: number; left: number };
const [path, panel, mode] = process.argv.slice(2);
if (!path || !panel || (mode && mode !== 'captures-only')) throw Error('Expected POLICY MERGED [captures-only]');
const policy: SerializedLinearPolicy = JSON.parse(readFileSync(path, 'utf8'));
const { summary, rows }: { summary: { planner: string; games: number }; rows: Row[] } =
  JSON.parse(readFileSync(panel, 'utf8'));
const env = new PacmanEnvironment();
env.setParams({ escapeFeatures: true });
const agent = new LinearQLearningAgent(policy.hyper, false, false, 'escape', null, true);
if (policy.algorithm !== 'linear-qlearning' || policy.mazeId !== env.params.mazeId || !agent.load(policy, 2)
  || summary.planner !== 'none' || !rows.length || rows.length !== summary.games
  || new Set(rows.map(r => r.seed)).size !== rows.length) throw Error('Expected Gate 1 features policy and unfiltered panel');

const windows = [1, 4, 8, 16].map(ticks => ({ ticks, disagreed: 0, survived: 0 }));
const counts = () => ({ games: 0, withDisagreement: 0, disagreements: 0, steps: 0 });
const outcomes = { clear: counts(), capture: counts(), timeout: counts() };
let finalAlternative = 0;
for (const row of rows) {
  if (mode === 'captures-only' && row.outcome !== 'capture') continue;
  if (!Number.isSafeInteger(row.steps) || row.steps < 1 || row.steps > env.params.maxEpisodeSteps) throw Error('Bad step count');
  const ties = new SeededRng(row.seed ^ 0xE0A1);
  let obs = env.reset(row.seed);
  let disagreements = 0, lastDisagreement = Infinity, lastSurvival = Infinity;
  for (let remaining = row.steps; remaining > 0; remaining--) {
    const legal = env.getLegalActionIndices();
    const action = agent.actGreedy(obs, legal, () => ties.next());
    // Feature 1 marks every action tied for maximum escape depth.
    const rejected = obs.escapeActionFeatures![ESCAPE_FEATURES_PER_ACTION * action + 1] === 0;
    if (rejected) disagreements++;
    if (row.outcome === 'capture' && remaining <= 16) {
      const best = env.getRouteActions('escape');
      if (rejected === best.includes(action)) throw Error('Escape feature and filter disagree');
      if (remaining === 1 && legal.some(a => a !== action && !env.fork().step(a).info.captured)) finalAlternative++;
      if (rejected) {
        lastDisagreement = remaining;
        for (const alternative of best) {
          // Replace one action. Continue the frozen learner with the post-choice
          // tie stream until the original capture tick or earlier termination.
          const branch = env.fork(), branchTies = ties.copy();
          let result = branch.step(alternative);
          for (let i = 1; i < remaining && !result.done; i++) {
            result = branch.step(agent.actGreedy(result.obs, branch.getLegalActionIndices(), () => branchTies.next()));
          }
          if (!result.info.captured) { lastSurvival = remaining; break; }
        }
      }
    }
    const result = env.step(action);
    obs = result.obs;
    const outcome = result.info.captured ? 'capture' : result.info.pelletsLeft === 0 ? 'clear' : 'timeout';
    if (result.done !== (remaining === 1) || (result.done && (row.outcome !== outcome || row.left !== result.info.pelletsLeft))) {
      throw Error(`Replay mismatch on game ${row.seed}`);
    }
  }
  const stats = outcomes[row.outcome];
  stats.games++;
  stats.steps += row.steps;
  stats.disagreements += disagreements;
  if (disagreements) stats.withDisagreement++;
  for (const window of windows) {
    if (lastDisagreement <= window.ticks) window.disagreed++;
    if (lastSurvival <= window.ticks) window.survived++;
  }
}
console.log(JSON.stringify({ path, panel, mode: mode ?? 'all', outcomes, finalAlternative, windows }));
