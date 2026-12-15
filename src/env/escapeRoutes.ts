import { DIRECTIONS, DIR_VEC, directionToAction, wrapPosition, type Vec2 } from '../engine/types';
import type { EnvParams, GhostState, WorldState } from './environment';
import { canPacmanEnter } from './pacmanTraversal';

// Dec 15 full-board screen. Long routes during chase reduce trapping.
// Using that horizon during scatter instead caused frequent timeouts.
export const CHASE_HORIZON = 18;
export const SCATTER_HORIZON = 6;
const CHASE = CHASE_HORIZON;
const SCATTER = SCATTER_HORIZON;

// Restrict the approximation to the tested maze, speeds and collision rules.
export function supportsRouteGuard(p: EnvParams): boolean {
  return p.mazeId === 'pacman-classic' && p.numGhosts === 2 && p.numPacmen === 1
    && p.pacmanSpeed === 1 && p.ghostSpeed === 0.95 && !p.elroyEnabled
    && p.captureRules === 'tile' && p.ghostAIType === 'classic' && !p.corridorExitFeature
    && p.enablePowerPellets && p.powerPelletDuration === 20 && p.pelletDensity === 1
    && p.ghostReleaseInterval === 60 && p.chaseDuration === 420 && p.scatterDuration === 300
    && p.maxEpisodeSteps === 1000
    && p.ghostPersonalities.every((role, i) => role === undefined || role === i % 4)
    && Object.values(p.ghostAITypes ?? {}).every(type => type === undefined || type === 'classic');
}

/** Estimate how far each exit leads before a possible interception. Only
 * current geometry and headings are used, with no samples of future RNG. */
export class EscapeRoutes {
  /** Pac-Man move graph: neighbors[tile][action] or -1. Read-only. */
  readonly neighbors: number[][];
  private readonly cache = new Map<number, Uint8Array>();
  private readonly width: number;

  constructor(world: WorldState) {
    const { width, height, verticalTunnel } = world;
    this.width = width;
    this.neighbors = Array.from({ length: width * height }, (_, tile) =>
      DIRECTIONS.map(dir => {
        const v = DIR_VEC[dir];
        const { x, y } = wrapPosition(width, height, tile % width + v.x, Math.floor(tile / width) + v.y, verticalTunnel);
        return canPacmanEnter(world, x, y) ? y * width + x : -1;
      }));
  }

  private index(pos: Vec2) { return pos.y * this.width + pos.x; }

  private distances(ghost: GhostState) {
    const start = this.index(ghost.pos);
    const back = ghost.lastDir === null ? -1 : directionToAction(ghost.lastDir) ^ 1;
    const excluded = ghost.pendingReverse || this.neighbors[start].filter(n => n >= 0).length === 1 ? -1 : back;
    const key = start * 5 + excluded + 1;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const field = new Uint8Array(this.neighbors.length).fill(255);
    field[start] = 0;
    const queue = [start];
    for (let i = 0; i < queue.length; i++) {
      const tile = queue[i];
      if (field[tile] >= CHASE) break;
      for (let a = 0; a < 4; a++) {
        const next = this.neighbors[tile][a];
        if (next < 0 || field[next] !== 255 || (i === 0 && a === excluded)) continue;
        field[next] = field[tile] + 1;
        queue.push(next);
      }
    }
    this.cache.set(key, field);
    return field;
  }

  depths(world: WorldState, pac: Vec2, ghosts: GhostState[], pelletsLeft: number, scatter: boolean) {
    const start = this.index(pac);
    const horizon = scatter ? SCATTER : CHASE;
    // The simulator decrements edible timers before checking collisions.
    // Recompute on every move. Future releases, timer changes, and stochastic
    // missed ghost moves are not simulated by this conservative distance test.
    const fields = ghosts.filter(g => !g.inBox && g.releaseDelay <= 0 && g.edibleTimer <= 1)
      .map(g => this.distances(g));
    // A power pellet or final pellet takes effect before contact. Otherwise
    // look for a non-reversing continuation, turning back at a cul-de-sac.
    // Without that turn the player avoids two required pellets on row 23.
    const visit = (previous: number, tile: number, depth: number): number => {
      const x = tile % this.width, y = Math.floor(tile / this.width);
      if (world.powerPellets[y][x] || (pelletsLeft === 1 && world.pellets[y][x])) return horizon;
      for (const field of fields) if (field[tile] <= depth) return depth - 1;
      if (depth === horizon) return depth;
      let best = depth;
      for (const next of this.neighbors[tile]) {
        if (next < 0 || next === previous) continue;
        best = Math.max(best, visit(tile, next, depth + 1));
        if (best === horizon) break;
      }
      if (best === depth && this.neighbors[tile].every(n => n < 0 || n === previous)) {
        return visit(tile, previous, depth + 1);
      }
      return best;
    };
    return this.neighbors[start].map(tile => tile < 0 ? 0 : visit(start, tile, 1));
  }
}
