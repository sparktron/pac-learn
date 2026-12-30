// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import trained from '../policies/linear-route-seed7.json';
import { SeededRng } from './engine/prng';
import { FrozenLookaheadPlayer } from './rl/frozenPlayer';
import { LinearQLearningAgent } from './rl/linearQlearning';
import { QLearningAgent } from './rl/qlearning';
import { PacmanEnvironment } from './env/environment';
import { MAZES } from './mazes/mazes';
import { LINEAR_HYPER_DEFAULTS } from './rl/hyperDefaults';
import { buildLinearAgent, preparePolicyEnv } from './rl/policySchema';
import { DEFAULT_TRAINING_PRESET } from './rl/trainingPreset';
import { OBSERVATION_KEY_VERSION } from './env/observation';

// First component-test harness for the UI (ROADMAP A5 groundwork). These are
// behavior smoke tests: they pin the wiring the audit fixed (algorithm selector
// D7.8, view-mode pills, tabs, maze list incl. the A3 vertical-tunnel maze) so
// the upcoming App.tsx decomposition can refactor against a safety net.

beforeEach(() => {
  // jsdom has no 2D canvas; the renderer already guards a null context, but stub
  // it explicitly so a future unguarded path can't throw inside an effect.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as any;
  // Neutralize the two background drivers so tests are deterministic and don't
  // leak timers / update state after assertions:
  //   - requestAnimationFrame backs the training loop
  //   - setInterval backs the AI-watch loop (active by default: mode 'ai', idle)
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
  vi.spyOn(window, 'setInterval').mockReturnValue(0 as unknown as ReturnType<typeof setInterval>);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('App (smoke)', () => {
  test('renders the three panels and brand', () => {
    render(<App />);
    expect(screen.getByText('Pac Learn')).toBeInTheDocument();
    expect(screen.getByText('Configuration')).toBeInTheDocument();
    expect(screen.getByText('Telemetry')).toBeInTheDocument();
  });

  test('opens CNN trainer smoke and toggles ghost identity from Runtime', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Runtime' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open CNN trainer smoke' }));
    const identity = await screen.findByRole('checkbox', { name: 'Ghost identity' });
    expect(identity).not.toBeChecked();
    fireEvent.click(identity);
    expect(identity).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Close CNN trainer smoke' }));
    expect(screen.queryByRole('checkbox', { name: 'Ghost identity' })).not.toBeInTheDocument();
  });

  test('algorithm selector defaults to linear and preserves a saved tabular selection', () => {
    render(<App />);
    const algo = screen.getByLabelText('Algorithm') as HTMLSelectElement;
    expect(algo.value).toBe('linear');
    expect(screen.getByText(/Effective train endgame, play verified-endgame · TD clip 100/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('numGhosts'), { target: { value: '3' } });
    expect(screen.getByText(/Effective train none, play none · TD clip 100/)).toBeInTheDocument();
    fireEvent.change(algo, { target: { value: 'tabular' } });
    expect(algo.value).toBe('tabular');
    expect(localStorage.getItem('pac-learn-algorithm')).toBe('tabular');
  });

  test('maze selector lists the static mazes including the A3 vertical-tunnel maze', () => {
    render(<App />);
    const maze = screen.getByLabelText('Maze') as HTMLSelectElement;
    const options = within(maze).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['Pac-Man Classic', 'Vertical Loop']));
  });

  test('view-mode pills switch the active view (Q-Values)', () => {
    render(<App />);
    const qBtn = screen.getByRole('button', { name: 'Q-Values' });
    expect(qBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(qBtn);
    expect(qBtn).toHaveAttribute('aria-pressed', 'true');
  });

  test('config tabs switch to Tuning and reveal reward fields', () => {
    render(<App />);
    // Environment tab is active by default; the reward "Preset" field lives on Tuning.
    expect(screen.queryByLabelText('pelletReward')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Tuning' }));
    expect(screen.getByLabelText('pelletReward')).toBeInTheDocument();
  });

  test('Training button toggles to Pause without throwing', () => {
    render(<App />);
    const trainBtn = screen.getByRole('button', { name: /▶ Training/ });
    fireEvent.click(trainBtn);
    // startTraining ran (rAF stubbed) and flipped the control label.
    expect(screen.getByRole('button', { name: /⏸ Pause/ })).toBeInTheDocument();
  });

  test('loading a tabular policy adopts its maze and pins its ghost count', async () => {
    localStorage.setItem('pac-learn-algorithm', 'tabular');
    const { container } = render(<App />);
    const policy = {
      algorithm: 'qlearning',
      mazeId: MAZES.find((maze) => maze.id !== 'pacman-classic')!.id,
      timestamp: '2026-07-21T00:00:00.000Z',
      numGhostsEncoded: 3,
      observationKeyVersion: OBSERVATION_KEY_VERSION,
      hyper: {
        alpha: 0.1, gamma: 0.99, epsilon: 0.2,
        epsilonDecay: 0.999997, epsilonMin: 0.2,
      },
      qTable: { [`v${OBSERVATION_KEY_VERSION}:0:0:0:0:0:0:-1:4:2:0`]: [1, 2, 3, 4] },
      visitTable: { [`v${OBSERVATION_KEY_VERSION}:0:0:0:0:0:0:-1:4:2:0`]: [1, 1, 1, 1] },
    };
    const file = new File([JSON.stringify(policy)], 'policy.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(policy) });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();

    fireEvent.change(input!, { target: { files: [file] } });

    await waitFor(() => expect(screen.getByLabelText('numGhosts')).toHaveValue(3));
    expect(screen.getByLabelText('Maze')).toHaveValue(policy.mazeId);
    // A loaded table pins its training ghost count, so changing away from 3 now
    // requires confirmation. A discarded table would allow this silently.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.change(screen.getByLabelText('numGhosts'), { target: { value: '2' } });
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByLabelText('numGhosts')).toHaveValue(3);
  });
});

