import { loadAgent, play, type Mode, type Head } from './teacher';
import type { Example } from './imitation';
import type { SerializedLinearPolicy } from '../src/rl/linearQlearning';
import { SeededRng } from '../src/engine/prng';

export interface Input {
  policy: SerializedLinearPolicy; head: Head; mode: Mode; name: string; seed: number;
  student?: { data: Example[]; full: boolean };
}
export function measure({ policy, head, mode, name, seed, student }: Input) {
  const agent = loadAgent(policy), rng = new SeededRng(75621);
  const times = { all: [] as number[], triggered: [] as number[] };
  for (let i = 0; i < 55; i++) {
    play(agent, head, mode, 59000000+i, rng.int(2**32), i < 5 ? undefined : times, student);
  }
  function stats(ms: number[]) {
    ms.sort((a,b) => a-b);
    return { n: ms.length, p50: ms[Math.floor(ms.length*.5)], p95: ms[Math.ceil(ms.length*.95)-1], max: ms[ms.length-1] };
  }
  return { name, seed, all: stats(times.all), triggered: stats(times.triggered) };
}
