import { observationKey, observationKeyToString, stringToObservationKey, OBSERVATION_KEY_VERSION, type Observation } from '../env/observation';
import { type Action, ACTIONS } from '../engine/types';
import { NStepReturnBuffer, type NStepTransition } from './nStep';
import { mazeFingerprint, policyMazeProblem } from '../mazes/mazes';
import { ENV_RULES_VERSION, isRulesVersion, type RulesVersion } from '../env/rulesVersion';

/**
 * How greedy `act()` breaks ties between equal-max Q-values (T4).
 *   'random'  — uniform over tied actions (default; training-baseline-preserving).
 *   'visits'  — deterministic: most-visited tied action, then lowest index.
 *   'pellet'  — deterministic: the tied action toward nearestPelletDir if any,
 *               else most-visited, then lowest index.
 *
 * Optimistic init leaves unvisited slots at 50, so early/aliased states have
 * many ties; under ε=0 eval 'random' degrades the greedy policy to a partial
 * random walk. The deterministic modes give eval a sensible, RNG-free default.
 */
export type GreedyTieBreak = 'random' | 'visits' | 'pellet';

/**
 * Validated T4 default for greedy evaluation *of the tabular agent*; training
 * still uses random ties. Measured +44% greedy average score (799.7 → 1152.1).
 *
 * This is NOT a good default for every agent — see
 * `LinearQLearningAgent.defaultEvalTieBreak`. Prefer an agent's own
 * `defaultEvalTieBreak` over this constant when the agent type is known.
 */
export const DEFAULT_EVAL_TIE_BREAK: GreedyTieBreak = 'pellet';

export interface QHyperParams {
  alpha: number;
  gamma: number;
  epsilon: number;
  epsilonDecay: number;
  epsilonMin: number;
  /**
   * Initial Q-value for unseen state-actions. Optimistic init (a value larger
   * than typical observed returns) drives systematic exploration: any unvisited
   * action looks more attractive than a visited-but-mediocre one, so the agent
   * walks toward novelty until each state-action has been updated downward.
   *
   * Default: 50 — chosen as a fraction of the typical "good" episode return
   * (~600) so that updates pull values down within a few visits while still
   * out-competing confirmed bad actions (which fall to ≈ deathPenalty).
   */
  optimisticInit?: number;
  /**
   * State-conditional exploration floor for endgame states (Priority 3b).
   *
   * When the observation's `pelletsRemainingBucket` is ≤ endgameBucketThreshold,
   * ε is clamped UP to at least `endgameEpsilon` (regardless of the decayed
   * value). This concentrates exploration in late-game states where the agent
   * has historically had no learned policy. Most exploration happens early in
   * training; with this clamp, the agent keeps exploring endgame states even
   * after the global ε has decayed to its floor.
   *
   * Defaults: undefined / 0 = disabled (use plain ε). Suggested live values:
   *   endgameEpsilon: 0.4, endgameBucketThreshold: 1.
   */
  endgameEpsilon?: number;
  endgameBucketThreshold?: number;
  /**
   * Second-stage decay for `epsilonMin` itself (root cause #3, 2026-07-01
   * win-rate investigation): a fixed 0.20 floor means the agent explores
   * randomly on 20% of steps *forever*, even after tens of millions of
   * episodes — every rare, hard-won trajectory into a near-winning endgame
   * state has a standing 20% chance of being knocked off-policy by a random
   * move before it can be reinforced. Finding #1 (test_history.md) showed a
   * *high* floor is necessary early (removing it regresses to 0% wins), so
   * this doesn't lower epsilonMin outright — it only starts shrinking it,
   * multiplicatively, once ε has actually decayed down to the floor (i.e.
   * after the bulk of state-space discovery has already happened).
   *
   * undefined or 1 = disabled (epsilonMin stays fixed forever — today's
   * behavior, the safe default per the roadmap's flag-gating convention).
   */
  epsilonMinDecay?: number;
  /** Floor for the epsilonMin decay above. Defaults to epsilonMin itself
   *  (i.e. no-op) if epsilonMinDecay is set without an explicit floor. */
  epsilonMinFloor?: number;
  /**
   * Number of rewards to include before bootstrapping. 1 preserves ordinary
   * one-step Q-learning; larger values propagate sparse terminal rewards more
   * quickly. This is deliberately separate from eligibility traces.
   */
  nStep?: number;
}