test('watch selection, training, pause and human input keep ownership and learner separate', () => {
  const intervals = vi.mocked(window.setInterval);
  const frames = vi.mocked(window.requestAnimationFrame);
  const greedy = vi.spyOn(LinearQLearningAgent.prototype, 'actGreedy');
  const decision = vi.spyOn(FrozenLookaheadPlayer.prototype, 'decide');
  const steps = vi.spyOn(PacmanEnvironment.prototype, 'step');
  const latestWatch = () => intervals.mock.calls[intervals.mock.calls.length - 1][0] as () => void;
  render(<App />);
  act(() => latestWatch()());
  const learner = greedy.mock.instances[0] as LinearQLearningAgent;
  const weights = () => learner.serialize('pacman-classic', 2).weights;
  const before = weights();
  const mode = screen.getByLabelText('Mode');
  fireEvent.change(mode, { target: { value: 'lookahead' } });
  expect(screen.getByText('Frozen seed-7 lookahead player')).toBeInTheDocument();
  act(() => latestWatch()());
  expect(decision).toHaveBeenCalledOnce();
  expect(weights()).toEqual(before);
  const reset = vi.spyOn(PacmanEnvironment.prototype, 'reset');
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(reset).toHaveBeenCalled();
  expect(weights()).toEqual(before);
  act(() => latestWatch()());
  const oldWatch = latestWatch();
  fireEvent.click(screen.getByRole('button', { name: /▶ Training/ }));
  const calls = steps.mock.calls.length;
  act(() => oldWatch());
  expect(steps.mock.calls.length).toBe(calls);
  act(() => frames.mock.calls[frames.mock.calls.length - 1][0](1000));
  expect(steps.mock.calls.length).toBeGreaterThan(calls);
  fireEvent.click(screen.getByRole('button', { name: /⏸ Pause/ }));
  const afterTraining = weights();
  act(() => latestWatch()());
  expect(weights()).toEqual(afterTraining);
  fireEvent.change(mode, { target: { value: 'ai' } });
  act(() => latestWatch()());
  expect(greedy.mock.instances[greedy.mock.instances.length - 1]).toBe(learner);
  expect(weights()).toEqual(afterTraining);
  const countAfterSwitch = steps.mock.calls.length;
  act(() => oldWatch());
  expect(steps.mock.calls.length).toBe(countAfterSwitch);
  fireEvent.change(mode, { target: { value: 'human' } });
  fireEvent.click(screen.getByRole('button', { name: /▶ Training/ }));
  const count = steps.mock.calls.length;
  fireEvent.keyDown(window, { key: 'ArrowUp' });
  expect(steps.mock.calls.length).toBe(count);
  fireEvent.click(screen.getByRole('button', { name: /⏸ Pause/ }));
  fireEvent.keyDown(window, { key: 'ArrowUp' });
  expect(steps.mock.calls.length).toBe(count + 1);
});

