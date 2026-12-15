// Offline greedy-return and capture diagnostic. Never updates checkpoint weights.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CnnDqnAgent, CNN_GRID_HEIGHT, CNN_GRID_WIDTH, parseCnnObservation } from '../src/rl/cnnDqn';
import { tf } from '../src/rl/tfRuntime';
import { initializeBenchBackend } from './tensor-backend';
import { PacmanEnvironment } from '../src/env/environment';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';
import { DEFAULT_REWARD, REWARD_PRESETS, type RewardConfig } from '../src/rl/rewardPresets';

await initializeBenchBackend('cpu');
const dirs = process.argv.slice(2);
if (!dirs.length) throw new Error('Pass checkpoint directories');
const mean = (xs: number[]) => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;
const panel = Array.from({length:24}, (_,i)=>6000000+i);
const horizon = 4;
for (const dir of dirs) {
  const summary = JSON.parse(readFileSync(join(dir,'summary.json'),'utf8'));
  // Q-values estimate returns under the reward they were trained on, so the
  // replay must use it too. Older summaries recorded only the preset name.
  const preset: string = summary.config.preset ?? 'default';
  const trainingReward: RewardConfig | undefined = summary.config.trainingReward
    ?? (Object.prototype.hasOwnProperty.call(REWARD_PRESETS, preset) ? REWARD_PRESETS[preset] : undefined);
  if (!trainingReward) throw new Error(`${dir}: no trainingReward and unknown preset '${preset}'`);
  const reward = { ...DEFAULT_REWARD, ...trainingReward };
  const agent = new CnnDqnAgent({...summary.config.hyper,epsilon:0}, parseCnnObservation(summary.config.observation ?? 'legacy'));
  const checkpoint = readFileSync(join(dir,'online.f32'));
  const values = new Float32Array(checkpoint.buffer.slice(checkpoint.byteOffset,checkpoint.byteOffset+checkpoint.byteLength));
  let offset = 0;
  const weights = agent.online.getWeights().map(w=>{
    const data = values.slice(offset,offset+w.size); offset += w.size;
    if(data.length!==w.size || data.some(v=>!Number.isFinite(v))) throw new Error('invalid checkpoint');
    return tf.tensor(data,w.shape);
  });
  if(offset!==values.length) throw new Error('checkpoint length mismatch');
  agent.online.setWeights(weights);
  weights.forEach(w=>w.dispose());
  const choose = (env: PacmanEnvironment) => {
    const state = agent.encode(env);
    const q = tf.tidy(()=>Array.from((agent.online.predict(tf.tensor4d(state.data,[1,CNN_GRID_HEIGHT,CNN_GRID_WIDTH,agent.inputPlanes])) as tf.Tensor).dataSync()));
    const legal = env.getLegalActionIndices();
    const action = legal.reduce((best,a)=>q[a]>q[best]?a:best);
    return {q,legal,action};
  };
  const episodes = [];
  const buckets: Record<string,{q:number;g:number}[]> = {'terminal':[], '1-4 before terminal':[], '5-19 before terminal':[], '20+ before terminal':[]};
  for(const seed of panel){
    const env = new PacmanEnvironment();
    env.setParams({mazeId:'pacman-classic',numGhosts:2,maxEpisodeSteps:summary.config.maxSteps,reward});
    env.reset(seed);
    const planner = new SeededRng(seed ^ 0x5a17);
    const trace = [];
    let result;
    let capture;
    do {
      const {q,legal,action} = choose(env);
      const before = env.fork();
      const pos = {...env.getPacmen()[0].pos};
      result = env.step(action);
      trace.push({action,q:q[action],reward:result.reward,pos});
      if(result.done && result.info.captured){
        const seeds = Array.from({length:3},()=>Math.floor(planner.next()*0x100000000));
        const rollout = (a:Action, sampledSeed?:number) => {
          const branch = before.fork(sampledSeed);
          let next = branch.step(a);
          let steps = 1;
          const immediateCapture = next.info.captured;
          while(!next.done && steps<horizon){
            next = branch.step(choose(branch).action); steps++;
          }
          return {immediateCapture,survived:!next.info.captured,steps};
        };
        const alternatives = legal.map(a=>({action:a,q:q[a],exact:rollout(a),sampled:seeds.map(s=>rollout(a,s))}));
        if(!alternatives.find(a=>a.action===action)?.exact.immediateCapture) throw new Error('exact fork failed to reproduce capture');
        capture = {pos,ghosts:before.ghosts.map(g=>({pos:g.pos,dir:g.lastDir,edibleTimer:g.edibleTimer})),action,alternatives};
      }
    } while(!result.done);
    let g=0;
    const calibrated = trace.map(t=>({...t,g:0}));
    for(let i=trace.length-1;i>=0;i--){
      g=trace[i].reward+summary.config.hyper.gamma*g;
      calibrated[i].g=g;
      const remaining=trace.length-1-i;
      buckets[remaining===0?'terminal':remaining<5?'1-4 before terminal':remaining<20?'5-19 before terminal':'20+ before terminal'].push({q:trace[i].q,g});
    }
    episodes.push({seed,score:result.info.score,pelletsLeft:result.info.pelletsLeft,length:trace.length,captured:result.info.captured,capture,trace:calibrated});
  }
  const captures=episodes.flatMap(e=>e.capture?[e.capture]:[]);
  const better = (c:typeof captures[number], sampled:boolean) => {
    const chosen=c.alternatives.find(a=>a.action===c.action)!;
    return c.alternatives.some(a=>sampled ? a.sampled.filter(s=>s.survived).length>chosen.sampled.filter(s=>s.survived).length : a.exact.survived);
  };
  const metrics={
    episodes:episodes.length,wins:episodes.filter(e=>e.pelletsLeft===0).length,captures:captures.length,timeouts:episodes.filter(e=>!e.captured&&e.pelletsLeft>0).length,
    meanScore:mean(episodes.map(e=>e.score)),meanLength:mean(episodes.map(e=>e.length)),
    initialQ:mean(episodes.map(e=>e.trace[0].q)),initialReturn:mean(episodes.map(e=>e.trace[0].g)),
    immediateAlternative:captures.filter(c=>c.alternatives.some(a=>!a.exact.immediateCapture)).length,
    exactFourMoveAlternative:captures.filter(c=>better(c,false)).length,
    sampledFourMoveBetter:captures.filter(c=>better(c,true)).length,
    captureTiles:Object.fromEntries([...new Set(captures.map(c=>c.pos.x+','+c.pos.y))].map(k=>[k,captures.filter(c=>c.pos.x+','+c.pos.y===k).length])),
    calibration:Object.fromEntries(Object.entries(buckets).map(([k,v])=>[k,{n:v.length,q:mean(v.map(t=>t.q)),return:mean(v.map(t=>t.g)),bias:mean(v.map(t=>t.q-t.g)),mae:mean(v.map(t=>Math.abs(t.q-t.g)))}]))
  };
  writeFileSync(join(dir,'calibration-cpu.json'),JSON.stringify({panel,horizon,gamma:summary.config.hyper.gamma,metrics,episodes},null,2));
  console.log(dir,JSON.stringify(metrics,null,2));
  agent.dispose();
}