export interface SerializedPolicy {
  algorithm: 'qlearning';
  mazeId: string;
  mazeFingerprint?: string;
  rulesVersion?: number;
  timestamp: string;
  /** Number of ghosts the env had during training. */
  numGhostsEncoded: number;
  /** observationKey() layout version. Policies with a different version have
   *  incompatible keys and are rejected without changing the live agent. */
  observationKeyVersion: number;
  hyper: QHyperParams;
  qTable: Record<string, number[]>; // Serialized with string keys for readability
  /**
   * Per-slot visit counts parallel to qTable. visitTable[key][a] === 0 means
   * action `a` from `key` was never updated and its Q-value is still at
   * optimisticInit. Used by federated merge to weight learned slots and
   * ignore untouched ones (mixing init values with learned ones biases the
   * merge toward the prior). Optional for backward compatibility — legacy
   * policies without visitTable fall back to "skip values == optimisticInit".
   */
  visitTable?: Record<string, number[]>;
}

/** Everything a tabular agent needs to continue training exactly. */
export type TabularTrainingState = ReturnType<QLearningAgent['saveTrainingState']>;

export class QLearningAgent {
  /** Tie-break this agent should be evaluated with. See T4 evidence above. */
  readonly defaultEvalTieBreak: GreedyTieBreak = DEFAULT_EVAL_TIE_BREAK;
  readonly q = new Map<number, Float32Array>();
  /** Per-slot update counters parallel to q. Slot is 0 ⇒ Q[slot] is still at
   *  optimisticInit (never updated). See SerializedPolicy.visitTable. */
  readonly visits = new Map<number, Uint32Array>();
  hyper: QHyperParams;
  /** Set by load(). Reflects the numGhostsEncoded from the last loaded policy. */
  loadedNumGhosts: number | null = null;
  /**
   * The numGhosts value the Q-table was actually trained against. Pinned
   * on first update() after a load/reset (via setTrainedNumGhosts from the
   * UI or the training-start hook). Used by serialize() so saved policies
   * carry the truthful trained-with value even if the UI's params.numGhosts
   * drifted after training. Reset to null by reset().
   */
  trainedNumGhosts: number | null = null;
  private readonly nStepBuffer = new NStepReturnBuffer((transitions) => this.applyNStep(transitions));

  constructor(hyper: QHyperParams) {
    this.hyper = { ...hyper };
  }

  setHyperparameter(key: 'alpha' | 'gamma' | 'epsilon' | 'epsilonDecay', value: number): void {
    this.hyper[key] = value;
  }

  private values(state: number): Float32Array {
    const existing = this.q.get(state);
    if (existing) return existing;
    // Optimistic init: untried actions look attractive, driving the agent to
    // visit them at least once before settling on the greedy choice. The
    // previous pessimistic init (-1) caused premature commitment to the first
    // positively-rewarded action in each state and contributed to 0% win rate.
    const init = this.hyper.optimisticInit ?? 50;
    const arr = new Float32Array([init, init, init, init]);
    this.q.set(state, arr);
    this.visits.set(state, new Uint32Array(4));
    return arr;
  }

  /**
   * Max Q-value over the four actions for an already-visited state, or null if
   * the state was never seen (still at optimisticInit). Read-only: does NOT
   * insert a phantom entry like values() does. Used by the Q-value overlay.
   */
  peekMaxQ(obs: Observation): number | null {
    const vals = this.q.get(observationKey(obs));
    if (!vals) return null;
    let mx = -Infinity;
    for (let a = 0; a < 4; a += 1) if (vals[a] > mx) mx = vals[a];
    return Number.isFinite(mx) ? mx : null;
  }

