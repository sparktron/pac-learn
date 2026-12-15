/** Compare frozen full-board policies with an exact one-tick collision oracle. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Action } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { DEFAULT_REWARD } from '../src/rl/rewardPresets';
import { loadCnnCheckpoint } from './cnn-checkpoint';
import { initializeBenchBackend } from './tensor-backend';

const [runDir, output, count = '40'] = process.argv.slice(2);
const games = Number(count);
if (!runDir || !output || !Number.isInteger(games) || games < 1 || games > 100) {
  throw new Error('Usage: cnn-full-board-capture-audit.ts RUN_DIR NEW_REPORT_JSON [GAMES_PER_SEED]');
}
if (existsSync(output)) throw new Error(`Output already exists: ${output}`);
const report = JSON.parse(readFileSync(join(runDir, 'report.json'), 'utf8')) as {
  stage: string;
  passesEndgameGate: boolean;
  rows: { seed: number; arm: string }[];
};
if (report.stage !== 'demo-confirm' || !report.passesEndgameGate) {
  throw new Error('Expected the completed teacher-finish confirmation');
}
const sourceSeed = 75_000_000;
const started = performance.now();
const unexpectedRandom = () => { throw new Error('Frozen policy requested randomness'); };

async function main() {
  const backend = await initializeBenchBackend('wasm');
  const rows = [];
  let trajectorySteps = 0;
  let probeSteps = 0;
  for (const { seed } of report.rows.filter(row => row.arm === 'teacher')) {
    const { agent, maxSteps, weightsSha256 } = loadCnnCheckpoint(join(runDir, `seed-${seed}-teacher`), 1_000_000);
    const env = new PacmanEnvironment();
    env.setParams({ reward: DEFAULT_REWARD, mazeId: 'pacman-classic', numGhosts: 2, maxEpisodeSteps: maxSteps });
    function captures(action: Action) {
      probeSteps++;
      const { info } = env.fork().step(action);
      return info.captured && info.pelletsLeft !== 0;
    }
    for (const shield of [false, true]) {
      const outcomes = [];
      for (let i = 0; i < games; i++) {
        const gameSeed = sourceSeed + i;
        env.reset(gameSeed);
        let interventions = 0;
        let minAlivePellets = env.pelletsLeft;
        for (;;) {
          const state = agent.encode(env);
          const legal = env.getLegalActionIndices();
          let action = await agent.act(state, legal, unexpectedRandom);
          if (shield && captures(action)) {
            const safe = legal.filter(move => move !== action && !captures(move));
            if (safe.length) {
              action = await agent.act(state, safe, unexpectedRandom);
              interventions++;
            }
          }
          trajectorySteps++;
          const result = env.step(action);
          const { step, captured, pelletsLeft } = result.info;
          if (!captured || pelletsLeft === 0) minAlivePellets = Math.min(minAlivePellets, pelletsLeft);
          if (!result.done) continue;
          outcomes.push({
            gameSeed, steps: step, pelletsLeft, minAlivePellets, interventions,
            outcome: pelletsLeft === 0 ? 'clear' : captured ? 'capture' : 'timeout',
          });
          break;
        }
      }
      rows.push({ seed, shield, weightsSha256, outcomes });
      console.log(`[capture-audit] seed=${seed} shield=${shield}`);
    }
    agent.dispose();
  }
  writeFileSync(output, JSON.stringify({
    runDir, backend, sourceSeed, games, trajectorySteps, probeSteps, wallSeconds: (performance.now() - started) / 1000, rows,
  }, null, 2) + '\n', { flag: 'wx' });
}

void main();