test('unsupported lookahead settings pause without changing configuration', () => {
  render(<App />);
  fireEvent.change(screen.getByLabelText('numGhosts'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Mode'), { target: { value: 'lookahead' } });
  expect(screen.getByRole('status')).toHaveTextContent('Lookahead paused');
  expect(screen.getByLabelText('numGhosts')).toHaveValue(3);
  fireEvent.change(screen.getByLabelText('numGhosts'), { target: { value: '2' } });
  expect(screen.getByRole('status')).toHaveTextContent('Frozen seed-7 lookahead player');
});

test('selecting strict episode rules starts a strict board with the legacy guard unavailable', () => {
  const resets = vi.spyOn(PacmanEnvironment.prototype, 'reset');
  render(<App />);
  fireEvent.change(screen.getByLabelText('Episode rules'), { target: { value: '2' } });
  const env = resets.mock.instances[resets.mock.instances.length - 1] as PacmanEnvironment;
  expect(env.params.rulesVersion).toBe(2);
  expect(env.stepCount).toBe(0);
  expect(screen.getByText(/Effective train none, play none · TD clip 100/)).toBeInTheDocument();
});

test('training applies Classic → Hybrid → Classic between boards and keeps TD clipping fixed', () => {
  const realStep = PacmanEnvironment.prototype.step;
  const opponentPerStep: string[] = [];
  const legalPerStep: ReturnType<PacmanEnvironment['getLegalActionIndices']>[] = [];
  const steps = vi.spyOn(PacmanEnvironment.prototype, 'step').mockImplementation(function (this: PacmanEnvironment, action) {
    opponentPerStep.push(this.ghosts[0].aiType);
    legalPerStep.push(this.getLegalActionIndices());
    const result = realStep.call(this, action);
    return this.stepCount < 3 || result.done ? result : { ...result, done: true, outcome: 'timeout' };
  });
  const updates = vi.spyOn(LinearQLearningAgent.prototype, 'update');
  const exploratoryActions = vi.spyOn(LinearQLearningAgent.prototype, 'act');
  const discards = vi.spyOn(LinearQLearningAgent.prototype, 'discardPendingTransitions');
  const frames = vi.mocked(window.requestAnimationFrame).mock.calls;
  let now = 0;
  const trainOne = () => act(() => frames[frames.length - 1][0](now += 120));
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /▶ Training/ }));
  trainOne();
  trainOne();
  trainOne();
  expect(screen.getByText(/Exploratory training wins 0\/1/)).toBeInTheDocument();
  trainOne();
  const env = steps.mock.instances[0] as PacmanEnvironment;
  const ghostAI = screen.getByLabelText('Ghost AI');
  let cleared = discards.mock.calls.length;
  fireEvent.change(ghostAI, { target: { value: 'hybrid' } });
  expect(screen.getByText(/Changes queued for the next board/)).toBeInTheDocument();
  expect(env.params.ghostAIType).toBe('classic');
  expect(env.stepCount).toBe(1);
  trainOne();
  expect(env.params.ghostAIType).toBe('classic');
  trainOne();
  expect(env.stepCount).toBe(0);
  expect(env.params.ghostAIType).toBe('hybrid');
  expect(discards).toHaveBeenCalledTimes(cleared + 1);
  expect(screen.getByText(/Segment 2 · hybrid/)).toBeInTheDocument();
  expect(screen.getByText(/Exploratory training wins 0\/0/)).toBeInTheDocument();
  expect(screen.getByText(/Requested train endgame, play verified-endgame · Effective train none, play none · TD clip 100/)).toBeInTheDocument();

  trainOne();
  cleared = discards.mock.calls.length;
  fireEvent.change(ghostAI, { target: { value: 'classic' } });
  trainOne();
  expect(env.params.ghostAIType).toBe('hybrid');
  trainOne();
  expect(discards).toHaveBeenCalledTimes(cleared + 1);
  expect(screen.getByText(/Segment 3 · classic/)).toBeInTheDocument();
  expect(screen.getByText(/Effective train endgame, play verified-endgame · TD clip 100/)).toBeInTheDocument();
  trainOne();
  expect(opponentPerStep).toEqual(['classic', 'classic', 'classic', 'classic', 'classic', 'classic', 'hybrid', 'hybrid', 'hybrid', 'classic']);
  expect(exploratoryActions.mock.calls.slice(6, 9).map(call => call[1])).toEqual(legalPerStep.slice(6, 9));
  expect(updates.mock.calls[8].slice(4, 6)).toEqual([true, []]);
  expect(updates.mock.calls.map(call => call[6])).toEqual(Array(10).fill(100));
});

