import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadAgent, play, type Mode } from './teacher';
import { SeededRng } from '../src/engine/prng';
const [split, p, output, ...requested] = process.argv.slice(2);
if (!['screen','confirm'].includes(split) || !output) throw new Error('teacher-panel screen|confirm POLICY_SEED OUTPUT [modes...]');
const modes: Mode[] = ['baseline','replay','offset','corrected'];
if (requested.some(mode => !modes.includes(mode as Mode))) throw new Error('unknown teacher mode');
const base = 'bench-out/2026-12-04-plateau';
const read = (f: string) => JSON.parse(readFileSync(f,'utf8'));
const agent = loadAgent(read(`${base}/${p === '7' ? '' : p+'-'}102958/policy-latest.json`));
const head = read(`bench-out/2026-12-05-action-spatial/model-${p}.json`).runs.spatial[0].parameters;
mkdirSync(output,{recursive:true});
for (const mode of (requested.length ? requested : modes) as Mode[]) {
  const rng = new SeededRng(split === 'screen' ? 124633 : 876215);
  const rows = Array.from({length:200}, (_,i) => play(agent,head,mode,
    ((split === 'screen' ? 51 : 61) + Math.floor(i/50))*1000000 + i%50, rng.int(2**32)));
  writeFileSync(`${output}/${split}-${p}-${mode}.json`, JSON.stringify(rows));
}
