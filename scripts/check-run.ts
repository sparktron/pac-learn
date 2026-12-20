/** Exit 1 unless a bench run finished normally with the requested settings.
 *   vite-node scripts/check-run.ts -- RUN_DIR STEPS SEED ALGORITHM ROUTE_PLANNER
 * Used by launchers before reusing an existing policy-latest.json. Both
 * summary.json and manifest.json must describe a completed run with these
 * settings, and the policy file must still hash to the manifest's checkpoint.
 * Runs from before manifests are not reused unless scripts/adopt-run.ts has
 * verified one against its archived evaluation and written its manifest. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCompletedRun } from '../src/bench/integrity';
import { checkTrainingManifest } from '../src/bench/manifest';
import { sha256File } from './lib/provenance';

const [dir, steps, seed, algorithm, routePlanner] = process.argv.slice(2);
if (!dir || !steps || !seed || !algorithm || !routePlanner) throw new Error('Expected RUN_DIR STEPS SEED ALGORITHM ROUTE_PLANNER');
const readJson = (name: string): unknown => {
  const path = join(dir, name);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
};
const expected = { trainingSteps: Number(steps), seed: Number(seed), algorithm, routePlanner };
const policySha = sha256File(join(dir, 'policy-latest.json'));
const problems = [
  ...(policySha ? [] : ['no policy-latest.json']),
  ...checkCompletedRun(readJson('summary.json') as Parameters<typeof checkCompletedRun>[0], expected),
  ...checkTrainingManifest(readJson('manifest.json'), { ...expected, checkpointSha256: policySha }),
];
if (problems.length) {
  console.error(`${dir} is not a reusable completed run:\n  - ${[...new Set(problems)].join('\n  - ')}`);
  process.exit(1);
}
