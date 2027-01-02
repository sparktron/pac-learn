import { expect, test } from 'vitest';
import { parseEvalMotionArgs } from '../scripts/lib/evalMotionArgs';

test('defaults to the development panel without transfer', () => {
  expect(parseEvalMotionArgs(['a', 'm'])).toEqual({
    base: 'a', candidate: 'm', first: 153000000, games: 200, members: [31, 43, 59, 71, 89], transfer: false,
  });
});

test('members and transfer combine in either order, and - skips the A arm', () => {
  for (const options of [['--members=103,107', '--transfer'], ['--transfer', '--members=103,107']]) {
    expect(parseEvalMotionArgs(['-', 'm', '5', '10', ...options])).toEqual({
      base: '-', candidate: 'm', first: 5, games: 10, members: [103, 107], transfer: true,
    });
  }
});

test.each([
  [[]], [['a']], [['a', 'm', 'x']], [['a', 'm', '5', '0']],
  [['a', 'm', '5', '10', 'transfer']], [['a', 'm', '5', '10', '31,43']],
  [['a', 'm', '--members=']], [['a', 'm', '--members=31,31']], [['a', 'm', '--members=-1']],
  [['a', 'm', '--members=31', '--members=43']], [['a', 'm', '--transfer=no']], [['a', 'm', '--other']],
])('rejects %j', argv => {
  expect(() => parseEvalMotionArgs(argv)).toThrow(/Expected/);
});
