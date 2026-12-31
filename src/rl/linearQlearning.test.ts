import { describe, expect, test } from 'vitest';
import { LinearQLearningAgent, extractFeatures, NUM_FEATURES, type LinearQHyperParams, type SerializedLinearPolicy } from './linearQlearning';
import { type Observation, PELLET_SEARCH_RADIUS } from '../env/observation';
import { PacmanEnvironment } from '../env/environment';
import { toAction } from '../engine/types';
import { SeededRng } from '../engine/prng';
import { DEFAULT_EVAL_TIE_BREAK } from './qlearning';

const hyper = (over: Partial<LinearQHyperParams> = {}): LinearQHyperParams => ({
  alpha: 0.1, gamma: 0.9, epsilon: 0, epsilonDecay: 1, epsilonMin: 0, ...over,
});

const obs = (over: Partial<Observation> = {}): Observation => ({
  pac: { x: 0, y: 0 },
  pacRegion: 0,
  ghosts: [],
  wallMask: 0,
  nearestPelletDir: 0,
  ghostRel: [],
  ghostsEdible: false,
  ghostCodes: [0, 0],
  ghostHeadings: [0, 0],
  lastAction: -1,
  pelletsRemainingBucket: 0,
  powerPelletsLeftBucket: 0,
  nearestPelletDist: PELLET_SEARCH_RADIUS + 1, // "none" sentinel by default
  nearestGhostDists: [Infinity, Infinity],     // no ghosts by default
  nearestGhostRel: [null, null],
  ...over,
});

const ALL = [0, 1, 2, 3].map(toAction);