test('three tuning slots persist independently and reset restores configured exploration', () => {
  const greedy = vi.spyOn(LinearQLearningAgent.prototype, 'actGreedy');
  const view = render(<App />);
  const intervals = vi.mocked(window.setInterval);
  act(() => (intervals.mock.calls[intervals.mock.calls.length - 1][0] as () => void)());
  const learner = greedy.mock.instances[0] as LinearQLearningAgent;
  fireEvent.click(screen.getByRole('tab', { name: 'Tuning' }));
  const edit = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  expect(screen.getAllByRole('button', { name: /Save tuning/ })).toHaveLength(3);
  expect(screen.getByRole('button', { name: 'Load tuning 3' })).toBeDisabled();
  edit('epsilon', '0.7');
  edit('alpha', '0.12');
  edit('pelletReward', '9');
  learner.endEpisode(); // simulate decay, saving must capture starting exploration
  expect(learner.hyper.epsilon).toBeLessThan(0.7);
  fireEvent.click(screen.getByRole('button', { name: 'Save tuning 1' }));
  edit('epsilon', '0.4');
  edit('pelletReward', '11');
  fireEvent.click(screen.getByRole('button', { name: 'Save tuning 2' }));
  edit('pelletReward', '13');
  fireEvent.click(screen.getByRole('button', { name: 'Save tuning 3' }));
  const weights = learner.serialize('pacman-classic', 2).weights;
  fireEvent.click(screen.getByRole('button', { name: 'Load tuning 1' }));
  expect(screen.getByLabelText('epsilon')).toHaveValue(0.7);
  expect(screen.getByLabelText('alpha')).toHaveValue(0.12);
  expect(screen.getByLabelText('pelletReward')).toHaveValue(9);
  learner.endEpisode();
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(learner.hyper.epsilon).toBe(0.7);
  expect(learner.serialize('pacman-classic', 2).weights).toEqual(weights);
  view.unmount();
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Load tuning 2' }));
  expect(screen.getByLabelText('pelletReward')).toHaveValue(11);
  fireEvent.click(screen.getByRole('button', { name: 'Load tuning 3' }));
  expect(screen.getByLabelText('pelletReward')).toHaveValue(13);
  edit('pelletReward', '17');
  fireEvent.click(screen.getByRole('button', { name: 'Save tuning 3' }));
  fireEvent.click(screen.getByRole('button', { name: 'Load tuning 1' }));
  expect(screen.getByLabelText('pelletReward')).toHaveValue(9);
  fireEvent.click(screen.getByRole('button', { name: 'Load tuning 3' }));
  expect(screen.getByLabelText('pelletReward')).toHaveValue(17);
});

test('reset restores algorithm default exploration after decay', () => {
  const greedy = vi.spyOn(LinearQLearningAgent.prototype, 'actGreedy');
  render(<App />);
  const intervals = vi.mocked(window.setInterval);
  act(() => (intervals.mock.calls[intervals.mock.calls.length - 1][0] as () => void)());
  const learner = greedy.mock.instances[0] as LinearQLearningAgent;
  learner.endEpisode();
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(learner.hyper.epsilon).toBe(0.3);
});

