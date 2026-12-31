/**
 * Phase 3 risk-label collector. Writes one JSON line per source game.
 * Usage via vite-node: scripts/collect-risk-data.ts -- POLICY OUT.jsonl FIRST GAMES [FUTURES=8] [PER_CATEGORY=4] [guided]
 * Split by game seed before fitting: every policy's row for a seed stays together.
 */
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { PacmanEnvironment } from '../src/env/environment';
import { buildLinearAgent, preparePolicyEnv } from '../src/rl/policySchema';
import { codeProvenance, sha256 } from './lib/provenance';
import { collectGame, HORIZON, STALL_STEPS } from './lib/riskStates';

const args = process.argv.slice(2);
const guided = args.at(-1) === 'guided';
const [path, out, ...numbers] = guided ? args.slice(0, -1) : args;
const [first, games, futures = 8, perCategory = 4] = numbers.map(Number);
if (!path || !out || ![first, games, futures, perCategory].every(n => Number.isSafeInteger(n) && n > 0)) {
  throw Error('Expected POLICY OUT.jsonl FIRST GAMES [FUTURES] [PER_CATEGORY] [guided]');
}
const text = readFileSync(path, 'utf8');
const policy = JSON.parse(text);
const loaded = buildLinearAgent(policy, { hyper: policy.hyper });
const env = new PacmanEnvironment();
preparePolicyEnv(env, loaded);
const file = openSync(out, 'wx');
writeSync(file, `${JSON.stringify({ policy: path, policySha256: sha256(text), code: codeProvenance(), first, games, futures, perCategory, guided, horizon: HORIZON, stallSteps: STALL_STEPS })}\n`);
for (let i = 0; i < games; i++) writeSync(file, `${JSON.stringify(collectGame(env, loaded.agent, first + i, futures, perCategory, guided))}\n`);
closeSync(file);
