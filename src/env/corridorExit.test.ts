import { expect, test } from 'vitest';
import { directionToAction } from '../engine/types';
import { CorridorExitGraph } from './corridorExit';
import type { WorldState } from './environment';

test('compares legal corridor routes with the earliest dangerous ghost at each exit', () => {
  const tiles = [
    '#######',
    '#.....#',
    '#.###.#',
    '#.....#',
    '#.#.#.#',
    '#######',
  ];
  const world: WorldState = {
    width: 7, height: 6, isWall: (x, y) => tiles[y]?.[x] !== '.',
    isGhostHouse: () => false, pellets: [], powerPellets: [], heatmap: [],
  };
  const graph = new CorridorExitGraph(world);
  const start = { x: 1, y: 3 };
  expect(graph.margins(start, 1, [])).toBeUndefined();
  const margins = graph.margins(start, 1, [{ pos: { x: 4, y: 3 }, speed: 1 }]);
  expect(margins?.[directionToAction('right')]).toBe(-1);
  // Up goes around the wall to the next junction, on the far side of the wall. The
  // ghost needs one step to that exit, while Pac-Man needs eight.
  expect(margins?.[directionToAction('up')]).toBe(-7);
  expect(margins?.[directionToAction('down')]).toBe(0);
  expect(margins?.[directionToAction('left')]).toBe(0);
});
