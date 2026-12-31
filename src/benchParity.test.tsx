// @vitest-environment jsdom
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from './App';
import { PacmanEnvironment } from './env/environment';
import { DIRECTIONS, type Action } from './engine/types';
import type { ActionSets } from './rl/actionSets';
import { LINEAR_HYPER_DEFAULTS } from './rl/hyperDefaults';
import { LinearQLearningAgent } from './rl/linearQlearning';
import { TrainingController } from './rl/trainingController';

// Trains through the real GUI and through the real bench process, then compares
// them. "What you train in the GUI" must equal "what trains overnight", but the
// bench has its own copy of the training step, evaluation loop and setup.

const STEPS = 3000; // three turbo frames
const GAMES = 50; // the GUI's Evaluate button

interface Move { pac: string; ghosts: string; action: string; reward: string; done: string }
interface Run {
  moves: Move[];
  episodes: Array<{ score: number; length: number }>;
  policy: Record<string, unknown> & { hyper: Record<string, unknown> };
  evaluation: { avgScore: string; avgLength: string; wins: number; captures: number };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pac-parity-'));
  localStorage.clear();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as any;
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
  vi.spyOn(window, 'setInterval').mockReturnValue(0 as unknown as ReturnType<typeof setInterval>);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const parsePolicy = (json: string): Run['policy'] => {
  const policy = JSON.parse(json);
  delete policy.timestamp;
  return policy;
};

const trainInBench = async (flags: string[]): Promise<Run> => {
  const log = join(dir, 'moves.tsv');
  await promisify(execFile)(process.execPath, [
    'node_modules/vite-node/dist/cli.mjs', 'scripts/overnight-bench.ts', '--', ...flags,
    `outDir=${dir}`, `trainingSteps=${STEPS}`, 'episodes=1000000', `evalEpisodes=${GAMES}`,
    'evalEvery=1000000', 'diagnosticLog=1', `diagnosticLogPath=${log}`,
  ]);
  const rows = (path: string, separator: string): Array<Record<string, string>> => {
    const [header, ...lines] = readFileSync(path, 'utf-8').trim().split('\n').filter((line) => !line.startsWith('#'));
    const names = header.split(separator);
    return lines.map((line) => Object.fromEntries(line.split(separator).map((value, i) => [names[i], value])));
  };
  const evals = rows(join(dir, 'evals.csv'), ',');
  expect(evals).toHaveLength(1);
  return {
    moves: rows(log, '\t').map((row) => ({
      pac: row.pacPos, ghosts: row.ghostPositions, action: row.actionSelected, reward: row.reward, done: row.done,
    })),
    episodes: rows(join(dir, 'episodes.csv'), ',').map((row) => ({ score: Number(row.score), length: Number(row.length) })),
    policy: parsePolicy(readFileSync(join(dir, 'policy-latest.json'), 'utf-8')),
    evaluation: {
      avgScore: evals[0].avgScore, avgLength: evals[0].avgLength, wins: Number(evals[0].wins), captures: Number(evals[0].captures),
    },
  };
};

const trainInGui = async (setup: (container: HTMLElement) => void | Promise<void>): Promise<Run> => {
  const moves: Move[] = [];
  const episodes: Run['episodes'] = [];
  const evaluate = vi.spyOn(TrainingController.prototype, 'evaluate');
  const latest = <T,>(calls: T[]): T => calls[calls.length - 1];

  const { container } = render(<App />);
  await setup(container);
  // The app watches the untrained agent until Start. That must leave no trace.
  const watch = latest(vi.mocked(window.setInterval).mock.calls)[0] as () => void;
  const stepSpy = vi.spyOn(PacmanEnvironment.prototype, 'step');
  act(() => watch());
  // The app moves its own board last. Any earlier calls are planner simulations.
  const env = latest(stepSpy.mock.instances) as PacmanEnvironment;
  stepSpy.mockRestore();
  act(() => { for (let i = 0; i < 25; i += 1) watch(); });

  fireEvent.click(screen.getByRole('tab', { name: 'Runtime' }));
  fireEvent.click(screen.getByRole('button', { name: /turbo/i }));
  fireEvent.click(screen.getByRole('button', { name: /▶ Training/ }));
  // Wrap this board only: route planners step thousands of simulated ones.
  const step = env.step.bind(env);
  env.step = (action: Action) => {
    const at = (pos: { x: number; y: number }) => `${pos.x},${pos.y}`;
    const pac = at(env.getPacmen()[0].pos);
    const ghosts = env.ghosts.map((ghost) => at(ghost.pos)).join('|');
    const result = step(action);
    moves.push({ pac, ghosts, action: DIRECTIONS[action], reward: result.reward.toFixed(2), done: String(result.done) });
    if (result.done) episodes.push({ score: result.info.score, length: result.info.step });
    return result;
  };
  const frames = vi.mocked(window.requestAnimationFrame).mock.calls;
  for (let now = 1000; moves.length < STEPS && now <= STEPS; now += 1000) act(() => latest(frames)[0](now));
  expect(moves).toHaveLength(STEPS);
  fireEvent.click(screen.getByRole('button', { name: /⏸ Pause/ }));

  let saved: Blob | undefined;
  URL.createObjectURL = vi.fn((blob: Blob) => { saved = blob; return 'blob:policy'; }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: /Save policy/i }));
  const json = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(saved!);
  });

  fireEvent.click(screen.getByRole('button', { name: /Evaluate/i }));
  const result = latest(evaluate.mock.results).value as ReturnType<TrainingController['evaluate']>;
  return {
    moves, episodes, policy: parsePolicy(json),
    evaluation: {
      avgScore: result.avgScore.toFixed(2), avgLength: result.avgLength.toFixed(2),
      wins: Math.round(result.winRate * GAMES), captures: result.captures,
    },
  };
};