describe('LinearQLearningAgent', () => {
  test('clipping bounds either sign of a terminal update without scaling small errors', () => {
    for (const reward of [-5000, -20, 20, 5000]) {
      const agent = new LinearQLearningAgent(hyper({ alpha: 0.02 }));
      agent.update(obs(), toAction(0), reward, obs(), true, [], 100);
      expect(agent.w[2]).toBeCloseTo(0.02 * Math.max(-100, Math.min(100, reward)));
    }
  });

  // D5.1: weights start at zero (no Math.random), so construction is reproducible.
  test('initializes the shared weight vector to zero (D5.1/D8)', () => {
    const a = new LinearQLearningAgent(hyper());
    expect(a.w.length).toBe(NUM_FEATURES);
    expect([...a.w].every((x) => x === 0)).toBe(true);
  });

  // D5.1: the core reproducibility guarantee — identical training input yields
  // identical weights. This fails under the old Math.random() init.
  test('training is deterministic for identical input (D5.1)', () => {
    const train = (): number[] => {
      const a = new LinearQLearningAgent(hyper());
      for (let i = 0; i < 25; i += 1) {
        a.update(obs({ wallMask: i % 16 }), toAction(i % 4), 1, obs({ wallMask: (i + 1) % 16 }), false, ALL);
      }
      return [...a.w];
    };
    expect(train()).toEqual(train());
  });

  // A terminal update (target = reward) nudges the shared weights by
  // α·tdError·f(s,a). With zero init and the bias feature f[0] = 1,
  // w[bias] = α·reward after one update.
  test('update() moves the weights toward the TD target (terminal)', () => {
    const a = new LinearQLearningAgent(hyper({ alpha: 0.1 }));
    a.update(obs(), toAction(0), 10, obs(), true, []);
    // bias feature is f[0]=1 → w[0] = 0 + 0.1 * (10 - 0) * 1 = 1.0
    expect(a.w[0]).toBeCloseTo(1.0);
    // A feature that is 0 for this (s,a) gets no credit: action 0 with
    // nearestPelletDir=0 means towardPellet f[2]=1, but reverses f[8]=0.
    expect(a.w[8]).toBe(0);
  });

  test('nStep delays the update and accumulates rewards before bootstrapping', () => {
    const a = new LinearQLearningAgent(hyper({ alpha: 1, gamma: 0.5, nStep: 2 }));
    a.update(obs(), toAction(0), 1, obs(), false, ALL);
    expect(a.w[0]).toBe(0);
    a.update(obs(), toAction(0), 2, obs(), false, ALL);
    // Zero initial bootstrap makes the first two-step target 1 + .5·2 = 2.
    expect(a.w[0]).toBeCloseTo(2);
  });

  // D8: features are action-conditioned — the whole point of the rewrite. The
  // towardPellet feature must differ between the action matching
  // nearestPelletDir and any other action.
  test('features are action-conditioned: towardPellet differs per action (D8)', () => {
    const o = obs({ nearestPelletDir: 2 });
    expect(extractFeatures(o, toAction(2))[2]).toBe(1);
    expect(extractFeatures(o, toAction(0))[2]).toBe(0);
  });

  test('wall feature uses the CARD→action bit mapping (D8)', () => {
    // wallMask bits are N/E/S/W (bits 0-3); actions are up/down/left/right.
    // A mask with only the north bit set must flag action up (0), not down (1).
    const o = obs({ wallMask: 0b0001 });
    expect(extractFeatures(o, toAction(0))[1]).toBe(1); // up blocked
    expect(extractFeatures(o, toAction(1))[1]).toBe(0); // down open
    // East bit (1) → action right (3).
    const east = obs({ wallMask: 0b0010 });
    expect(extractFeatures(east, toAction(3))[1]).toBe(1);
    expect(extractFeatures(east, toAction(2))[1]).toBe(0);
  });

  test('danger features reflect post-move ghost distance (D8)', () => {
    // Dangerous ghost 2 to the right: moving right → dist 1 (danger),
    // moving left → dist 3 (safe).
    const o = obs({
      nearestGhostRel: [{ dx: 2, dy: 0, edible: false }, null],
      nearestGhostDists: [2, Infinity],
    });
    const fRight = extractFeatures(o, toAction(3));
    const fLeft = extractFeatures(o, toAction(2));
    expect(fRight[4]).toBe(1); // within 1 after moving right
    expect(fLeft[4]).toBe(0);
    expect(fRight[6]).toBeLessThan(fLeft[6]); // distAfter smaller toward the ghost
  });

  test('edible ghosts feed the chase feature, not the danger features (D8)', () => {
    const o = obs({
      nearestGhostRel: [{ dx: 2, dy: 0, edible: true }, null],
      nearestGhostDists: [2, Infinity],
    });
    const fRight = extractFeatures(o, toAction(3));
    expect(fRight[4]).toBe(0); // not dangerous
    expect(fRight[7]).toBe(1); // approaching an edible ghost
    expect(extractFeatures(o, toAction(2))[7]).toBe(0); // moving away: no chase
  });

  test('reverse feature fires only on the reversing action (D8)', () => {
    const o = obs({ lastAction: 0 }); // last move was up → down (1) reverses
    expect(extractFeatures(o, toAction(1))[8]).toBe(1);
    expect(extractFeatures(o, toAction(0))[8]).toBe(0);
    expect(extractFeatures(obs({ lastAction: -1 }), toAction(1))[8]).toBe(0);
  });

  // With ε=0 the agent is greedy and deterministic; a positive weight on the
  // towardPellet feature must steer it to the pellet direction.
  test('act() is greedy and deterministic at epsilon=0', () => {
    const a = new LinearQLearningAgent(hyper());
    a.w[2] = 5; // reward the towardPellet feature
    const o = obs({ nearestPelletDir: 2 });
    const pick = (): number => a.act(o, ALL, () => 0.999);
    expect(pick()).toBe(2);
    expect(pick()).toBe(2); // stable
  });

  test("'pellet' tie-break selects the pellet direction from tied linear values without RNG", () => {
    const a = new LinearQLearningAgent(hyper()); // zero weights guarantee a tie
    const boom = (): number => { throw new Error('tie-break consulted RNG'); };

    expect(a.act(obs({ nearestPelletDir: 1 }), [3, 1].map(toAction), boom, 'pellet')).toBe(1);
  });

  // Regression guard for the 2026-07-28 finding. 9b0a880 pointed this agent at
  // the tabular 'pellet' default and cost 6.1 points of eval win rate (27.39%
  // → 21.33%, seed 7, 8 min) by turning its 1.7% exact-tie rate into
  // deterministic cycles. The option must stay honored — the two tests around
  // this one cover that — but the *default* must stay 'random'.
  test('the linear agent defaults to random evaluation tie-breaking, not the tabular pellet default', () => {
    expect(new LinearQLearningAgent(hyper()).defaultEvalTieBreak).toBe('random');
    expect(DEFAULT_EVAL_TIE_BREAK).toBe('pellet'); // unchanged for the tabular agent
  });

  test("deterministic tie-break falls back to the lowest tied action when pellet direction is unavailable", () => {
    const a = new LinearQLearningAgent(hyper());
    const boom = (): number => { throw new Error('tie-break consulted RNG'); };

    expect(a.act(obs({ nearestPelletDir: 0 }), [3, 2].map(toAction), boom, 'pellet')).toBe(2);
    expect(a.act(obs(), [3, 1].map(toAction), boom, 'visits')).toBe(1);
  });

  test('a negative danger weight makes act() avoid stepping at a ghost', () => {
    const a = new LinearQLearningAgent(hyper());
    a.w[4] = -10; // dangerous-ghost-within-1-after-move is bad
    const o = obs({
      nearestGhostRel: [{ dx: 1, dy: 0, edible: false }, null],
      nearestGhostDists: [1, Infinity],
    });
    // right (3) steps onto the ghost; every other action is preferable.
    expect(a.act(o, ALL, () => 0.0)).not.toBe(3);
  });

  // D5.2: with λ=0 (default) the weight update is pure gradient — sanity that the
  // α-scaled decay term doesn't change the no-regularization path.
  test('lambda=0 leaves the update as a pure gradient step (D5.2)', () => {
    const a = new LinearQLearningAgent(hyper({ alpha: 0.5 }));
    a.update(obs(), toAction(1), 4, obs(), true, []);
    expect(a.w[0]).toBeCloseTo(0.5 * 4); // α·reward·bias
  });

  test('serialize/load round-trips weights (matching numGhosts)', () => {
    const a = new LinearQLearningAgent(hyper());
    a.update(obs({ wallMask: 3 }), toAction(1), 5, obs({ wallMask: 4 }), false, ALL);
    const ser = a.serialize('pacman-classic', 2);
    expect(ser.algorithm).toBe('linear-qlearning');
    expect(ser.weights).toHaveLength(1); // v4: single shared vector

    const b = new LinearQLearningAgent(hyper());
    expect(b.load(ser, 2)).toBe(true);
    expect([...b.w]).toEqual([...a.w]);
  });

  test('load preserves the live agent epsilon (does not adopt the saved value)', () => {
    const a = new LinearQLearningAgent(hyper({ epsilon: 0.01 }));
    const ser = a.serialize('m', 2);
    const b = new LinearQLearningAgent(hyper({ epsilon: 0.5 }));
    b.load(ser, 2);
    expect(b.hyper.epsilon).toBe(0.5); // live exploration kept, not the saved 0.01
  });

  test('load rejects malformed weights and hyperparameters atomically', () => {
    const agent = new LinearQLearningAgent(hyper());
    agent.update(obs(), toAction(0), 9, obs(), true, []);
    agent.setTrainedNumGhosts(2);
    const original = agent.serialize('maze', 2);
    const originalHyper = agent.hyper;
    for (const weights of [[[1]], [Array(NUM_FEATURES).fill(NaN)],
      [Array(NUM_FEATURES).fill(1e100)], [Array(NUM_FEATURES).fill(1), [2]]]) {
      expect(agent.load({ ...original, weights, hyper: { ...original.hyper, alpha: 0.4 } })).toBe(false);
      expect(Array.from(agent.w)).toEqual(original.weights[0]);
      expect(agent.hyper).toBe(originalHyper);
      expect(agent.trainedNumGhosts).toBe(2);
    }
    expect(agent.load({ ...original, hyper: { ...original.hyper, nStep: 1.5 } })).toBe(false);
    expect(agent.load({ ...original, hyper: { ...original.hyper, gamma: Infinity } })).toBe(false);
    expect(agent.hyper).toBe(originalHyper);
  });

  test('the experimental margin is an optional tenth feature with a distinct save format', () => {
    const candidate = new LinearQLearningAgent(hyper(), true);
    const baseline = new LinearQLearningAgent(hyper());
    const state = obs({ corridorExitMargins: [0, 0, -3, 6] });
    candidate.w[NUM_FEATURES] = 1;
    expect(extractFeatures(state, toAction(2), true)[NUM_FEATURES]).toBe(-0.25);
    expect(candidate.actGreedy(state, [toAction(2), toAction(3)], () => 0)).toBe(3);
    const policy = candidate.serialize('maze', 2);
    expect(baseline.load(policy)).toBe(false);
    expect(candidate.load(policy)).toBe(true);
  });

  test('escape features are five optional per-action inputs with a distinct save format', () => {
    const candidate = new LinearQLearningAgent(hyper(), false, undefined, true);
    const baseline = new LinearQLearningAgent(hyper());
    expect(candidate.w.length).toBe(NUM_FEATURES + 5);
    const values = Array.from({ length: 20 }, (_, i) => i / 20);
    const state = obs({ escapeActionFeatures: values });
    expect(Array.from(extractFeatures(state, toAction(2), false, true).slice(NUM_FEATURES)))
      .toEqual(values.slice(10, 15).map(Math.fround));
    expect(Array.from(extractFeatures(obs(), toAction(2), false, true).slice(NUM_FEATURES))).toEqual([0, 0, 0, 0, 0]);
    candidate.w[NUM_FEATURES] = 1;
    expect(candidate.actGreedy(state, [toAction(1), toAction(3)], () => 0)).toBe(3);
    const policy = candidate.serialize('maze', 2);
    expect(policy).toMatchObject({ escapeFeatures: true, version: 8 });
    expect(baseline.serialize('maze', 2)).not.toHaveProperty('escapeFeatures');
    expect(baseline.load(policy)).toBe(false);
    expect(candidate.load(baseline.serialize('maze', 2))).toBe(false);
    expect(candidate.load({ ...policy, escapeFeatures: undefined })).toBe(false);
    expect(candidate.load(policy)).toBe(true);
    const both = new LinearQLearningAgent(hyper(), true, undefined, true);
    expect(both.w.length).toBe(NUM_FEATURES + 6);
    expect(both.serialize('maze', 2).version).toBe(9);
    expect(both.load(policy)).toBe(false);
  });

  test('the depth-only escape input is one value per action under its own schema', () => {
    const depth = new LinearQLearningAgent(hyper(), false, undefined, 'depth');
    expect(depth.w.length).toBe(NUM_FEATURES + 1);
    const state = obs({ escapeActionFeatures: [0.1, 0.2, 0.3, 0.4] });
    expect(extractFeatures(state, toAction(2), false, 'depth')[NUM_FEATURES]).toBe(Math.fround(0.3));
    const policy = depth.serialize('maze', 2);
    expect(policy).toMatchObject({ escapeFeatures: 'depth', version: 10 });
    expect(new LinearQLearningAgent(hyper(), false, undefined, true).load(policy)).toBe(false);
    expect(new LinearQLearningAgent(hyper(), false, undefined, 'depth').load(policy)).toBe(true);
    expect(() => new LinearQLearningAgent(hyper(), true, undefined, 'depth')).toThrow(/corridorExitFeature/);
  });

  test('load preserves live weights when the feature schema version differs', () => {
    const a = new LinearQLearningAgent(hyper());
    a.update(obs(), toAction(0), 9, obs(), true, []);
    const ser = a.serialize('m', 2);
    (ser as SerializedLinearPolicy).version = 999;

    const b = new LinearQLearningAgent(hyper());
    b.update(obs(), toAction(0), 9, obs(), true, []); // make b non-zero first
    expect(b.load(ser)).toBe(false);
    expect(b.w[0]).toBeCloseTo(0.9);
  });

  test('load preserves live weights when numGhosts mismatches', () => {
    const a = new LinearQLearningAgent(hyper());
    a.update(obs(), toAction(0), 9, obs(), true, []);
    const ser = a.serialize('m', 3); // trained with 3 ghosts

    const b = new LinearQLearningAgent(hyper());
    b.update(obs(), toAction(0), 9, obs(), true, []);
    expect(b.load(ser, 2)).toBe(false);
    expect(b.w[0]).toBeCloseTo(0.9);
  });

  // N7-style pin behavior, mirrored from the tabular agent.
  test('setTrainedNumGhosts pins, is idempotent, and rejects a different value', () => {
    const a = new LinearQLearningAgent(hyper());
    a.setTrainedNumGhosts(2);
    expect(a.trainedNumGhosts).toBe(2);
    a.setTrainedNumGhosts(2); // idempotent
    expect(a.trainedNumGhosts).toBe(2);
    a.setTrainedNumGhosts(4); // rejected
    expect(a.trainedNumGhosts).toBe(2);
  });

  test('serialize() prefers the pinned trainedNumGhosts over the caller arg', () => {
    const a = new LinearQLearningAgent(hyper());
    a.setTrainedNumGhosts(2);
    expect(a.serialize('m', 5).numGhostsEncoded).toBe(2);
  });

  test('reset() zeros weights and clears the pin', () => {
    const a = new LinearQLearningAgent(hyper());
    a.update(obs(), toAction(0), 9, obs(), true, []);
    a.setTrainedNumGhosts(2);
    a.reset();
    expect([...a.w].every((x) => x === 0)).toBe(true);
    expect(a.trainedNumGhosts).toBeNull();
  });

  // D9: targetSyncSteps freezes the TD bootstrap target between syncs. With it
  // enabled, an update's bestNextQ is read off the (still zero-init) target
  // weights, not the live weights we just inflated — so the TD error, and the
  // resulting weight change, differ sharply from the same update with the
  // target network disabled (where bootstrapping reads the live weights).
  test('targetSyncSteps freezes the bootstrap target until sync (D9)', () => {
    const withTarget = new LinearQLearningAgent(hyper({ alpha: 0.1, gamma: 1, targetSyncSteps: 100 }));
    withTarget.w.fill(5); // live weights inflated; wTarget still zero-init
    withTarget.update(obs(), toAction(0), 0, obs(), false, ALL);

    const withoutTarget = new LinearQLearningAgent(hyper({ alpha: 0.1, gamma: 1 })); // targetSyncSteps unset (D8 behavior)
    withoutTarget.w.fill(5);
    withoutTarget.update(obs(), toAction(0), 0, obs(), false, ALL);

    // Target-off bootstraps off the same inflated live weights used for
    // currentQ, so the TD error (and weight movement) is small. Target-on
    // bootstraps off a zero target, producing a much larger negative TD error.
    expect(withTarget.w[0]).toBeLessThan(withoutTarget.w[0]);
  });

  // After exactly targetSyncSteps update() calls the target should have just
  // synced to the live weights. Verified via targetSyncSteps=1 (syncs every
  // call, so the target is always exactly one update stale): after update #1
  // the target equals the post-update live weights, so update #2 — bootstrap
  // off that frozen-but-current target — must produce the same result as a
  // fresh no-target agent seeded to that same starting point (which always
  // bootstraps off its live weights).
  test('target network syncs to the live weights after targetSyncSteps updates (D9)', () => {
    const o1 = obs({ wallMask: 3 });
    const o2 = obs({ wallMask: 7 });

    const synced = new LinearQLearningAgent(hyper({ alpha: 0.1, gamma: 1, targetSyncSteps: 1 }));
    synced.update(o1, toAction(0), 1, o2, false, ALL); // also triggers the sync

    const noTarget = new LinearQLearningAgent(hyper({ alpha: 0.1, gamma: 1 }));
    noTarget.w.set(synced.w); // seed to the point synced's target just synced to

    synced.update(o2, toAction(1), 1, o1, false, ALL);
    noTarget.update(o2, toAction(1), 1, o1, false, ALL);

    expect([...synced.w]).toEqual([...noTarget.w]);
  });

  // D5.8: features stay normalized so peekMaxQ reflects a bounded linear value.
  // With all-ones weights, Q(s,a) is the sum of that action's features; for the
  // default obs and action 0 that is bias 1 + towardPellet 1 (pelletDir 0) +
  // pelletDist 1.0 (none sentinel) + dangerDistAfter 1.0 (no ghosts) = 4.0,
  // and no action's sum exceeds it.
  test('features are normalized to ~[0,1]; peekMaxQ reads the linear value (D5.8/D8)', () => {
    const a = new LinearQLearningAgent(hyper());
    expect(a.peekMaxQ(obs())).toBe(0); // zero weights → zero value (not null)
    a.w.fill(1);
    expect(a.peekMaxQ(obs())).toBeCloseTo(4.0, 5);
  });

  // D5.9/D8: the distance features are continuous — distinct distances must
  // map to distinct feature values.
  test('distance features are continuous, not re-discretized (D5.9)', () => {
    const p3 = extractFeatures(obs({ nearestPelletDist: 3 }), toAction(1))[3];
    const p7 = extractFeatures(obs({ nearestPelletDist: 7 }), toAction(1))[3];
    expect(p3).toBeCloseTo(3 / (PELLET_SEARCH_RADIUS + 1), 5);
    expect(p7).toBeCloseTo(7 / (PELLET_SEARCH_RADIUS + 1), 5);

    const g = (dx: number): number =>
      extractFeatures(obs({ nearestGhostRel: [{ dx, dy: 0, edible: false }, null] }), toAction(0))[6];
    expect(g(3)).not.toBeCloseTo(g(9), 5);
  });

  // D5.12: the linear agent + bootstrapping + off-policy is the "deadly triad".
  // Train on a real env and assert the weights stay finite and bounded — a
  // divergence (the failure mode normalization in D5.8 guards against) would
  // blow them up to ±Infinity/NaN.
  test('training on a real env keeps weights bounded — no divergence (D5.12)', () => {
    const env = new PacmanEnvironment();
    env.setParams({ mazeId: 'pacman-classic', numGhosts: 2, maxEpisodeSteps: 200 });
    env.reset(123);
    const a = new LinearQLearningAgent(hyper({ alpha: 0.1, gamma: 0.99, epsilon: 0.3 }));
    const rng = new SeededRng(123);
    let steps = 0;
    while (steps < 1500) {
      const o = env.observe();
      const legal = env.getLegalActionIndices();
      const action = a.act(o, legal, () => rng.next());
      const res = env.step(action);
      const nextLegal = res.done ? [] : env.getLegalActionIndices();
      a.update(o, action, res.reward, res.obs, res.done, nextLegal);
      steps += 1;
      if (res.done) { a.endEpisode(); env.reset(123 + steps); }
    }
    const all = [...a.w];
    expect(all.every((x) => Number.isFinite(x))).toBe(true);
    expect(all.every((x) => Math.abs(x) < 1e4)).toBe(true);
  }, 20_000);
});
