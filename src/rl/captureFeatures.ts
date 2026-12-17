import type { PacmanEnvironment } from '../env/environment';
import type { Observation } from '../env/observation';
import { extractFeatures } from '../rl/linearQlearning';
import type { Action } from '../engine/types';

/** View centered on the candidate destination, with direction and ghost offsets. */
export function captureFeatures(env: PacmanEnvironment, obs: Observation, action: Action): number[] {
  const moves = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  const [dx, dy] = moves[action];
  const world = env.world;
  const x0 = (obs.pac.x + dx + world.width) % world.width;
  const y0 = obs.pac.y + dy;
  const result = [...extractFeatures(obs, action), ...moves.map((_, i) => Number(i === action))];
  for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
    const px = (x0 + x + world.width) % world.width;
    const py = y0 + y;
    const inside = py >= 0 && py < world.height;
    result.push(inside && !world.isWall(px, py) && !world.isGhostHouse(px, py) ? 0 : 1);
    result.push(inside && world.powerPellets[py]?.[px] ? 1 : 0);
  }
  for (const ghost of obs.nearestGhostRel) {
    result.push(ghost ? Math.max(-1, Math.min(1, (ghost.dx - dx) / 12)) : 0);
    result.push(ghost ? Math.max(-1, Math.min(1, (ghost.dy - dy) / 12)) : 0);
    result.push(ghost ? 1 : 0, ghost?.edible ? 1 : 0);
  }
  return [...result, ...obs.ghostHeadings.map(x => x / 2)];
}
