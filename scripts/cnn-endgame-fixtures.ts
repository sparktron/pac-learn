/** Build a bank of reproducible late-game positions from actual teacher play. */
import { writeFileSync } from 'node:fs';
import { type Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { FrozenLookaheadPlayer, incompatibleLookahead } from '../src/rl/frozenPlayer';

const [output, seedBaseRaw, countRaw] = process.argv.slice(2);
const seedBase = Number(seedBaseRaw);
const count = Number(countRaw);
if (!output || !Number.isSafeInteger(seedBase) || seedBase < 1
    || !Number.isInteger(count) || count < 1 || count > 100) {
  throw new Error('Usage: cnn-endgame-fixtures.ts OUTPUT SEED_BASE GAMES_PER_GROUP (1 to 100)');
}

const env = new PacmanEnvironment();
const unsupported = incompatibleLookahead(env.params);
if (unsupported.length) throw new Error(`Unsupported teacher environment: ${unsupported.join(', ')}`);

let steps = 0;
let searchSteps = 0;
const start = performance.now();

function collect(firstSeed: number, remaining: number, keepFinishes = false) {
  const fixtures: {
    seed: number; remaining: number; actions: Action[]; teacherOutcome: 'clear' | 'capture' | 'timeout';
    finish?: Action[];
    movesTo10?: number;
  }[] = [];
  let attempts = 0;
  while (fixtures.length < count && attempts < count * 8) {
    const seed = firstSeed + attempts++;
    env.reset(seed);
    const player = new FrozenLookaheadPlayer(seed ^ 0x541c, seed ^ 0x32ed);
    const actions: Action[] = [];
    const finish: Action[] = [];
    let movesTo10: number | undefined;
    let prefix: Action[] | undefined;
    for (;;) {
      const { selected: action, calls } = player.decide(env);
      searchSteps += calls;
      const turn = env.step(action);
      steps++;
      if (!prefix) actions.push(action);
      else if (keepFinishes) finish.push(action);
      if (prefix && keepFinishes && remaining === 30 && !turn.done && turn.info.pelletsLeft === 10) {
        movesTo10 ??= finish.length;
      }
      if (turn.done) {
        if (prefix) {
          const teacherOutcome = turn.info.pelletsLeft === 0 ? 'clear' : turn.info.captured ? 'capture' : 'timeout';
          fixtures.push({
            seed, remaining, actions: prefix, teacherOutcome,
            finish: keepFinishes && teacherOutcome === 'clear' ? finish : undefined,
            movesTo10: teacherOutcome === 'clear' ? movesTo10 : undefined,
          });
        }
        break;
      }
      if (!prefix && turn.info.pelletsLeft === remaining) prefix = actions;
    }
  }
  if (fixtures.length !== count) throw new Error(`Only found ${fixtures.length}/${count} states at ${remaining} pellets`);
  return { firstSeed, attempts, fixtures };
}

const groups = {
  train30: collect(seedBase, 30, true),
  train10: collect(seedBase + 10_000, 10, true),
  eval30: collect(seedBase + 20_000, 30),
  eval10: collect(seedBase + 30_000, 10),
};
writeFileSync(output, JSON.stringify({
  groups, steps, searchSteps, wallSeconds: (performance.now() - start) / 1000,
}, null, 2));
console.log(`[endgame-fixtures] ${count} fixtures per group, ${steps} live simulator steps`);
