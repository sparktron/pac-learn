import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PacmanEnvironment } from '../src/env/environment';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { captureFeatures } from './capture-features';
import { board, studentAction, type Example } from './imitation';
import { loadAgent, play, search, sampleFutures, score } from './teacher';

const [task, policy, out] = process.argv.slice(2);
if (!['collect','screen','confirm'].includes(task) || !['7','11'].includes(policy) || !out)
  throw new Error('disagreement-study collect|screen|confirm 7|11 OUTPUT');
mkdirSync(out,{recursive:true});
const read = (f: string) => JSON.parse(readFileSync(f,'utf8'));
const agent = loadAgent(read(`bench-out/2026-12-04-plateau/${policy === '7' ? '' : '11-'}102958/policy-latest.json`));
const head = read(`bench-out/2026-12-05-action-spatial/model-${policy}.json`).runs.spatial[0].parameters;
const old: Example[] = read(`bench-out/2026-12-06-policy/labels-${policy}-dagger.json`).data;
const filename = `${out}/fit-${policy}.json`;
function decision(env: PacmanEnvironment, tie: SeededRng) {
  const obs = env.observe(), legal = env.getLegalActionIndices();
  const original = agent.actGreedy(obs,legal,() => tie.next(),'random');
  const gated = legal.length>1 && 1/(1+Math.exp(-score(captureFeatures(env,obs,original),head))) >= .3;
  const student = gated ? studentAction(old,true,env,obs,original,legal) : original;
  return {obs,legal,original,gated,student};
}
if (task === 'collect') {
  const planner = new SeededRng(512986), rollout = new SeededRng(961243);
  const labels: Example[] = [], audit = [];
  let queries=0, live=0, shortSteps=0, terminalSteps=0, games=0;
  const started = performance.now();
  while (queries<256) {
    const env = new PacmanEnvironment(), seed = 71000000+games++, tie = new SeededRng(seed^0xE0A1);
    env.reset(seed);
    for (;;) {
      const {obs,legal,original,gated,student} = decision(env,tie);
      if (gated) {
        queries++;
        const teacher = search(env,agent,original,legal,sampleFutures(planner),f=>env.fork(f.ghost));
        shortSteps += teacher.calls;
        if (teacher.selected !== student) {
          const futures = Array.from({length:8},()=>({ghost:rollout.int(2**32),tie:rollout.int(2**32)}));
          const outcomes = [student,...legal.filter(a=>a!==student)].map(action=>{
            const trials = futures.map(f=>{
              const b=env.fork(f.ghost), ties=new SeededRng(f.tie);
              let r=b.step(action); terminalSteps++;
              while (!r.done) { r=b.step(decision(b,ties).student); terminalSteps++; }
              return {won:Number(b.pelletsLeft===0), captured:r.info.captured, pellets:env.pelletsLeft-b.pelletsLeft};
            });
            return {action, trials, value:trials.reduce((n,t)=>n+t.won,0), local:captureFeatures(env,obs,action)};
          });
          // studentAction consumes only the action, local features and value.
          const best=Math.max(...outcomes.map(o=>o.value));
          const tied=outcomes.filter(o=>o.value===best).map(o=>o.action);
          const sorted=outcomes.map(o=>o.value).sort((a,b)=>b-a);
          const rows=outcomes.map(o=>({...o, samples:o.trials.map(t=>({survived:Number(!t.captured),pellets:t.pellets})),
            survived:o.trials.filter(t=>!t.captured).length,pellets:o.trials.reduce((n,t)=>n+t.pellets,0)}));
          labels.push({seed,step:env.stepCount,original:student,selected:tied[0],board:board(env),margin:best-sorted[1],tied,outcomes:rows});
          audit.push({seed,step:env.stepCount,original,student,teacher:teacher.selected,futures});
        }
      }
      live++;
      if (env.step(student).done || queries===256) break;
    }
  }
  writeFileSync(filename,JSON.stringify({labels,audit,queries,games,live,shortSteps,terminalSteps,ms:performance.now()-started}));
} else {
  const labels: Example[]=read(filename).labels;
  const schedule=new SeededRng(task==='screen'?246701:473982);
  const rows=[];
  for (let i=0;i<200;i++) {
    const seed=((task==='screen'?72:76)+Math.floor(i/50))*1000000+i%50;
    const plannerSeed=schedule.int(2**32);
    const env=new PacmanEnvironment(),tie=new SeededRng(seed^0xE0A1);
    env.reset(seed);
    let changes=0;
    for (;;) {
      const d=decision(env,tie);
      const action:Action=d.gated ? studentAction(labels,true,env,d.obs,d.student,d.legal) : d.student;
      changes+=Number(action!==d.student);
      if(env.step(action).done)break;
    }
    const baseline=play(agent,head,'baseline',seed,plannerSeed);
    const teacher=play(agent,head,'corrected',seed,plannerSeed);
    const student=play(agent,head,'corrected',seed,plannerSeed,undefined,{data:old,full:true});
    rows.push({seed,baseline:baseline.won,teacher:teacher.won,student:student.won,updated:env.pelletsLeft===0,changes,steps:env.stepCount});
  }
  writeFileSync(`${out}/${task}-${policy}.json`,JSON.stringify(rows));
}