test('the shipped linear policy loads onto a fresh board and clears in AI watch', async () => {
  const { container } = render(<App />);
  const intervals = vi.mocked(window.setInterval).mock.calls;
  // Loading replaces the agent, so the watch loop restarts: always take the latest.
  const watch = () => (intervals[intervals.length - 1][0] as () => void)();
  const step = vi.spyOn(PacmanEnvironment.prototype, 'step');
  act(() => watch());
  const env = step.mock.instances[0] as PacmanEnvironment;
  expect(env.stepCount).toBe(1);
  const file = new File([JSON.stringify(trained)], 'trained.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(trained) });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await waitFor(() => expect(env.stepCount).toBe(0));
  step.mockClear();
  act(() => {
    do { watch(); } while (env.stepCount > 0 && step.mock.calls.length < 1000);
  });
  expect(step.mock.results[step.mock.results.length - 1].value.info).toMatchObject({ captured: false, pelletsLeft: 0 });
  expect(screen.getByRole('status')).toHaveTextContent('Board cleared');
});

describe('loading a linear policy with its own schema', () => {
  const otherMaze = MAZES.find((maze) => maze.id !== 'pacman-classic')!.id;
  const escapePolicy = (mazeId: string) => {
    const data = new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, { train: 'none', play: 'escape' }, true).serialize(mazeId, 3);
    return { ...data, weights: [data.weights[0].map((_, i) => (i + 1) / 8)] };
  };
  const load = (container: HTMLElement, policy: unknown) => {
    const file = new File(['policy'], 'policy.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(policy) });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  };
  const setup = () => {
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    const greedy = vi.spyOn(LinearQLearningAgent.prototype, 'actGreedy');
    const step = vi.spyOn(PacmanEnvironment.prototype, 'step');
    const { container } = render(<App />);
    const intervals = vi.mocked(window.setInterval).mock.calls;
    const watch = (steps = 1) => act(() => {
      const tick = intervals[intervals.length - 1][0] as () => void;
      for (let i = 0; i < steps; i += 1) tick();
    });
    watch();
    return {
      container, watch,
      env: step.mock.instances[0] as PacmanEnvironment, step,
      learner: () => greedy.mock.instances[greedy.mock.instances.length - 1] as LinearQLearningAgent,
    };
  };

  test('takes the maze, ghosts and features from the file, and switching algorithm drops the features', async () => {
    const { container, watch, env, learner } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Q-Values' }));
    const policy = escapePolicy(otherMaze);
    load(container, policy);
    await waitFor(() => expect(env.params.mazeId).toBe(otherMaze));
    expect(screen.getByLabelText('numGhosts')).toHaveValue(3);
    expect(env.params).toMatchObject({ numGhosts: 3, escapeFeatures: true });
    expect(env.stepCount).toBe(0);
    expect(env.ghosts).toHaveLength(3);
    watch();
    expect(learner().escapeFeatures).toBe(true);
    expect(learner().serialize(otherMaze, 3).weights).toEqual(policy.weights);
    expect(window.alert).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Algorithm'), { target: { value: 'tabular' } });
    expect(env.params.escapeFeatures).toBe(false);
  });

  test('an unknown maze is refused with the reason and changes nothing', async () => {
    const { container, watch, env, learner } = setup();
    const before = learner();
    load(container, escapePolicy('nowhere'));
    // Nothing re-renders, and waitFor polls with the stubbed setInterval.
    await act(async () => {});
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('"nowhere" is not a known maze'));
    expect(env.params).toMatchObject({ mazeId: 'pacman-classic', numGhosts: 2 });
    expect(env.params.escapeFeatures ?? false).toBe(false);
    watch();
    expect(learner()).toBe(before);
  });

  test('schema 8 browser watch takes the same actions as headless inference', async () => {
    const { container, watch, env, step } = setup();
    const policy = { ...escapePolicy('pacman-classic'), numGhostsEncoded: 2 };
    load(container, policy);
    await waitFor(() => expect(env.params.escapeFeatures).toBe(true));

    const seed = DEFAULT_TRAINING_PRESET.seed;
    const headless = new PacmanEnvironment();
    const loaded = buildLinearAgent(policy);
    preparePolicyEnv(headless, loaded);
    headless.reset(seed);
    const rng = new SeededRng(seed ^ 0xA1A1);
    const actions = [];
    for (;;) {
      const action = loaded.agent.actGreedy(headless.observe(), headless.getRouteActions('escape'), () => rng.next());
      actions.push(action);
      if (headless.step(action).done) break;
    }
    step.mockClear();
    watch(actions.length);
    expect(step.mock.calls.map(([action]) => action)).toEqual(actions);
    expect(env.stepCount).toBe(0);
  });

  test('changing maze requires resetting loaded weights', async () => {
    const { container, watch, env, learner } = setup();
    const policy = escapePolicy('pacman-classic');
    load(container, policy);
    await waitFor(() => expect(env.params.escapeFeatures).toBe(true));
    watch();
    const maze = screen.getByLabelText('Maze');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.change(maze, { target: { value: otherMaze } });
    expect(maze).toHaveValue('pacman-classic');
    expect(learner().w).toEqual(Float32Array.from(policy.weights[0]));
    fireEvent.change(maze, { target: { value: otherMaze } });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(env.params.mazeId).toBe(otherMaze);
    expect(learner().w).toEqual(new Float32Array(14));
  });

  test('a pending linear import cannot replace the tabular agent after an algorithm switch', async () => {
    const { container, watch, env, step } = setup();
    let completeRead!: (text: string) => void;
    const pendingRead = new Promise<string>((resolve) => { completeRead = resolve; });
    const file = new File(['policy'], 'policy.json');
    Object.defineProperty(file, 'text', { value: () => pendingRead });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    const tabular = vi.spyOn(QLearningAgent.prototype, 'actGreedy');
    fireEvent.change(screen.getByLabelText('Algorithm'), { target: { value: 'tabular' } });
    await act(async () => { completeRead(JSON.stringify(escapePolicy(otherMaze))); });
    step.mockClear();
    watch();
    expect(step).toHaveBeenCalledTimes(1);
    expect(tabular).toHaveBeenCalledTimes(1);
    expect(env.params).toMatchObject({ mazeId: 'pacman-classic', escapeFeatures: false });
  });
});
