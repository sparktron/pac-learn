import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { captureFeatures } from './capture-features';
import { loadAgent, search, sampleFutures, score, play } from './teacher';
import { board, studentAction, type Example } from './imitation';
const [task, p, out] = process.argv.slice(2);
if (!['collect','screen','confirm'].includes(task) || !out) throw new Error('dagger-bench collect|screen|confirm POLICY_SEED OUTPUT');
mkdirSync(out,{recursive:true});
const read = (f: string) => JSON.parse(readFileSync(f,'utf8'));
const agent = loadAgent(read(`bench-out/2026-12-04-plateau/${p === '7' ? '' : p+'-'}102958/policy-latest.json`));
const head = read(`bench-out/2026-12-05-action-spatial/model-${p}.json`).runs.spatial[0].parameters;
function collect(round: number, previous: Example[], dagger: boolean) {
  const env = new PacmanEnvironment(), schedule = new SeededRng(88763 + round);
  const labels: Example[] = [];
  let live = 0, branches = 0, games = 0, divergences = 0;
  const start = performance.now();
  while (labels.length < 128) {
    const seed = (55+round)*1000000 + games++;
    env.reset(seed);
    const tie = new SeededRng(seed ^ 0xE0A1), planner = new SeededRng(schedule.int(2**32));
    for (;;) {
      const obs = env.observe(), legal = env.getLegalActionIndices();
      const original = agent.actGreedy(obs, legal, () => tie.next(), 'random');
      let action = original;
      if (legal.length > 1 && 1/(1+Math.exp(-score(captureFeatures(env,obs,original), head))) >= 0.3) {
        const choice = search(env,agent,original,legal,sampleFutures(planner), f => env.fork(f.ghost));
        const sorted = choice.outcomes.map(o => o.value).sort((a,b) => b-a);
        labels.push({ seed, step: env.stepCount, original, selected: choice.selected, board: board(env),
          tied: choice.outcomes.filter(o => o.value === sorted[0]).map(o => o.action), margin: sorted[0]-sorted[1],
          outcomes: choice.outcomes.map(o => ({ ...o, local: captureFeatures(env,obs,o.action) })) });
        branches += choice.calls;
        action = dagger && round > 0 ? studentAction(previous,false,env,obs,original,legal) : choice.selected;
        divergences += Number(action !== choice.selected);
      }
      live++;
      if (env.step(action).done || labels.length === 128) break;
    }
  }
  return { labels, cost: { round, live, branches, games, divergences, ms: performance.now()-start } };
}
let shared: ReturnType<typeof collect> | undefined;
for (const arm of ['teacher','dagger']) {
  const file = `${out}/labels-${p}-${arm}.json`;
  if (task === 'collect') {
    const data: Example[] = [], costs = [];
    for (let round = 0; round < 3; round++) {
      const block = round === 0 && shared ? shared : collect(round,data,arm === 'dagger');
      if (round === 0) shared = block;
      data.push(...block.labels); costs.push(block.cost);
    }
    writeFileSync(file,JSON.stringify({data,costs}));
  } else {
    const { data } = read(file);
    for (const full of [false,true]) {
      const rng = new SeededRng(task === 'screen' ? 124633 : 876215);
      const rows = Array.from({length:200}, (_,i) => play(agent,head,'corrected',
        ((task === 'screen' ? 51 : 61)+Math.floor(i/50))*1000000+i%50,rng.int(2**32),undefined,{data,full}));
      writeFileSync(`${out}/${task}-${p}-${arm}-${full ? 'board' : 'local'}.json`,JSON.stringify(rows));
    }
  }
}
