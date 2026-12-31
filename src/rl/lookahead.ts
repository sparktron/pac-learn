import { SeededRng } from '../engine/prng';
import type { Action } from '../engine/types';
import { defaultParams, type PacmanEnvironment } from '../env/environment';
import type { LinearQLearningAgent, SerializedLinearPolicy } from './linearQlearning';
import { buildLinearAgent, requirePolicyEnv } from './policySchema';
import { captureFeatures } from './captureFeatures';

export type Head = [number[][], number[], number[], number];
export function score(x: number[], [w, b, v, c]: Head) {
  let z = c;
  for (let h = 0; h < b.length; h++) {
    let a = b[h];
    for (let i = 0; i < x.length; i++) a += x[i] * w[i][h];
    z += Math.max(0, a) * v[h];
  }
  return z;
}

/** The lookahead tools run the default two-ghost classic observation. */
export function loadAgent(policy: SerializedLinearPolicy) {
  const { agent, schema } = buildLinearAgent(policy, { hyper: policy.hyper });
  requirePolicyEnv(schema, defaultParams);
  if (schema.motionFeatures || schema.corridorExitFeature || schema.escapeFeatures) throw new Error('Expected a linear policy with the default features');
  return agent;
}

export const sampleFutures = (rng: SeededRng) =>
  Array.from({ length: 3 }, () => ({ ghost: rng.int(2 ** 32), tie: rng.int(2 ** 32) }));

interface Future { ghost: number; tie: number }
export function search(env: PacmanEnvironment, agent: LinearQLearningAgent, original: Action,
  legal: Action[], futures: Future[], branchFor: (future: Future) => PacmanEnvironment) {
  let calls = 0;
  const outcomes = [original, ...legal.filter(a => a !== original)].map(action => {
    const samples = futures.map(future => {
      const branch = branchFor(future), ties = new SeededRng(future.tie);
      let result = branch.step(action);
      calls++;
      for (let t = 1; t < 8 && !result.done; t++) {
        const a = agent.actGreedy(result.obs, branch.getLegalActionIndices(), () => ties.next(), 'random');
        result = branch.step(a);
        calls++;
      }
      return { survived: Number(!result.info.captured), pellets: env.pelletsLeft - branch.pelletsLeft };
    });
    const survived = samples.reduce((n, s) => n + s.survived, 0);
    const pellets = samples.reduce((n, s) => n + s.pellets, 0);
    // Three eight-move rollouts, single Pac-Man: at most 24 pellets.
    return { action, samples, survived, pellets, value: survived * 25 + pellets };
  });
  const best = outcomes.reduce((a,b) => a.value >= b.value ? a : b);
  return { selected: best.action, outcomes, calls };
}


export function dangerTriggered(env: PacmanEnvironment, obs: ReturnType<PacmanEnvironment['observe']>,
  original: Action, legal: Action[], head: Head): boolean {
  return legal.length > 1 && 1 / (1 + Math.exp(-score(captureFeatures(env, obs, original), head))) >= 0.3;
}

export function correctedDecision(env: PacmanEnvironment, agent: LinearQLearningAgent, head: Head,
  ties: SeededRng, planner: SeededRng) {
  const obs = env.observe(), legal = env.getLegalActionIndices();
  const original = agent.actGreedy(obs, legal, () => ties.next(), 'random');
  const triggered = dangerTriggered(env, obs, original, legal, head);
  const choice = triggered ? search(env, agent, original, legal, sampleFutures(planner), f => env.fork(f.ghost)) : null;
  return { original, selected: choice?.selected ?? original, triggered, calls: choice?.calls ?? 0 };
}
