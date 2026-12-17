import { readFileSync, writeFileSync } from 'node:fs';
import { CnnDqnAgent, encodeCnnState } from '../src/rl/cnnDqn';
import { initializeTensorRuntime } from '../src/rl/tfRuntime';
import { PacmanEnvironment } from '../src/env/environment';
import { SeededRng } from '../src/engine/prng';

await initializeTensorRuntime('cpu');
const agent = new CnnDqnAgent({ seed: 7, batchSize: 8, replayCapacity: 512, epsilon: 0 });
const e = new PacmanEnvironment(); e.reset(111);
const state = encodeCnnState(e), legal = e.getLegalActionIndices().slice(0,2);
if (legal.length !== 2) throw new Error('fixture needs two choices');
const rng = new SeededRng(7), random = () => rng.next();
const before = await agent.act(state,legal,random), desired = legal.find(a => a !== before)!;
// One-state terminal contextual bandit, with real board input and legal moves.
for (let i = 0; i < 8; i++) agent.observe({state, nextState: state, action: legal[i%2],
  reward: legal[i%2] === desired ? 1 : -1, done: true, nextLegalActions: []});
const losses = [];
let after = before;
while (after !== desired && losses.length < 32) {
  const loss = await agent.learn(random);
  if (loss === null || !Number.isFinite(loss)) throw new Error('invalid fixture loss');
  losses.push(loss); after = await agent.act(state,legal,random);
}
agent.dispose();
const out = process.argv[2], smoke = JSON.parse(readFileSync(out+'/smoke/summary.json','utf8'));
writeFileSync(out+'/fixture.json',JSON.stringify({ before, desired, after, losses, throughput: smoke.runtime }));
if (after !== desired || !smoke.runtime.updates) throw new Error('feasibility gate failed');
