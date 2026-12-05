import { DIR_VEC, DIRECTIONS, wrapPosition, type Vec2 } from '../engine/types';
import type { WorldState } from './environment';
import { canPacmanEnter } from './pacmanTraversal';

interface CorridorExit {
  tile: number;
  distance: number;
}

/** Nav graph for the static maze. Cache a BFS distance field per exit as it is used. */
export class CorridorExitGraph {
  private readonly neighbors: number[][];
  private readonly exits = new Map<number, Array<CorridorExit | undefined>>();
  private readonly distances = new Map<number, Int32Array>();

  private readonly width: number;

  constructor(world: WorldState) {
    const { width, height, verticalTunnel } = world;
    this.width = width;
    this.neighbors = Array.from({ length: width * height }, (_, tile) => {
      const x = tile % width;
      const y = Math.floor(tile / width);
      if (!canPacmanEnter(world, x, y)) return [-1, -1, -1, -1];
      return DIRECTIONS.map((direction) => {
        const move = DIR_VEC[direction];
        const next = wrapPosition(width, height, x + move.x, y + move.y, verticalTunnel);
        return canPacmanEnter(world, next.x, next.y) ? this.index(next) : -1;
      });
    });
  }

  private index(pos: Vec2): number {
    return pos.y * this.width + pos.x;
  }

  private findExits(start: number): Array<CorridorExit | undefined> {
    const moves = this.neighbors[start];
    if (!moves || moves.filter((tile) => tile >= 0).length < 3) return [];
    return moves.map((first) => {
      let previous = start;
      let tile = first;
      for (let distance = 1; tile >= 0 && tile !== start && distance <= this.neighbors.length; distance += 1) {
        const onward = this.neighbors[tile].filter((next) => next >= 0 && next !== previous);
        if (onward.length > 1) return { tile, distance };
        if (onward.length === 0) break;
        previous = tile;
        [tile] = onward;
      }
      return undefined;
    });
  }

  private distanceField(exit: number): Int32Array {
    const cached = this.distances.get(exit);
    if (cached) return cached;
    const field = new Int32Array(this.neighbors.length).fill(-1);
    field[exit] = 0;
    const queue = [exit];
    for (let head = 0; head < queue.length; head += 1) {
      const tile = queue[head];
      for (const next of this.neighbors[tile]) {
        if (next < 0 || field[next] >= 0) continue;
        field[next] = field[tile] + 1;
        queue.push(next);
      }
    }
    this.distances.set(exit, field);
    return field;
  }

  /** Signed ETA margin in expected game steps. Positive means Pac-Man can arrive first. */
  margins(
    pac: Vec2,
    pacSpeed: number,
    threats: ReadonlyArray<{ pos: Vec2; speed: number }>,
  ): readonly number[] | undefined {
    if (pacSpeed <= 0 || threats.length === 0) return undefined;
    const start = this.index(pac);
    let exits = this.exits.get(start);
    if (!exits) {
      exits = this.findExits(start);
      this.exits.set(start, exits);
    }
    if (exits.length === 0) return undefined;
    return exits.map((exit) => {
      if (!exit) return 0;
      const field = this.distanceField(exit.tile);
      let ghostEta = Infinity;
      for (const { pos, speed } of threats) {
        const distance = field[this.index(pos)];
        if (distance === 0) ghostEta = 0;
        else if (distance > 0 && speed > 0) ghostEta = Math.min(ghostEta, distance / speed);
      }
      return Number.isFinite(ghostEta) ? ghostEta - exit.distance / pacSpeed : 0;
    });
  }
}
