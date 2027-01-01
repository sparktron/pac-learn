// vite-node scripts/eval-motion.ts -- A_DIR MOTION_DIR [firstSeed] [games] [member,member,...]
// Use - for A_DIR to evaluate motion alone.
// A_DIR/A-31 and MOTION_DIR/motion-31 etc. contain policy-latest.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertClean, checkGameSeeds } from '../src/bench/integrity';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { mazeFingerprint } from '../src/mazes/mazes';
import { buildLinearAgent } from '../src/rl/policySchema';
import { sha256 } from './lib/provenance';

const [base, candidate, start = '153000000', count = '200', membersArg = '31,43,59,71,89'] = process.argv.slice(2);
const first = Number(start);
const games = Number(count);
if (!candidate || !Number.isSafeInteger(first) || !Number.isSafeInteger(games) || games <= 0) {
  throw new Error('Expected A_DIR MOTION_DIR [firstSeed] [games] [member,member,...]');
}
const members = membersArg.split(',').map(Number);
if (!/^\d+(,\d+)*$/.test(membersArg) || new Set(members).size !== members.length) {
  throw new Error('Expected distinct comma-separated training seeds');
}
assertClean(checkGameSeeds(members, 'training seeds'), 'eval-motion');
// The generator reads a seed as 32 bits, so larger labels would replay other games.
assertClean(checkGameSeeds([first, first + games - 1], 'game seeds'), 'eval-motion');
for (const member of members) {
  for (const arm of base === '-' ? ['motion'] : ['A', 'motion', 'fixed']) {
    if (arm === 'fixed' && member !== 31) continue;
    const motion = arm === 'motion';
    const path = join(motion ? candidate : base, (motion ? 'motion-' : 'A-') + member, 'policy-latest.json');
    const raw = readFileSync(path, 'utf8');
    const { agent, schema, envParams } = buildLinearAgent(JSON.parse(raw));
    if (schema.version !== (motion ? 12 : 6) || schema.rulesVersion !== 2 || schema.numGhosts !== 2
      || schema.mazeId !== 'pacman-classic' || agent.trainActions !== 'none' || agent.playActions !== 'none') {
      throw new Error('Expected strict all-legal checkpoint at ' + path);
    }
    if (arm === 'fixed') agent.w.set([0, 0, 2, 0, -8, -4, 0, 0, -1]);
    const hash = sha256(arm === 'fixed' ? JSON.stringify(Array.from(agent.w)) : raw);
    const env = new PacmanEnvironment();
    env.setParams({ ...envParams, rulesVersion: 2, ghostAIType: 'classic' });
    const fingerprint = mazeFingerprint(schema.mazeId);
    for (let seed = first; seed < first + games; seed++) {
      const rng = new SeededRng(seed ^ 0xE0A1);
      let obs = env.reset(seed);
      for (;;) {
        const action = agent.actGreedy(obs, env.getLegalActionIndices(), () => rng.next());
        const result = env.step(action);
        if (result.outcome !== null) {
          console.log(JSON.stringify({ arm, member, seed, hash, fingerprint, outcome: result.outcome,
            steps: result.info.step, left: result.info.pelletsLeft }));
          break;
        }
        obs = result.obs;
      }
    }
  }
}
