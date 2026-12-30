// @vitest-environment node
import { expect, test } from 'vitest';
import { resumeArgs } from '../scripts/lib/trainingState';
import { configDifferences } from './bench/manifest';

test('a resume keeps the saved flags and may only move limits and intervals', () => {
  const saved: Array<[string, string]> = [['alpha', '0.1'], ['trainingSteps', '100']];
  expect([...resumeArgs(saved, new Map([['resume', 'x'], ['trainingSteps', '200'], ['alpha', '0.1']]))])
    .toEqual([['alpha', '0.1'], ['trainingSteps', '200']]);
  expect(() => resumeArgs(saved, new Map([['outDir', 'y']]))).toThrow(/outDir=y cannot change/);
});

test('names settings whose resolved value changed, such as an edited default', () => {
  expect(configDifferences({ a: 1, reward: { x: 1, y: 2 }, gone: 3 }, { a: 2, reward: { y: 2, x: 1 }, added: 4 }))
    .toEqual(['a', 'added', 'gone']);
});