  act(obs: Observation, legalActions: Action[], random: () => number, tieBreak: GreedyTieBreak = 'random'): Action {
    if (legalActions.length === 0) return ACTIONS[0];

    // State-conditional ε floor for endgame states. When obs indicates we're
    // in the late-game pellet buckets, use max(decayed ε, endgameEpsilon) so
    // the agent keeps exploring those rarely-visited states even after global
    // ε has decayed.
    let effectiveEps = this.hyper.epsilon;
    const endgameEps = this.hyper.endgameEpsilon ?? 0;
    const threshold = this.hyper.endgameBucketThreshold ?? 0;
    if (endgameEps > effectiveEps && obs.pelletsRemainingBucket <= threshold) {
      effectiveEps = endgameEps;
    }

    if (effectiveEps > 0 && random() < effectiveEps) {
      return legalActions[Math.floor(random() * legalActions.length)] ?? legalActions[0];
    }

    return this.actGreedy(obs, legalActions, random, tieBreak);
  }

  actGreedy(
    obs: Observation,
    legalActions: Action[],
    random: () => number,
    tieBreak: GreedyTieBreak = this.defaultEvalTieBreak,
  ): Action {
    if (legalActions.length === 0) return ACTIONS[0];

    const state = observationKey(obs);
    const vals = this.q.get(state);
    if (!vals) return this.breakTie(legalActions, obs, state, random, tieBreak);
    let bestValue = -Infinity;
    for (const a of legalActions) if (vals[a] > bestValue) bestValue = vals[a];
    const bestActions = legalActions.filter((a) => vals[a] === bestValue);
    if (bestActions.length === 1) return bestActions[0];
    return this.breakTie(bestActions, obs, state, random, tieBreak);
  }

  /** Resolve a greedy tie among equal-max actions per the requested strategy. */
  private breakTie(
    cands: Action[],
    obs: Observation,
    state: number,
    random: () => number,
    mode: GreedyTieBreak,
  ): Action {
    if (mode === 'random') {
      return cands[Math.floor(random() * cands.length)] ?? cands[0];
    }
    // 'pellet': steer toward the BFS pellet direction when it's a tied option.
    if (mode === 'pellet') {
      const d = obs.nearestPelletDir;
      if (d >= 0 && d <= 3 && cands.includes(d as Action)) return d as Action;
    }
    // 'pellet' fallthrough + 'visits': prefer the most-updated action (a learned
    // slot beats one still sitting at optimisticInit), breaking remaining ties by
    // lowest action index so eval stays fully deterministic (no RNG draw).
    const v = this.visits.get(state);
    if (!v) return cands[0];
    let best = cands[0];
    for (const a of cands) if (v[a] > v[best]) best = a;
    return best;
  }

  update(
    obs: Observation,
    action: Action,
    reward: number,
    nextObs: Observation,
    done: boolean,
    nextLegalActions: Action[] = [...ACTIONS],
  ): void {
    this.nStepBuffer.push(
      { obs, action, reward, nextObs, done, nextLegalActions },
      this.hyper.nStep ?? 1,
    );
  }

  private applyNStep(transitions: readonly NStepTransition[]): void {
    const first = transitions[0];
    const last = transitions[transitions.length - 1];
    const s = observationKey(first.obs);
    const qS = this.values(s);
    // Read next-state values without inserting a phantom entry for terminal states.
    // Use optimisticInit as the fallback so a missing next-state looks as attractive
    // as any other unvisited state — consistent with values() above.
    const init = this.hyper.optimisticInit ?? 50;
    let bestNext = 0;
    if (!last.done && last.nextLegalActions.length > 0) {
      const qN = this.q.get(observationKey(last.nextObs));
      bestNext = qN ? Math.max(...last.nextLegalActions.map((a) => qN[a])) : init;
    }
    let target = 0;
    let discount = 1;
    for (const transition of transitions) {
      target += discount * transition.reward;
      discount *= this.hyper.gamma;
    }
    if (!last.done) target += discount * bestNext;
    qS[first.action] = qS[first.action] + this.hyper.alpha * (target - qS[first.action]);
    const v = this.visits.get(s);
    if (v && v[first.action] < 0xffffffff) v[first.action] += 1;
  }

