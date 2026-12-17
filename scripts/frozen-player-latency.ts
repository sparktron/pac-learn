// Measures the exact browser-facing player, without DOM or rendering.
import { FrozenLookaheadPlayer } from '../src/rl/frozenPlayer';
import { PacmanEnvironment } from '../src/env/environment';
import { SeededRng } from '../src/engine/prng';

const planner = new SeededRng(75621);
const all: number[] = [], triggered: number[] = [];
let changes = 0;
for (let i = 0; i < 55; i++) {
  const seed = 59000000 + i;
  const env = new PacmanEnvironment();
  env.reset(seed);
  const player = new FrozenLookaheadPlayer(seed ^ 0xE0A1, planner.int(2 ** 32));
  let result;
  do {
    const start = performance.now();
    const d = player.decide(env);
    const ms = performance.now() - start;
    if (i >= 5) {
      all.push(ms);
      if (d.triggered) triggered.push(ms);
      changes += Number(d.selected !== d.original);
    }
    result = env.step(d.selected);
  } while (!result.done);
}
function stats(samples: number[]) {
  const ms = samples.sort((a, b) => a - b);
  return { n: ms.length, p95: ms[Math.ceil(ms.length * 0.95) - 1], max: ms[ms.length - 1] };
}
console.log(JSON.stringify({ runtime: process.version, all: stats(all), triggered: stats(triggered), changes }));