const expectParity = (gui: Run, bench: Run): void => {
  // The bench writes its move log when an episode ends, so the unfinished last
  // episode is covered by the weights alone.
  expect(bench.moves.length).toBeGreaterThan(STEPS / 2);
  // Report the first divergence, not a 3,000-row diff.
  const first = bench.moves.findIndex((move, i) => JSON.stringify(move) !== JSON.stringify(gui.moves[i]));
  expect({ first, move: gui.moves[first] }).toEqual({ first: -1, move: bench.moves[first] });
  expect(gui.episodes).toEqual(bench.episodes);
  // The bench also records settings that are off, such as lambda=0.
  expect(bench.policy.hyper).toMatchObject(gui.policy.hyper);
  expect({ ...gui.policy, hyper: null }).toEqual({ ...bench.policy, hyper: null });
  expect(gui.evaluation).toEqual(bench.evaluation);
};

const setSeed = (seed: number): void => {
  fireEvent.click(screen.getByRole('tab', { name: 'Runtime' }));
  fireEvent.change(screen.getByLabelText(/seed/i), { target: { value: String(seed) } });
};

test('defaults: guarded linear training', async () => {
  const bench = trainInBench([]);
  const gui = await trainInGui(() => {});
  expectParity(gui, await bench);
}, 120_000);

test('tabular training on another seed', async () => {
  const bench = trainInBench(['algorithm=tabular', 'seed=31']);
  const gui = await trainInGui(() => {
    fireEvent.change(screen.getByLabelText('Algorithm'), { target: { value: 'tabular' } });
    setSeed(31);
  });
  expectParity(gui, await bench);
}, 120_000);

test.each<{ name: string; maze: string; ghosts: number; escape: boolean; sets: ActionSets }>([
  { name: 'unfiltered training on escape features', maze: 'pacman-classic', ghosts: 2, escape: true, sets: { train: 'none', play: 'endgame' } },
  { name: 'a maze and ghost count without route guard support', maze: 'corridors', ghosts: 1, escape: false, sets: { train: 'endgame', play: 'endgame' } },
])('warm start: $name', async ({ maze, ghosts, escape, sets }) => {
  const source = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, sets, escape).serialize(maze, ghosts);
  const json = JSON.stringify({ ...source, weights: [source.weights[0].map((_, i) => (i + 1) / 8)] });
  const path = join(dir, 'start.json');
  writeFileSync(path, json);
  const bench = trainInBench([`loadPolicy=${path}`, 'seed=43']);
  const gui = await trainInGui(async (container) => {
    setSeed(43);
    const file = new File([json], 'start.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => json });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await act(async () => {});
  });
  expect(gui.policy).toMatchObject({ mazeId: maze, numGhostsEncoded: ghosts });
  expectParity(gui, await bench);
}, 120_000);
