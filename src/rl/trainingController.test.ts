import { describe, expect, test, vi } from 'vitest';
import { directionToAction } from '../engine/types';
import { PacmanEnvironment } from '../env/environment';
import { observationKey } from '../env/observation';
import { QLearningAgent } from './qlearning';
import { LinearQLearningAgent } from './linearQlearning';
import { policyActions, TrainingController } from './trainingController';

const build = (params: Partial<Parameters<PacmanEnvironment['setParams']>[0]> = {}) => {
  const env = new PacmanEnvironment();
  env.setParams({ numGhosts: 0, maxEpisodeSteps: 5, ...params });
  env.reset(42);
  const agent = new QLearningAgent({ alpha: 0.1, gamma: 0.9, epsilon: 0.3, epsilonDecay: 1, epsilonMin: 0 });
  const trainer = new TrainingController(env, agent);
  trainer.setSeed(1);
  return { env, agent, trainer };
};

describe('TrainingController', () => {
  test('evaluation rejects game seeds that truncate or wrap to other games', () => {
    const { trainer } = build();
    expect(() => trainer.evaluate(2, 0xffffffff)).toThrow(/Invalid evaluation range/);
    expect(() => trainer.evaluate(1, 7.5)).toThrow(/Invalid evaluation range/);
    expect(() => trainer.evaluate(1, 0xffffffff)).not.toThrow();
  });

  test('evaluation uses held-out boards, honors seed overrides and counts timeouts', () => {
    const { trainer } = build({ maxEpisodeSteps: 1 });
    const spy = vi.spyOn(PacmanEnvironment.prototype, 'reset');
    try {
      expect(trainer.evaluate(2)).toMatchObject({ winRate: 0, captures: 0, timeouts: 2 });
      trainer.evaluate(2, 9_000_000);
      expect(spy.mock.calls.map(([seed]) => seed)).toEqual([1_000_000, 1_000_001, 9_000_000, 9_000_001]);
    } finally { spy.mockRestore(); }
  });

  test('mid-episode evaluation leaves curriculum training transitions and weights identical', () => {
    const run = (evaluate: boolean) => {
      const env = new PacmanEnvironment();
      env.setParams({ maxEpisodeSteps: 30 });
      env.reset(42);
      env.clearPelletsTo(0.15);
      const agent = new LinearQLearningAgent({ alpha: 0.02, gamma: 0.9, epsilon: 0.3, epsilonDecay: 1, epsilonMin: 0 });
      const trainer = new TrainingController(env, agent);
      trainer.setCurrentSeed(42);
      const transitions: Array<Parameters<LinearQLearningAgent['update']>> = [];
      const update = agent.update.bind(agent);
      vi.spyOn(agent, 'update').mockImplementation((...args) => {
        transitions.push(structuredClone(args));
        update(...args);
      });
      trainer.runSteps(3);
      if (evaluate) trainer.evaluate(2);
      trainer.runSteps(100);
      return { transitions, weights: [...agent.w] };
    };

    expect(run(true)).toEqual(run(false));
  });
  describe('reusing the next decision within a batch', () => {
    const linear = () => {
      const env = new PacmanEnvironment();
      env.setParams({ maxEpisodeSteps: 60, escapeFeatures: true });
      env.reset(42);
      const agent = new LinearQLearningAgent({ alpha: 0.02, gamma: 0.9, epsilon: 0.3, epsilonDecay: 1, epsilonMin: 0 },
        false, { train: 'endgame', play: 'endgame' }, true);
      const trainer = new TrainingController(env, agent);
      trainer.setSeed(1);
      return { env, agent, trainer };
    };
    /** Check every decision against a fresh look at the board. Returns how many were checked. */
    const checkDecisions = ({ env, agent }: ReturnType<typeof linear>) => {
      const act = agent.act.bind(agent);
      return vi.spyOn(agent, 'act').mockImplementation((obs, legal, random) => {
        expect(obs).toEqual(env.observe());
        expect(legal).toEqual(policyActions(env, agent));
        return act(obs, legal, random);
      });
    };
    const frame = (run: ReturnType<typeof linear>, steps: number, renderEvery: number, onFrame: () => void) => {
      const raf = vi.fn((_callback: FrameRequestCallback) => 0);
      vi.stubGlobal('requestAnimationFrame', raf);
      try {
        run.trainer.start(() => steps, () => renderEvery, onFrame);
        raf.mock.calls[0][0](1);
        run.trainer.stop();
      } finally { vi.unstubAllGlobals(); }
    };

    test('matches separate single steps across episodes, with half the observations', () => {
      const batch = linear(), single = linear();
      const observe = vi.spyOn(batch.env, 'observe');
      batch.trainer.runSteps(300);
      for (let i = 0; i < 300; i += 1) single.trainer.singleStep();
      const episodes = batch.trainer.stats.episodeLengths.length;
      expect(episodes).toBeGreaterThan(3);
      // One per step, plus the reset and the first look of each new episode.
      expect(observe.mock.calls.length).toBeLessThanOrEqual(300 + 1 + 2 * episodes);
      expect(batch.agent.saveTrainingState()).toEqual(single.agent.saveTrainingState());
      expect(batch.env.saveState()).toEqual(single.env.saveState());
      expect(batch.trainer.stats).toEqual(single.trainer.stats);
    });

    test('always decides from the current board, across batches, resets and settings changes', () => {
      const run = linear();
      const decisions = checkDecisions(run);
      run.trainer.runSteps(100);
      run.env.step(directionToAction('up')); // a manual move
      run.trainer.runSteps(5);
      run.env.reset(7);
      run.trainer.runSteps(5);
      run.env.setParams({ escapeFeatures: false, corridorExitFeature: true });
      run.trainer.runSteps(5);
      expect(decisions).toHaveBeenCalledTimes(115);
    });

    test('drops it after a render callback and between frames', () => {
      const run = linear();
      const decisions = checkDecisions(run);
      let seed = 100;
      frame(run, 30, 10, () => { run.env.reset(seed); seed += 1; });
      run.env.step(directionToAction('down'));
      frame(run, 10, 1_000, () => {});
      expect(decisions).toHaveBeenCalledTimes(40);
    });
  });

  // C4: evaluate() uses a dedicated, freshly-seeded RNG each call, so repeated
  // calls with no training in between are identical (no drift from consuming a
  // shared stream).
  test('evaluate() is deterministic and self-contained across repeated calls (C4)', () => {
    const { trainer } = build();
    const r1 = trainer.evaluate(4);
    const r2 = trainer.evaluate(4);
    expect(r2).toEqual(r1);
  });

  test("evaluate() defaults to the deterministic 'pellet' tie-break", () => {
    const { agent, trainer } = build({ maxEpisodeSteps: 1 });
    const spy = vi.spyOn(agent, 'actGreedy');
    const before = { ...agent.hyper };

    trainer.evaluate(1);

    expect(agent.q.size).toBe(0);
    expect(agent.visits.size).toBe(0);
    expect(agent.hyper).toEqual(before);

    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls.every((call) => call[3] === 'pellet')).toBe(true);
  });

  test("singleStep() leaves the agent's exploratory tie-break at its default", () => {
    const { agent, trainer } = build({ maxEpisodeSteps: 1 });
    const spy = vi.spyOn(agent, 'act');

    trainer.singleStep();

    expect(spy).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.any(Function));
    expect(spy.mock.calls[0]).toHaveLength(3);
  });

  // Salvaged from PR #2: a bad episode count must throw, not return NaN
  // (avgScore = score/episodes is NaN when episodes=0).
  test('evaluate() rejects a non-positive or non-integer episode count', () => {
    const { trainer } = build();
    expect(() => trainer.evaluate(0)).toThrow(/positive integer/);
    expect(() => trainer.evaluate(-1)).toThrow(/positive integer/);
    expect(() => trainer.evaluate(2.5)).toThrow(/positive integer/);
  });

  test('evaluate() leaves the training environment untouched', () => {
    const { env, trainer } = build();
    env.reset(777);
    trainer.setCurrentSeed(777);
    const before = observationKey(env.observe());

    trainer.evaluate(3);

    const after = observationKey(env.observe());
    expect(after).toBe(before);
  });

  // singleStep() must pass an empty nextLegalActions on a terminal step so the
  // agent bootstraps from 0 (not from a phantom next state).
  test('singleStep() passes [] as nextLegalActions on a terminal step', () => {
    const { env, agent, trainer } = build({ maxEpisodeSteps: 1 });
    env.reset(42);
    trainer.setCurrentSeed(42);
    const spy = vi.spyOn(agent, 'update');

    trainer.singleStep(); // step 1 hits maxEpisodeSteps=1 → done

    const lastCall = spy.mock.calls[spy.mock.calls.length - 1];
    expect(lastCall?.[4]).toBe(true);     // done
    expect(lastCall?.[5]).toEqual([]);    // nextLegalActions empty on terminal
  });

  // H11: replayRecording() returns cloned positions, so a consumer mutating the
  // replay output can't corrupt the stored recording for a later replay.
  test('replayRecording() returns clones that do not alias the recording (H11)', () => {
    const { trainer } = build({ maxEpisodeSteps: 4 });
    trainer.setRecording(true);
    trainer.runSteps(12); // a few short episodes → recordings saved
    expect(trainer.getRecordingCount()).toBeGreaterThan(0);

    const rec = trainer.getLatestRecording()!;
    const replay1 = trainer.replayRecording(rec);
    expect(replay1.positions.length).toBeGreaterThan(0);
    replay1.positions[0].pac.x = 9999; // mutate the replay output

    const replay2 = trainer.replayRecording(rec);
    expect(replay2.positions[0].pac.x).not.toBe(9999); // recording untouched
  });

  // resetStats() clears the accumulated episode arrays in place.
  test('resetStats() clears accumulated episode stats', () => {
    const { trainer } = build({ maxEpisodeSteps: 3 });
    trainer.runSteps(9);
    expect(trainer.stats.episodeScores.length).toBeGreaterThan(0);
    trainer.resetStats();
    expect(trainer.stats.episodeScores).toHaveLength(0);
    expect(trainer.stats.episodeLengths).toHaveLength(0);
    expect(trainer.stats.epsilons).toHaveLength(0);
  });
});
