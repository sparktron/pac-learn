import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { type LinearQLearningAgent } from '../src/rl/linearQlearning';
import { studentAction, type Example } from './imitation';

import { dangerTriggered, correctedDecision, search, type Head } from '../src/rl/lookahead';
export { loadAgent, score, search, sampleFutures, type Head } from '../src/rl/lookahead';
export type Mode = 'baseline' | 'replay' | 'offset' | 'corrected';
export function play(agent: LinearQLearningAgent, head: Head, mode: Mode, seed: number, plannerSeed: number,
  latency?: { all: number[]; triggered: number[] }, student?: { data: Example[]; full: boolean }, onAction?: (action: Action) => void) {
  const env = new PacmanEnvironment(), replay = new PacmanEnvironment();
  const ties = new SeededRng(seed ^ 0xE0A1), planner = new SeededRng(plannerSeed);
  env.reset(seed);
  const history: Action[] = [];
  let prefix = 0, branches = 0, queries = 0, changes = 0, actionHash = 0, result;
  const started = performance.now();
  do {
    const tick = latency ? performance.now() : 0;
    if (mode === 'corrected' && !student) {
      const d = correctedDecision(env, agent, head, ties, planner);
      if (latency) {
        const ms = performance.now() - tick;
        latency.all.push(ms);
        if (d.triggered) latency.triggered.push(ms);
      }
      queries += Number(d.triggered);
      branches += d.calls;
      changes += Number(d.selected !== d.original);
      actionHash = (Math.imul(actionHash, 31) + d.selected + 1) >>> 0;
      onAction?.(d.selected);
      result = env.step(d.selected);
      continue;
    }
    const obs = env.observe(), legal = env.getLegalActionIndices();
    const original = agent.actGreedy(obs, legal, () => ties.next(), 'random');
    let selected = original;
    const triggered = mode !== 'baseline' && dangerTriggered(env, obs, original, legal, head);
    if (triggered && student) {
      selected = studentAction(student.data, student.full, env, obs, original, legal);
    } else if (triggered) {
      queries++;
      const futures = [1, 17, 53].map(offset => ({ ghost: offset, tie: seed ^ (history.length * 2654435761) ^ offset }));
      const choice = search(env, agent, original, legal, futures, future => {
        const b = mode === 'replay' ? replay : env.fork();
        if (mode === 'replay') {
          b.reset(seed);
          for (const a of history) b.step(a);
          prefix += history.length;
          if (JSON.stringify(b.observe()) !== JSON.stringify(obs) || b.pelletsLeft !== env.pelletsLeft)
            throw new Error('legacy replay diverged');
        }
        for (let n = 0; n < future.ghost; n++) b.nextRand();
        return b;
      });
      selected = choice.selected;
      branches += choice.calls;
    }
    if (latency) {
      const ms = performance.now() - tick;
      latency.all.push(ms);
      if (triggered) latency.triggered.push(ms);
    }
    if (selected !== original) changes++;
    history.push(selected);
    actionHash = (Math.imul(actionHash, 31) + selected + 1) >>> 0;
    onAction?.(selected);
    result = env.step(selected);
  } while (!result.done);
  return { seed, won: env.pelletsLeft === 0, left: env.pelletsLeft, captured: result.info.captured,
    live: env.stepCount, branches, prefix, queries, changes, actionHash, ms: performance.now() - started };
}