  endEpisode(): void {
    this.hyper.epsilon = Math.max(this.hyper.epsilonMin, this.hyper.epsilon * this.hyper.epsilonDecay);

    // Second-stage floor decay (see epsilonMinDecay doc). Only engages once ε
    // has actually reached the floor, so early training keeps its full
    // epsilonMin exploration rate exactly as before.
    const epsilonMinDecay = this.hyper.epsilonMinDecay ?? 1;
    if (epsilonMinDecay < 1 && this.hyper.epsilon <= this.hyper.epsilonMin) {
      const epsilonMinFloor = this.hyper.epsilonMinFloor ?? this.hyper.epsilonMin;
      this.hyper.epsilonMin = Math.max(epsilonMinFloor, this.hyper.epsilonMin * epsilonMinDecay);
    }
  }

  discardPendingTransitions(): void {
    this.nStepBuffer.clear();
  }

  reset(): void {
    this.q.clear();
    this.visits.clear();
    this.nStepBuffer.clear();
    this.trainedNumGhosts = null;
    this.loadedNumGhosts = null;
  }

  /** Pin the numGhosts the Q-table is being trained against. Idempotent if
   *  called with the same value; logs a warning if a different value is
   *  attempted (caller should reset the Q-table first). */
  setTrainedNumGhosts(n: number): void {
    if (this.trainedNumGhosts !== null && this.trainedNumGhosts !== n) {
      console.warn(
        `[QLearningAgent] setTrainedNumGhosts(${n}) ignored: Q-table already pinned to ${this.trainedNumGhosts}. ` +
        'Call reset() first to retrain against a different ghost count.',
      );
      return;
    }
    this.trainedNumGhosts = n;
  }

  serialize(mazeId: string, numGhostsEncoded: number, rulesVersion: RulesVersion = ENV_RULES_VERSION): SerializedPolicy {
    const qTable: Record<string, number[]> = {};
    const visitTable: Record<string, number[]> = {};
    for (const [key, values] of this.q.entries()) {
      const keyStr = observationKeyToString(key);
      qTable[keyStr] = Array.from(values);
      const v = this.visits.get(key);
      visitTable[keyStr] = v ? Array.from(v) : [0, 0, 0, 0];
    }
    return {
      algorithm: 'qlearning',
      mazeId,
      mazeFingerprint: mazeFingerprint(mazeId),
      rulesVersion,
      timestamp: new Date().toISOString(),
      // Prefer the pinned trained-with value over the caller's argument so
      // a save after the user fiddles with the numGhosts input records the
      // value the Q-table actually trained against.
      numGhostsEncoded: this.trainedNumGhosts ?? numGhostsEncoded,
      observationKeyVersion: OBSERVATION_KEY_VERSION,
      hyper: this.hyper,
      qTable,
      visitTable,
    };
  }

