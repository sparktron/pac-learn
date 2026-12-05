import type { WorldState } from './environment';

export const canPacmanEnter = (world: WorldState, x: number, y: number): boolean =>
  x >= 0 && x < world.width && y >= 0 && y < world.height
  && !world.isWall(x, y) && !world.isGhostHouse(x, y);
