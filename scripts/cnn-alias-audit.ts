// Read-only natural observation alias audit, on new game seeds.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { CnnDqnAgent, encodeCnnState, CNN_GRID_HEIGHT, CNN_GRID_WIDTH, parseCnnObservation } from '../src/rl/cnnDqn';
import { tf } from '../src/rl/tfRuntime';
import { initializeBenchBackend } from './tensor-backend';
import { PacmanEnvironment } from '../src/env/environment';
import { SeededRng } from '../src/engine/prng';
import type { Action } from '../src/engine/types';

await initializeBenchBackend('cpu');
const dirs = process.argv.slice(2);
if (!dirs.length) throw new Error('Pass checkpoint directories');
const panel = Array.from({length:24},(_,i)=>7000000+i);
const hash = (state: ReturnType<typeof encodeCnnState>) => createHash('sha256').update(Buffer.from(state.data.buffer)).digest('hex');
const hidden = (env: PacmanEnvironment) => ({
  heading: env.ghosts.map(g=>g.lastDir),
  identity: env.ghosts.map(g=>[g.id,g.pos.x,g.pos.y]),
  timers: env.ghosts.map(g=>[g.edibleTimer,g.releaseDelay,g.inBox]),
  pendingReverse: env.ghosts.map(g=>g.pendingReverse),
  previous: env.observe().lastAction,
  pacHeading: env.getPacLastDir(),
  scatter: env.isScatterPhase(),
  combo: env.getPacmen()[0].ghostsEatenCombo,
  step: env.stepCount,
});
type Hidden = ReturnType<typeof hidden>;
type Snapshot = {env:PacmanEnvironment; hidden:Hidden; seed:number; action:Action};
const differences = (a:Hidden,b:Hidden) => (Object.keys(a) as (keyof Hidden)[]).filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));
for(const dir of dirs){
  const summary=JSON.parse(readFileSync(join(dir,'summary.json'),'utf8'));
  const agent=new CnnDqnAgent({...summary.config.hyper,epsilon:0}, parseCnnObservation(summary.config.observation ?? 'legacy'));
  const raw=readFileSync(join(dir,'online.f32'));
  const values=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
  let offset=0;
  const weights=agent.online.getWeights().map(w=>{
    const data=values.slice(offset,offset+w.size); offset+=w.size;
    if(data.length!==w.size||data.some(v=>!Number.isFinite(v))) throw new Error('invalid weights');
    return tf.tensor(data,w.shape);
  });
  if(offset!==values.length) throw new Error('weight size mismatch');
  agent.online.setWeights(weights); weights.forEach(w=>w.dispose());
  const cache=new Map<string,Action>();
  const greedy=(env:PacmanEnvironment,state=agent.encode(env))=>{
    const key=hash(state);
    const cached=cache.get(key);
    if(cached!==undefined) return cached;
    const q=tf.tidy(()=>Array.from((agent.online.predict(tf.tensor4d(state.data,[1,CNN_GRID_HEIGHT,CNN_GRID_WIDTH,agent.inputPlanes])) as tf.Tensor).dataSync()));
    const action=env.getLegalActionIndices().reduce((best,a)=>q[a]>q[best]?a:best);
    cache.set(key,action); return action;
  };
  const groups=new Map<string,{first:Snapshot; count:number; paired:boolean; differing:boolean}>();
  const pairs:Array<{key:string;a:Snapshot;b:Snapshot;fields:(keyof Hidden)[]}>= [];
  let visits=0, repeated=0, differentVisits=0;
  for(const seed of panel){
    const env=new PacmanEnvironment();
    env.setParams({mazeId:'pacman-classic',numGhosts:2,maxEpisodeSteps:summary.config.maxSteps});
    env.reset(seed);
    let done=false;
    while(!done){
      const state=agent.encode(env), key=hash(state), action=greedy(env,state);
      const h=hidden(env); visits++;
      const group=groups.get(key);
      if(!group){
        groups.set(key,{first:{env:env.fork(),hidden:h,seed,action},count:1,paired:false,differing:false});
      } else {
        repeated++; group.count++;
        const fields=differences(group.first.hidden,h);
        if(fields.length){
          differentVisits++; group.differing=true;
          // Ignore pairs differing only by time index: focus on omitted observable dynamics.
          if(!group.paired && fields.some(f=>f!=='step')){
            if(group.first.action!==action) throw new Error('equal observation differs in greedy action');
            group.paired=true; pairs.push({key,a:group.first,b:{env:env.fork(),hidden:h,seed,action},fields});
          }
        }
      }
      done=env.step(action).done;
    }
  }
  const planner=new SeededRng(0x712e);
  type Outcome = {reward:number; capture:boolean; next:string; capture4:boolean};
  type Compared = {action:Action;a:Outcome[];b:Outcome[];rewardDiff:boolean;nextDiff:boolean;captureDiff:boolean;capture4Diff:boolean;riskGap:number};
  const audit:Array<{key:string;a:{seed:number;hidden:Hidden};b:{seed:number;hidden:Hidden};fields:(keyof Hidden)[];greedy:Action;outcomes:Compared[]}>=[];
  console.log(dir, 'trajectory visits',visits,'pairs',pairs.length);
  for(const pair of pairs){
    const seeds=Array.from({length:8},()=>planner.int(0x100000000));
    const legal=pair.a.env.getLegalActionIndices();
    if(JSON.stringify(legal)!==JSON.stringify(pair.b.env.getLegalActionIndices())) throw new Error('different legal actions for same board');
    const rollout=(snap:Snapshot,action:Action,seed:number)=>{
      const env=snap.env.fork(seed);
      let result=env.step(action);
      const reward=result.reward, capture=result.info.captured, next=hash(agent.encode(env));
      for(let i=1;i<4&&!result.done;i++) result=env.step(greedy(env));
      return {reward,capture,next,capture4:result.info.captured};
    };
    const outcomes=legal.map(action=>{
      const a=seeds.map(seed=>rollout(pair.a,action,seed));
      const b=seeds.map(seed=>rollout(pair.b,action,seed));
      const rate=(x:typeof a,k:'capture'|'capture4')=>x.filter(r=>r[k]).length/x.length;
      return {action,a,b,rewardDiff:a.some((r,i)=>Math.abs(r.reward-b[i].reward)>1e-8),nextDiff:a.some((r,i)=>r.next!==b[i].next),captureDiff:a.some((r,i)=>r.capture!==b[i].capture),capture4Diff:a.some((r,i)=>r.capture4!==b[i].capture4),riskGap:Math.abs(rate(a,'capture4')-rate(b,'capture4'))};
    });
    audit.push({key:pair.key,a:{seed:pair.a.seed,hidden:pair.a.hidden},b:{seed:pair.b.seed,hidden:pair.b.hidden},fields:pair.fields,greedy:pair.a.action,outcomes});
  }
  const any=(key:'rewardDiff'|'nextDiff'|'captureDiff'|'capture4Diff')=>audit.filter(p=>p.outcomes.some(o=>o[key])).length;
  const fieldCounts=Object.fromEntries((Object.keys(pairs[0]?.a.hidden ?? {}) as (keyof Hidden)[]).map(k=>[k,audit.filter(p=>p.fields.includes(k)).length]));
  const metrics={visits,unique:groups.size,repeated,differentVisits,groupsWithHiddenDifferences:[...groups.values()].filter(g=>g.differing).length,pairs:audit.length,fieldCounts,rewardDiff:any('rewardDiff'),nextDiff:any('nextDiff'),captureDiff:any('captureDiff'),capture4Diff:any('capture4Diff'),riskGapAtLeastHalf:audit.filter(p=>p.outcomes.some(o=>o.riskGap>=0.5)).length,greedyCapture4Diff:audit.filter(p=>p.outcomes.some(o=>o.action===p.greedy&&o.capture4Diff)).length};
  writeFileSync(join(dir,'alias-audit-cpu.json'),JSON.stringify({panel,samples:8,horizon:4,metrics,audit},null,2));
  console.log(dir,JSON.stringify(metrics,null,2));
  agent.dispose();
}