  /** Load a compatible policy. Returns false when its encoded state cannot be
   *  used by the current agent/environment contract. */
  load(data: SerializedPolicy, currentNumGhosts?: number, allowTransfer = false, rulesVersion: RulesVersion = ENV_RULES_VERSION): boolean {
    // Stage all rows before replacing any state. A failed import can occur
    // while a trained agent is playing or has pending n-step rewards.
    const { hyper, qTable, visitTable, numGhostsEncoded } = data;
    if (data.algorithm !== 'qlearning' || data.observationKeyVersion !== OBSERVATION_KEY_VERSION
      || policyMazeProblem(data, allowTransfer)
      || (data.rulesVersion !== undefined && !isRulesVersion(data.rulesVersion))
      || (!allowTransfer && (data.rulesVersion ?? ENV_RULES_VERSION) !== rulesVersion)
      || !Number.isInteger(numGhostsEncoded) || numGhostsEncoded < 0
      || (currentNumGhosts !== undefined && currentNumGhosts !== numGhostsEncoded)
      || !hyper || typeof hyper !== 'object' || Array.isArray(hyper)
      || ![hyper.alpha, hyper.gamma, hyper.epsilon, hyper.epsilonDecay, hyper.epsilonMin].every(Number.isFinite)
      || Object.values(hyper).some(v => v !== undefined && !Number.isFinite(v))
      || (hyper.nStep !== undefined && (!Number.isInteger(hyper.nStep) || hyper.nStep < 1))
      || !qTable || typeof qTable !== 'object' || Array.isArray(qTable)
      || (visitTable !== undefined && (!visitTable || typeof visitTable !== 'object' || Array.isArray(visitTable)))) {
      return false;
    }
    const rows = new Map<number, [Float32Array, Uint32Array]>();
    for (const [keyStr, values] of Object.entries(qTable)) {
      const key = stringToObservationKey(keyStr);
      const visits = visitTable?.[keyStr];
      if (key === null || !Array.isArray(values) || values.length !== ACTIONS.length
        || !values.every(v => Number.isFinite(v) && Number.isFinite(Math.fround(v)))
        || (visitTable && (!Array.isArray(visits) || visits.length !== ACTIONS.length
          || !visits.every(v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff)))) return false;
      rows.set(key, [new Float32Array(values), visits ? new Uint32Array(visits) : new Uint32Array(ACTIONS.length)]);
    }

    // Keep the live exploration schedule when warm-starting from a policy.
    const liveExploration = {
      epsilon: this.hyper.epsilon,
      epsilonDecay: this.hyper.epsilonDecay,
      epsilonMin: this.hyper.epsilonMin,
      endgameEpsilon: this.hyper.endgameEpsilon,
      endgameBucketThreshold: this.hyper.endgameBucketThreshold,
      epsilonMinDecay: this.hyper.epsilonMinDecay,
      epsilonMinFloor: this.hyper.epsilonMinFloor,
    };
    this.hyper = { ...data.hyper, ...liveExploration };
    this.loadedNumGhosts = numGhostsEncoded;
    this.trainedNumGhosts = numGhostsEncoded;
    this.discardPendingTransitions();
    this.q.clear();
    this.visits.clear();
    for (const [key, [values, visits]] of rows) {
      this.q.set(key, values);
      this.visits.set(key, visits);
    }
    return true;
  }

  /** The table is packed into flat arrays: a long run has hundreds of thousands of states. */
  saveTrainingState() {
    const keys = new Float64Array(this.q.size);
    const q = new Float32Array(this.q.size * 4);
    const visits = new Uint32Array(this.q.size * 4);
    let i = 0;
    for (const [key, values] of this.q) {
      keys[i] = key;
      q.set(values, i * 4);
      const counts = this.visits.get(key);
      if (counts) visits.set(counts, i * 4);
      i += 1;
    }
    return {
      algorithm: 'tabular' as const,
      hyper: { ...this.hyper },
      keys, q, visits,
      pending: this.nStepBuffer.snapshot(),
      loadedNumGhosts: this.loadedNumGhosts,
      trainedNumGhosts: this.trainedNumGhosts,
    };
  }

  /** Continue exactly from saveTrainingState(). */
  restoreTrainingState(state: TabularTrainingState): void {
    this.hyper = { ...state.hyper };
    this.q.clear();
    this.visits.clear();
    state.keys.forEach((key, i) => {
      this.q.set(key, state.q.slice(i * 4, i * 4 + 4));
      this.visits.set(key, state.visits.slice(i * 4, i * 4 + 4));
    });
    this.nStepBuffer.restore(state.pending);
    this.loadedNumGhosts = state.loadedNumGhosts;
    this.trainedNumGhosts = state.trainedNumGhosts;
  }
}
