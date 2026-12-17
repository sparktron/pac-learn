import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { PacmanEnvironment } from '../src/env/environment';
import { loadAgent, play } from './teacher';

const [alg, dir, split] = process.argv.slice(2);
if (!['screen','confirm'].includes(split)) throw new Error('control-eval cnn|linear MODEL_DIR screen|confirm');
const first = split === 'screen' ? 51 : 61;
const seeds = Array.from({length:200}, (_,i) => (first+Math.floor(i/50))*1000000+i%50);
if (alg === 'linear') {
  const agent = loadAgent(JSON.parse(readFileSync(dir+'/policy-latest.json','utf8')));
  const rows = seeds.map(seed => play(agent,[[],[],[],0],'baseline',seed,0));
  writeFileSync(dir+'/'+split+'.json',JSON.stringify(rows));
} else if (alg === 'cnn') {
  const { initializeTensorRuntime, tf } = await import('../src/rl/tfRuntime');
  const { CnnDqnAgent, parseCnnObservation } = await import('../src/rl/cnnDqn');
  const backend = await initializeTensorRuntime('wasm');
  const summaryPath = dir+'/summary.json';
  const observation = existsSync(summaryPath) ? JSON.parse(readFileSync(summaryPath,'utf8')).config?.observation : undefined;
  const agent = new CnnDqnAgent({epsilon:0}, parseCnnObservation(observation ?? 'legacy'));
  const bytes = readFileSync(dir+'/online.f32');
  const floats = new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
  let cursor = 0;
  const weights = agent.online.getWeights().map(w => {
    const t = tf.tensor(floats.subarray(cursor,cursor+w.size),w.shape);
    cursor += w.size;
    return t;
  });
  if (cursor !== floats.length) throw new Error('checkpoint shape mismatch');
  agent.online.setWeights(weights); weights.forEach(t => t.dispose());
  const rows = [], env = new PacmanEnvironment(), latency: number[] = [];
  for (const seed of seeds) {
    env.reset(seed);
    let result, actionHash = 0;
    const start = performance.now();
    do {
      const tick = performance.now();
      const legal = env.getLegalActionIndices();
      const action = await agent.act(agent.encode(env),legal,() => { throw new Error('epsilon must be zero'); });
      if (!legal.includes(action)) throw new Error('illegal CNN action');
      latency.push(performance.now()-tick);
      actionHash = (Math.imul(actionHash,31)+action+1)>>>0;
      result = env.step(action);
    } while (!result.done);
    rows.push({seed, won: !env.pelletsLeft, left: env.pelletsLeft, live: env.stepCount, actionHash, ms: performance.now()-start});
  }
  writeFileSync(dir+'/'+split+'.json',JSON.stringify(rows));
  latency.sort((a,b) => a-b);
  writeFileSync(dir+'/'+split+'-timing.json', JSON.stringify({backend, decisions:latency.length, p95:latency[Math.ceil(.95*latency.length)-1]}));
  agent.dispose();
} else throw new Error('unknown algorithm');
