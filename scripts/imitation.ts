import { PacmanEnvironment } from '../src/env/environment';
import type { Action } from '../src/engine/types';
import type { Observation } from '../src/env/observation';
import { captureFeatures } from './capture-features';
import type { search } from './teacher';

export function board(env: PacmanEnvironment) {
  const w = env.world, cells = new Uint8Array(w.width * w.height);
  for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++)
    cells[y*w.width+x] = w.isWall(x,y) ? 1 : w.powerPellets[y][x] ? 2 : w.pellets[y][x] ? 3 : 0;
  for (const g of env.ghosts) cells[g.pos.y*w.width+g.pos.x] |= g.inBox || g.releaseDelay > 0 ? 32 : g.edibleTimer ? 16 : 8;
  for (const p of env.getPacmen()) cells[p.pos.y*w.width+p.pos.x] |= 4;
  return String.fromCharCode(...cells);
}

interface Example {
  seed: number; step: number; original: Action; selected: Action; board: string; margin: number;
  tied: Action[]; outcomes: (ReturnType<typeof search>['outcomes'][number] & { local: number[] })[];
}
export type { Example };

export function studentAction(data: Example[], full: boolean, env: PacmanEnvironment, obs: Observation,
  original: Action, legal: Action[]) {
  const state = full ? board(env) : '';
  let best = 0, selected = original;
  for (const a of legal) {
    if (a === original) continue;
    const x = captureFeatures(env, obs, a);
    const neighbors: { dist: number; residual: number }[] = [];
    for (const d of data) {
      if (d.original !== original) continue;
      const row = d.outcomes.find(r => r.action === a);
      if (!row) continue;
      let dist = 0;
      for (let i = 0; i < x.length; i++) dist += (row.local[i] - x[i]) ** 2;
      if (full) {
        let diff = 0;
        for (let i = 0; i < state.length; i++) if (state.charCodeAt(i) !== d.board.charCodeAt(i)) diff++;
        dist += diff / state.length;
      }
      neighbors.push({ dist, residual: row.value - d.outcomes[0].value });
    }
    neighbors.sort((a,b) => a.dist-b.dist);
    let total = 0, weights = 0;
    for (const n of neighbors.slice(0,7)) {
      const w = 1/(0.05+n.dist);
      total += w*n.residual; weights += w;
    }
    if (weights && total/weights > best) { best = total/weights; selected = a; }
  }
  return selected;
}
