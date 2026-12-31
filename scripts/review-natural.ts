// Frozen arm A ablations on shared development games. Pass the 250k arm directory.
import { existsSync, readFileSync } from 'node:fs';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { LinearQLearningAgent } from '../src/rl/linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from '../src/rl/hyperDefaults';
import { sha256 } from './lib/provenance';

// Legacy environments silently accept and ignore unknown parameters.
if (!existsSync(new URL('../src/env/rulesVersion.ts', import.meta.url))) {
  throw new Error('This paired review requires the strict v2 environment changes.');
}
const [root] = process.argv.slice(2);
for (const member of [31, 43, 59, 71, 89]) {
  const raw = readFileSync(`${root}/A-${member}/policy-latest.json`, 'utf8');
  const data = JSON.parse(raw);
  const hash = sha256(raw);
  for (const mode of ['learned', 'blind', 'pellet', 'noPellet', 'local']) {
    // A fixed control has no training seed. Score it only once per board.
    if (mode === 'local' && member !== 31) continue;
    const agent = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS);
    if (data.version !== 6 || data.mazeId !== 'pacman-classic' || data.trainActions !== 'none'
      || data.playActions !== 'none' || !agent.load(data, 2)) throw new Error('Expected arm A');
    // Prefer avoiding immediate danger, then distance-two danger, then
    // pellet progress, then avoiding reversals. Each priority outweighs all lower ones.
    if (mode === 'local') agent.w.set([0, 0, 2, 0, -8, -4, 0, 0, -1]);
    if (mode === 'blind') agent.w.fill(0, 4, 8);
    if (mode === 'pellet') { agent.w.fill(0); agent.w[2] = 1; }
    if (mode === 'noPellet') agent.w.fill(0, 2, 4);
    for (const rulesVersion of [1, 2] as const) {
      for (const opponent of ['classic', 'heatmap', 'hybrid'] as const) {
        const env = new PacmanEnvironment();
        const params = { rulesVersion, ghostAIType: opponent, escapeFeatures: false };
        env.setParams(params);
        for (let seed = 153000000; seed < 153000100; seed++) {
          const rng = new SeededRng(seed ^ 0xE0A1);
          let obs = env.reset(seed);
          for (;;) {
            const action = agent.actGreedy(obs, env.getLegalActionIndices(), () => rng.next());
            const result = env.step(action);
            if ('outcome' in result && result.outcome !== null) {
              console.log(JSON.stringify({ member, hash, mode, rulesVersion, opponent, seed,
                outcome: result.outcome, steps: result.info.step, left: result.info.pelletsLeft }));
              break;
            }
            obs = result.obs;
          }
        }
      }
    }
  }
}
