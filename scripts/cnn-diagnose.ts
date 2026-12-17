// Read-only checkpoint diagnostic; no training state or production defaults changed.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CnnDqnAgent, encodeCnnState, CNN_GRID_HEIGHT, CNN_GRID_WIDTH, parseCnnObservation } from '../src/rl/cnnDqn';
import { tf } from '../src/rl/tfRuntime';
import { initializeBenchBackend } from './tensor-backend';
import { PacmanEnvironment } from '../src/env/environment';
import { SeededRng } from '../src/engine/prng';
import { reverseAction, toAction, type Action } from '../src/engine/types';

const dir = process.argv[2] ?? 'bench-out/gpu-7-1m';
const backend = process.argv[3] ?? 'cpu';
await initializeBenchBackend(backend);
const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
const agent = new CnnDqnAgent({ ...summary.config.hyper, epsilon: 0 }, parseCnnObservation(summary.config.observation ?? 'legacy'));
const checkpoint = readFileSync(join(dir, 'online.f32'));
const values = new Float32Array(checkpoint.buffer.slice(checkpoint.byteOffset, checkpoint.byteOffset + checkpoint.byteLength));
const initial = agent.online.getWeights();
let offset = 0;
const loaded = initial.map(w => {
  const data = values.slice(offset, offset + w.size);
  offset += w.size;
  if (data.some(v => !Number.isFinite(v))) throw new Error('nonfinite checkpoint');
  return tf.tensor(data, w.shape);
});
if (offset !== values.length) throw new Error('checkpoint length mismatch');
const stats = (xs: number[]) => ({ min: Math.min(...xs), max: Math.max(...xs), mean: xs.reduce((a,b)=>a+b,0)/Math.max(1,xs.length) });
const predict = (state: ReturnType<typeof encodeCnnState>) => tf.tidy(() => Array.from((agent.online.predict(tf.tensor4d(state.data,[1,CNN_GRID_HEIGHT,CNN_GRID_WIDTH,agent.inputPlanes])) as tf.Tensor).dataSync()));
const results = [];
for (const policy of ['initial', 'trained', 'random']) {
  if (policy === 'trained') agent.online.setWeights(loaded);
  for (const curriculum of [false,true]) {
    const episodes = [];
    const actions = [0,0,0,0], heat: Record<string,number> = {};
    const q: number[] = [], gaps: number[] = [], rewards: number[] = [];
    let reversals = 0, repeatPositions = 0, steps = 0, positive = 0, negative = 0;
    for (let i=0;i<12;i++) {
      const env = new PacmanEnvironment();
      env.setParams({mazeId:'pacman-classic',numGhosts:2,maxEpisodeSteps:1000});
      env.reset(5000000+i);
      const rng = new SeededRng(100+i);
      if (curriculum) env.clearPelletsTo(0.10+rng.next()*0.15,()=>rng.next());
      const start = env.pelletsLeft;
      let prev: Action | undefined, done = false;
      const visited = new Set<string>();
      while (!done) {
        const legal = env.getLegalActionIndices();
        const qs = policy === 'random' ? [] : predict(agent.encode(env));
        const ranked = [...legal].sort((a,b)=>qs[b]-qs[a]);
        const a = policy === 'random' ? legal[Math.floor(rng.next()*legal.length)] : ranked[0];
        if (qs.length) { q.push(...legal.map(a=>qs[a])); if (ranked.length>1) gaps.push(qs[ranked[0]]-qs[ranked[1]]); }
        if (prev !== undefined && reverseAction(prev)===a) reversals++;
        prev = a; actions[a]++; steps++;
        const result = env.step(a); done = result.done;
        const pos = env.getPacmen()[0].pos; const last = pos.x+','+pos.y;
        if (visited.has(last)) repeatPositions++;
        visited.add(last); heat[last]=(heat[last]??0)+1;
        rewards.push(result.reward); if(result.reward>0) positive++; if(result.reward<0) negative++;
        if(done) episodes.push({seed:5000000+i,score:result.info.score,length:result.info.step,pelletsEaten:start-result.info.pelletsLeft,pelletsLeft:result.info.pelletsLeft,captured:result.info.captured,uniquePositions:visited.size});
      }
    }
    results.push({policy,curriculum,steps,actions,reversalRate:reversals/steps,repeatPositionRate:repeatPositions/steps,positive,negative,rewards:stats(rewards),q: q.length?stats(q):null,gaps:gaps.length?stats(gaps):null,meanPelletsEaten:stats(episodes.map(e=>e.pelletsEaten)).mean,episodes,heat});
  }
}
loaded.forEach(w=>w.dispose()); agent.dispose();
// Same analytically checkable fixture on each requested backend, independent
// of checkpoint inference. Verify target isolation and synchronization.
const fixtureAgent = new CnnDqnAgent({gamma:0.5,learningRate:0.001,targetSyncSteps:2});
const setBias = (model: tf.LayersModel, bias: number[]) => tf.tidy(() => {
  model.setWeights(model.getWeights().map((w,i,all)=>i===all.length-1?tf.tensor1d(bias):tf.zeros(w.shape)));
});
const getBias = (model: tf.LayersModel) => Array.from(model.getWeights().slice(-1)[0].dataSync());
setBias(fixtureAgent.online,[1,9,3,100]); setBias(fixtureAgent.target,[10,20,30,40]);
const state = encodeCnnState(new PacmanEnvironment());
const batch = [
  {state,nextState:state,action:toAction(0),reward:2,done:false,nextLegalActions:[toAction(0),toAction(1)]},
  {state,nextState:state,action:toAction(0),reward:2,done:true,nextLegalActions:[]},
];
const firstLoss = await fixtureAgent.trainBatch(batch);
const onlineAfter = getBias(fixtureAgent.online), targetAfter = getBias(fixtureAgent.target);
await fixtureAgent.trainBatch(batch);
const synced = getBias(fixtureAgent.target).every((v,i)=>v===getBias(fixtureAgent.online)[i]);
const fixture = {firstLoss,expectedLoss:5.5,onlineAfter,targetAfter,synced};
fixtureAgent.dispose();
if (Math.abs(firstLoss-5.5)>1e-4 || onlineAfter[0]<=1 || targetAfter.some((v,i)=>v!==[10,20,30,40][i]) || !synced) throw new Error('tensor update fixture failed');
const out = join(dir,'diagnostic-'+backend+'.json');
mkdirSync(dir,{recursive:true});
writeFileSync(out,JSON.stringify({backend,checkpoint:join(dir,'online.f32'),fixture,results},null,2));
console.log(JSON.stringify(results.map(({episodes,heat,...r})=>({...r,wins:episodes.filter(e=>e.pelletsLeft===0).length,heatTiles:Object.keys(heat).length})),null,2));
