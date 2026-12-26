import type { SeededRng } from '../engine/prng';
import type { Action } from '../engine/types';
import type { Observation } from '../env/observation';
import { extractFeatures, type LinearQLearningAgent } from './linearQlearning';

export interface Vote {
  action: Action;
  /** Members that chose `action`. */
  votes: number;
  /** True when another action had as many votes and the list order decided. */
  tied: boolean;
}

/**
 * Majority vote over linear policies that read the same features. Each member
 * votes for its own greedy action, with its own tie stream, exactly as it would
 * play alone; the features of each candidate are computed once for all members.
 *
 * Fixed tie rule: among actions with equally many votes, the one chosen by the
 * earliest member in the list wins.
 */
export function voteGreedy(agents: readonly LinearQLearningAgent[], obs: Observation, legal: readonly Action[],
  ties: readonly SeededRng[]): Vote {
  const [first] = agents;
  if (!first || legal.length === 0) throw new Error('A vote needs at least one policy and one action');
  if (agents.some(a => a.corridorExitFeature !== first.corridorExitFeature || a.escapeFeatures !== first.escapeFeatures)) {
    throw new Error('Voting policies must read the same features');
  }
  const features = legal.map(action => extractFeatures(obs, action, first.corridorExitFeature, first.escapeFeatures));
  const choices = agents.map((agent, member) => {
    let best: Action[] = [];
    let bestValue = -Infinity;
    legal.forEach((action, i) => {
      const f = features[i];
      let q = 0;
      for (let k = 0; k < f.length; k++) q += agent.w[k] * f[k];
      if (q > bestValue) { bestValue = q; best = [action]; } else if (q === bestValue) best.push(action);
    });
    return best.length === 1 ? best[0] : best[Math.floor(ties[member].next() * best.length)];
  });
  const count = (action: Action): number => choices.filter(choice => choice === action).length;
  const votes = Math.max(...choices.map(count));
  const winners = choices.filter(choice => count(choice) === votes);
  return { action: winners[0], votes, tied: winners.some(choice => choice !== winners[0]) };
}
