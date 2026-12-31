/**
 * Linear Approximation Q-Learning Agent
 *
 * Q(s, a) = w · f(s, a) with a SINGLE weight vector shared across actions and
 * ACTION-CONDITIONED features (D8).
 *
 * The previous design was Q(s, a) = w_a · f(s): four per-action weight vectors
 * over state-only features. That is structurally incapable of navigation — every
 * action saw the *same* feature vector, so no weight setting could express
 * "move toward the pellet" or "don't step into the ghost"; the agent could only
 * learn fixed action priors (e.g. "prefer up"). Its features didn't include
 * nearestPelletDir at all. This is why the linear agent never won.
 *
 * The fix follows the classic approximate-Q Pac-Man formulation (Berkeley
 * CS188): each feature describes what the world looks like AFTER taking the
 * candidate action — does it move toward the pellet, does it put a dangerous
 * ghost within a step, does it walk into a wall. A single shared weight vector
 * means "a ghost one step away is bad" is learned once, from every action's
 * experience, instead of four times independently.
 *
 * Features (all in ~[0,1]; see extractFeatures for the pinned order):
 * - Bias term (constant 1)
 * - Moves into a wall (from wallMask)
 * - Moves toward the nearest pellet (action === BFS first-step direction)
 * - Distance to nearest pellet (state; shifts all actions equally)
 * - Dangerous ghost within 1 tile after the move
 * - Dangerous ghost within 2 tiles after the move
 * - Distance to the nearest dangerous ghost after the move
 * - Moves toward a nearby edible ghost (chase opportunity)
 * - Reverses the previous action (oscillation signal)
 *
 * D9: bootstrapping max_a Q(s', a) off the SAME weights being updated is one
 * leg of the "deadly triad" (linear FA + bootstrapping + off-policy) — every
 * update nudges the very estimate used as next update's target, so the online
 * weights can oscillate indefinitely instead of settling (observed: an 8-min
 * bench's per-checkpoint win rate swinging 0%↔27%, not a monotone climb). The
 * fix (target network, DQN-style) is a second weight vector, wTarget, that
 * only gets synced from the live w every targetSyncSteps update() calls; the
 * TD target is computed off wTarget while the live w keeps updating every
 * step. Decouples "what we're chasing" from "what we're updating" long enough
 * for the chase to actually converge. act()/peekMaxQ() always use the live w
 * — only the bootstrap target is delayed.
 */

import { isRoutePlanner, type RoutePlanner } from '../env/survivalPlanner';
import { escapeFeatureWidth, type EscapeFeatures } from '../env/escapeRoutes';
import { type Observation, PELLET_SEARCH_RADIUS } from '../env/observation';
import { type Action, ACTIONS, DIRECTIONS, DIR_VEC, reverseAction } from '../engine/types';
import type { GreedyTieBreak } from './qlearning';
import { fromLegacy, isActionSet, NO_ACTION_FILTER, type ActionSet, type ActionSets } from './actionSets';
import { NStepReturnBuffer, type NStepTransition } from './nStep';
import { mazeFingerprint, policyMazeProblem } from '../mazes/mazes';
import { ENV_RULES_VERSION, isRulesVersion, type RulesVersion } from '../env/rulesVersion';

export interface LinearQHyperParams {
  alpha: number;        // Learning rate for weight updates
  gamma: number;        // Discount factor
  epsilon: number;      // Current exploration rate
  epsilonDecay: number; // Per-episode decay multiplier
  epsilonMin: number;   // Minimum epsilon floor
  endgameEpsilon?: number;
  endgameBucketThreshold?: number;
  /**
   * L2 regularization parameter. Prevents weights from growing unbounded.
   * lambda * ||w||² is added to the loss. Common values: 0 (off), 0.0001.
   */
  lambda?: number;
  /**
   * D9: sync interval (in update() calls) for the target weight vector used
   * to bootstrap the TD target. undefined or 0 disables it — bootstraps off
   * the live online weights (D8 behavior). See LinearQLearningAgent header
   * for why this exists.
   */
  targetSyncSteps?: number;
  /** Number of rewards to include before bootstrapping (default: 1). */
  nStep?: number;
}

export interface SerializedLinearPolicy {
  algorithm: 'linear-qlearning';
  /** Candidate actions while training and in greedy play. Written since Dec 20
   *  2026, always as a pair, and never together with the legacy fields below. */
  trainActions?: ActionSet;
  playActions?: ActionSet;
  /** Legacy (read only): one switch for both purposes. Absent: false. */
  routeGuard?: boolean;
  /** Legacy: absent in files written before the Dec 2026 planner study: 'escape'. */
  routePlanner?: RoutePlanner;
  /** Legacy: planner for greedy play when it differs from the training
   *  planner. Absent: play uses `routePlanner`. */
  playPlanner?: RoutePlanner;
  /** True when the weights include the §1 escape-route features; the
   *  environment must then set `escapeFeatures`. 'depth': only the first
   *  (schema 10). Absent: false. */
  escapeFeatures?: EscapeFeatures;
  motionFeatures?: boolean;
  mazeId: string;
  mazeFingerprint?: string;
  rulesVersion?: number;
  timestamp: string;
  numGhostsEncoded: number;
  version: number; // Feature schema version, bump if features change
  hyper: LinearQHyperParams;
  /**
   * v4+: a single shared weight vector, serialized as weights[0] (the outer
   * array is kept for shape compatibility with pre-v4 files, which stored one
   * vector per action; those are discarded on load via the version check).
   */
  weights: number[][];
}

export const NUM_FEATURES = 9;

// wallMask bit index per action. The mask is built in encodeObservation's CARD
// order (N/E/S/W → bits 0-3) while actions are DIRECTIONS order (up/down/left/
// right), so the mapping is not the identity: up→bit0, down→bit2, left→bit3,
// right→bit1.
const WALL_BIT_FOR_ACTION = [0, 2, 3, 1];

// Bumped 1→2 (D5.8): all features normalized to ~[0,1].
// Bumped 2→3 (D5.9): distance features use the continuous distances carried on
// the observation instead of re-discretized buckets.
// Bumped 3→4 (D8): action-conditioned features + single shared weight vector
// (see the file header). v3 policies stored four state-only-feature vectors;
// their weights are meaningless under the new features and are discarded on load.
// Bumped 4→5 (2026-07-28): the feature SET is unchanged from v4, but feature 1
// reads the now tunnel-aware wallMask (OBSERVATION_KEY_VERSION 10), so v4
// weights were fitted against a different signal at tunnel mouths and are
// discarded on load.
//
// D11 attempted a larger v5 here — action-conditioned pellet distance, pellet
// on the destination tile, dead-end and escape-breadth features — and both
// variants regressed. A 2026-07-29 rescue probe still converged to the same
// "clear everything but the last two pellets" attractor after far-pellet
// direction removed all sentinel observations. The horizon was a large
// baseline defect, but correlated features / linear TD dynamics are a second
// cause. Do not restore D11 unchanged.
// Bumped 5→6 (2026-07-29): nearestPelletDir now resolves far reachable pellets
// instead of returning sentinel 4, changing feature 2's meaning. Five-seed,
// four-panel confirmation: 33.72–36.79% mean greedy wins versus 27.75% bounded.
export const MOTION_FEATURE_SCHEMA_VERSION = 12;
export const FEATURE_SCHEMA_VERSION = 6;
export const CORRIDOR_FEATURE_SCHEMA_VERSION = 7;
// Optional escape-route features (ML_INDEPENDENCE_PLAN §1, Dec 2026) append
// ESCAPE_FEATURES_PER_ACTION values after the base (and corridor) features.
// The default schema stays 6, so existing policies load unchanged.
export const ESCAPE_FEATURE_SCHEMA_VERSION = 8;
export const CORRIDOR_ESCAPE_FEATURE_SCHEMA_VERSION = 9;
// Escape depth alone (phase 2B arm C); not combined with the corridor feature.
export const ESCAPE_DEPTH_FEATURE_SCHEMA_VERSION = 10;
const CORRIDOR_MARGIN_SCALE = 12;

// D5.8: normalization constants. Linear FA + bootstrapping + off-policy is the
// "deadly triad" — it has no convergence guarantee, and a mix of raw-magnitude
// features with normalized ones lets the big features dominate updates so a
// stable tabular α can diverge here. Keeping every feature in ~[0,1] bounds each
// gradient term by α·tdError, the standard precondition for stable linear TD.
// PELLET_DIST_MAX = radius+1; farther distances and "none reachable" map to 1.0.
const PELLET_DIST_MAX = PELLET_SEARCH_RADIUS + 1;
const GHOST_DIST_MAX = 20;  // distances at/over this (incl. absent = ∞) clamp to 1.0
// Edible ghosts beyond this Manhattan distance aren't worth steering toward —
// the frightened timer (default 20 steps) would expire before we got there.
const EDIBLE_CHASE_RADIUS = 8;

/**
 * Extract the action-conditioned feature vector f(s, a). All features are in
 * ~[0,1] (the bias is exactly 1) so no single feature dominates the update.
 *
 * Ghost "after the move" distances are computed from nearestGhostRel: if the
 * move is blocked by a wall the env keeps Pac-Man in place, so the post-move
 * offsets equal the current ones in that case.
 */
export function extractFeatures(obs: Observation, action: Action, corridorExitFeature = false,
  escapeFeatures: EscapeFeatures = false, motionFeatures = false): Float32Array {
  const features = new Float32Array(featureCount(corridorExitFeature, escapeFeatures, motionFeatures));
  // 0: Bias term
  features[0] = 1.0;

  // 1: Moves into a wall (the env turns this into a no-op under 'stay').
  // v10: the mask is now tunnel-aware, so this no longer fires on the legal
  // move that crosses the maze through a tunnel mouth.
  const blocked = (obs.wallMask & (1 << WALL_BIT_FOR_ACTION[action])) !== 0;
  features[1] = blocked ? 1.0 : 0.0;

  // 2: Moves toward the nearest pellet (BFS first-step direction; the v9 key
  // aligned nearestPelletDir with the action space, so equality is the test).
  features[2] = action === obs.nearestPelletDir ? 1.0 : 0.0;

  // 3: Distance to the nearest pellet (state feature — identical for all
  // actions, so it never changes the argmax; it carries the value baseline).
  features[3] = Math.min(obs.nearestPelletDist, PELLET_DIST_MAX) / PELLET_DIST_MAX;

  // Post-move ghost geometry. Pac-Man's move shifts every ghost offset by
  // −DIR_VEC[action]; a wall-blocked move leaves the offsets unchanged.
  const v = DIR_VEC[DIRECTIONS[action]];
  let dangerDistAfter = Infinity;
  let edibleApproach = 0;
  for (const slot of obs.nearestGhostRel) {
    if (!slot) continue;
    const distNow = Math.abs(slot.dx) + Math.abs(slot.dy);
    const distAfter = blocked
      ? distNow
      : Math.abs(slot.dx - v.x) + Math.abs(slot.dy - v.y);
    if (slot.edible) {
      if (distNow <= EDIBLE_CHASE_RADIUS && distAfter < distNow) edibleApproach = 1;
    } else if (distAfter < dangerDistAfter) {
      dangerDistAfter = distAfter;
    }
  }

  // 4: Dangerous ghost within 1 tile after the move — the "this step can kill
  // me next tick" indicator (distAfter 0 also covers stepping onto the ghost).
  features[4] = dangerDistAfter <= 1 ? 1.0 : 0.0;

  // 5: Dangerous ghost within 2 tiles after the move (the ghost moves too).
  features[5] = dangerDistAfter <= 2 ? 1.0 : 0.0;

  // 6: Distance to the nearest dangerous ghost after the move (absent → 1.0,
  // i.e. maximally safe).
  features[6] = Math.min(dangerDistAfter, GHOST_DIST_MAX) / GHOST_DIST_MAX;

  // 7: Moves toward a nearby edible ghost (chase opportunity).
  features[7] = edibleApproach;

  // 8: Reverses the previous action (soft oscillation signal, mirrors the
  // env's reversePenalty).
  features[8] = obs.lastAction >= 0 && action === reverseAction(obs.lastAction as Action) ? 1.0 : 0.0;

  if (corridorExitFeature) {
    const margin = obs.corridorExitMargins?.[action] ?? 0;
    features[NUM_FEATURES] = Math.max(-1, Math.min(1, margin / CORRIDOR_MARGIN_SCALE));
  }
  if (escapeFeatures) {
    // Escape depth, tie for best depth, escape breadth, threat arrival time
    // and ghost-aware pellet distance for this move; zero when absent.
    const base = NUM_FEATURES + Number(corridorExitFeature);
    const values = obs.escapeActionFeatures;
    const width = escapeFeatureWidth(escapeFeatures);
    for (let k = 0; k < width; k++) {
      features[base + k] = values?.[action * width + k] ?? 0;
    }
  }
  if (motionFeatures) {
    const inputs = obs.motionActionFeatures;
    if (inputs?.length !== 24) throw new Error('Motion policy requires local motion observations');
    for (let k = 0; k < 6; k++) features[NUM_FEATURES + k] = inputs[action * 6 + k];
  }
  return features;
}

export function featureCount(corridorExitFeature = false, escapeFeatures: EscapeFeatures = false, motionFeatures = false): number {
  if (motionFeatures) {
    if (escapeFeatures || corridorExitFeature) throw new Error('Motion inputs exclude route features');
    return NUM_FEATURES + 6;
  }
  return NUM_FEATURES + Number(corridorExitFeature) + escapeFeatureWidth(escapeFeatures);
}

/** Everything a linear agent needs to continue training exactly. A policy file
 *  holds only the weights and settings, so loading one is a warm start. */
export type LinearTrainingState = ReturnType<LinearQLearningAgent['saveTrainingState']>;

export class LinearQLearningAgent {
  /**
   * The shared weight vector (D8): Q(s, a) = w · f(s, a). One vector for all
   * four actions — action differences come from the action-conditioned
   * features, so every experience improves every action's estimate.
   */
  /**
   * Tie-break this agent should be evaluated with — `random`, unlike the
   * tabular agent's `pellet`.
   *
   * 9b0a880 made this agent honor the shared `pellet` default on the reasoning
   * that ties were vanishingly rare. Under the v4 feature set they were not:
   * 1.7% of multi-action decisions on a converged policy were exact ties,
   * because `features[0]` (bias) and the then-state-only `features[3]` were
   * action-independent and cancelled in the argmax, leaving mostly binary
   * indicators — two actions sharing an (is-pellet-dir, ghost-bucket,
   * is-reverse) profile scored exactly equal. D11 attempted additional
   * action-conditioned features but regressed; the bench reports `tie%` per
   * evaluation so the rate stays visible without treating fewer ties as success.
   *
   * Resolving those ties deterministically (pellet direction, else lowest tied
   * action) locks recurring states into cycles. Measured on seed 7, 8 min,
   * tie-break the only variable: mean eval win rate 27.39% (random) vs 21.33%
   * (pellet), best checkpoint 37.0% vs 27.0%, and average eval episode length
   * 362.4 vs 396.0 — the agent dawdles and times out instead of finishing.
   * Training win rate was identical (10.27% vs 10.28%), confirming the effect
   * is purely in evaluation. Random tie-breaking is doing real work here:
   * breaking symmetry so the greedy rollout cannot cycle.
   */
  readonly defaultEvalTieBreak: GreedyTieBreak = 'random';
  readonly w: Float32Array;
  // D9: target network for the TD bootstrap — see the file header. Starts
  // equal to w (zero-init) so the first targetSyncSteps updates behave
  // identically to no target network.
  private readonly wTarget: Float32Array;
  private stepsSinceSync = 0;
  private readonly nStepBuffer = new NStepReturnBuffer((transitions) => this.applyNStep(transitions));

  hyper: LinearQHyperParams;
  loadedNumGhosts: number | null = null;
  trainedNumGhosts: number | null = null;

  /** Candidate actions for exploration and the Bellman target. */
  trainActions: ActionSet;
  /** Candidate actions for greedy play (evaluation, watch). */
  playActions: ActionSet;

  constructor(hyper: LinearQHyperParams, readonly corridorExitFeature = false,
    private readonly defaultActions: ActionSets = NO_ACTION_FILTER, readonly escapeFeatures: EscapeFeatures = false,
    readonly motionFeatures = false) {
    if (corridorExitFeature && escapeFeatures === 'depth') throw new Error('escapeFeatures=depth has no schema with corridorExitFeature');
    // A GUI reset must preserve all-legal play for a motion checkpoint.
    if (motionFeatures) this.defaultActions = NO_ACTION_FILTER;
    this.trainActions = this.defaultActions.train;
    this.playActions = this.defaultActions.play;
    this.w = new Float32Array(featureCount(corridorExitFeature, escapeFeatures, motionFeatures));
    this.wTarget = new Float32Array(this.w.length);
    this.hyper = { ...hyper };
    // D5.1: weights start at zero (Float32Array is zero-filled), for full
    // reproducibility. Linear Q-learning needs no symmetry-breaking — greedy
    // ties are broken by the seeded RNG in act() — so a Math.random() init
    // would only make same-seed training runs diverge.
  }

  setHyperparameter(key: 'alpha' | 'gamma' | 'epsilon' | 'epsilonDecay', value: number): void {
    this.hyper[key] = value;
  }

  /**
   * Max Q-value over the four actions for the current observation. Backs the
   * Q-value overlay, mirroring the tabular agent's peekMaxQ (D5.9). Unlike the
   * tabular version this never returns null for an "unseen" state — linear FA
   * generalizes, so every observation has a defined value (0 at zero-init).
   */
  peekMaxQ(obs: Observation): number | null {
    let mx = -Infinity;
    for (const a of ACTIONS) {
      const q = this.qValue(obs, a);
      if (q > mx) mx = q;
    }
    return Number.isFinite(mx) ? mx : null;
  }

  /**
   * Compute Q(s, a) = w · f(s, a) against the live online weights.
   */
  private qValue(obs: Observation, action: Action): number {
    return this.qValueWith(this.w, obs, action);
  }

  private qValueWith(weights: Float32Array, obs: Observation, action: Action): number {
    const features = extractFeatures(obs, action, this.corridorExitFeature, this.escapeFeatures, this.motionFeatures);
    let q = 0;
    for (let i = 0; i < this.w.length; i++) {
      q += weights[i] * features[i];
    }
    return q;
  }

  act(obs: Observation, legalActions: Action[], random: () => number, tieBreak: GreedyTieBreak = 'random'): Action {
    if (legalActions.length === 0) return ACTIONS[0];

    // State-conditional ε floor for endgame
    let effectiveEps = this.hyper.epsilon;
    const endgameEps = this.hyper.endgameEpsilon ?? 0;
    const threshold = this.hyper.endgameBucketThreshold ?? 0;
    if (endgameEps > effectiveEps && obs.pelletsRemainingBucket <= threshold) {
      effectiveEps = endgameEps;
    }

    // ε-greedy action selection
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

    // Greedy: pick the action with the highest Q-value over its OWN features.
    const qByAction = new Map<number, number>();
    let bestValue = -Infinity;
    for (const a of legalActions) {
      const q = this.qValue(obs, a);
      qByAction.set(a, q);
      if (q > bestValue) bestValue = q;
    }

    const bestActions = legalActions.filter((a) => qByAction.get(a) === bestValue);
    if (bestActions.length === 1) return bestActions[0];
    if (tieBreak === 'pellet') {
      const pelletDir = obs.nearestPelletDir;
      if (pelletDir >= 0 && pelletDir <= 3 && bestActions.includes(pelletDir as Action)) {
        return pelletDir as Action;
      }
    }
    // The linear agent has no per-state visit counts. Both deterministic modes
    // therefore use the lowest tied action as their stable fallback.
    if (tieBreak !== 'random') {
      let best = bestActions[0];
      for (const action of bestActions) if (action < best) best = action;
      return best;
    }
    return bestActions[Math.floor(random() * bestActions.length)] ?? legalActions[0];
  }

  update(
    obs: Observation,
    action: Action,
    reward: number,
    nextObs: Observation,
    done: boolean,
    nextLegalActions: Action[] = [...ACTIONS],
    tdClip = 0,
  ): void {
    this.nStepBuffer.push(
      { obs, action, reward, nextObs, done, nextLegalActions, tdClip },
      this.hyper.nStep ?? 1,
    );
  }

  private applyNStep(transitions: readonly NStepTransition[]): void {
    const first = transitions[0];
    const last = transitions[transitions.length - 1];
    const features = extractFeatures(first.obs, first.action, this.corridorExitFeature, this.escapeFeatures, this.motionFeatures);
    const currentQ = this.qValue(first.obs, first.action);

    // D9: bootstrap off the target weights (frozen between syncs) when
    // enabled, else off the live weights (D8 behavior, targetSyncSteps unset).
    const targetSyncSteps = this.hyper.targetSyncSteps ?? 0;
    const bootstrapWeights = targetSyncSteps > 0 ? this.wTarget : this.w;

    // Compute best next Q-value over the next state's own per-action features.
    let bestNextQ = 0;
    if (!last.done && last.nextLegalActions.length > 0) {
      let bestValue = -Infinity;
      for (const a of last.nextLegalActions) {
        bestValue = Math.max(bestValue, this.qValueWith(bootstrapWeights, last.nextObs, a));
      }
      bestNextQ = bestValue;
    }

    // n-step TD target: Σ γⁱrᵢ + γⁿ max_a Q(sₙ, a). A terminal sequence
    // has no bootstrap, including each short suffix flushed at episode end.
    let target = 0;
    let discount = 1;
    for (const transition of transitions) {
      target += discount * transition.reward;
      discount *= this.hyper.gamma;
    }
    if (!last.done) target += discount * bestNextQ;
    const residual = target - currentQ;
    // Huber gradient on the prediction error, leaving rewards and TD targets
    // intact. A late terminal update could invert the pellet-direction weight
    // in an otherwise strong policy (Dec 15, unbounded 2,000-episode smoke).
    const limit = first.tdClip ?? 0;
    const tdError = limit > 0 ? Math.max(-limit, Math.min(limit, residual)) : residual;

    // Update the shared weights: w := w + α · (δ · f(s,a) − λ · w)
    // D5.2: the L2 decay is scaled by α (standard SGD weight decay). Inert at
    // the default λ=0; matters once a user sets λ.
    const alpha = this.hyper.alpha;
    const lambda = this.hyper.lambda ?? 0;
    for (let i = 0; i < this.w.length; i++) {
      this.w[i] = this.w[i] + alpha * (tdError * features[i] - lambda * this.w[i]);
    }

    // D9: periodically snap the target to the (now-updated) live weights.
    if (targetSyncSteps > 0) {
      this.stepsSinceSync++;
      if (this.stepsSinceSync >= targetSyncSteps) {
        this.wTarget.set(this.w);
        this.stepsSinceSync = 0;
      }
    }
  }

  endEpisode(): void {
    this.hyper.epsilon = Math.max(this.hyper.epsilonMin, this.hyper.epsilon * this.hyper.epsilonDecay);
  }

  discardPendingTransitions(): void {
    this.nStepBuffer.clear();
  }

  reset(): void {
    // D5.1: zero-init (see constructor) for deterministic restarts.
    this.trainActions = this.defaultActions.train;
    this.playActions = this.defaultActions.play;
    this.w.fill(0);
    this.wTarget.fill(0);
    this.stepsSinceSync = 0;
    this.nStepBuffer.clear();
    this.trainedNumGhosts = null;
    this.loadedNumGhosts = null;
  }

  setTrainedNumGhosts(n: number): void {
    if (this.trainedNumGhosts !== null && this.trainedNumGhosts !== n) {
      console.warn(
        `[LinearQLearningAgent] setTrainedNumGhosts(${n}) ignored: weights already pinned to ${this.trainedNumGhosts}. ` +
        'Call reset() first to retrain against a different ghost count.',
      );
      return;
    }
    this.trainedNumGhosts = n;
  }

  private get featureSchemaVersion(): number {
    if (this.motionFeatures) return MOTION_FEATURE_SCHEMA_VERSION;
    if (this.escapeFeatures === 'depth') return ESCAPE_DEPTH_FEATURE_SCHEMA_VERSION;
    if (this.escapeFeatures) return this.corridorExitFeature ? CORRIDOR_ESCAPE_FEATURE_SCHEMA_VERSION : ESCAPE_FEATURE_SCHEMA_VERSION;
    return this.corridorExitFeature ? CORRIDOR_FEATURE_SCHEMA_VERSION : FEATURE_SCHEMA_VERSION;
  }

  serialize(mazeId: string, numGhostsEncoded: number, rulesVersion: RulesVersion = ENV_RULES_VERSION): SerializedLinearPolicy {
    return {
      algorithm: 'linear-qlearning',
      trainActions: this.trainActions,
      playActions: this.playActions,
      ...(this.motionFeatures ? { motionFeatures: true } : {}),
      ...(this.escapeFeatures ? { escapeFeatures: this.escapeFeatures } : {}),
      mazeId,
      mazeFingerprint: mazeFingerprint(mazeId),
      rulesVersion,
      timestamp: new Date().toISOString(),
      numGhostsEncoded: this.trainedNumGhosts ?? numGhostsEncoded,
      version: this.featureSchemaVersion,
      weights: [Array.from(this.w)],
      hyper: this.hyper,
    };
  }

  /** Load a compatible policy. Returns false when its feature/environment
   *  metadata cannot be used by the current agent. */
  load(data: SerializedLinearPolicy, currentNumGhosts?: number, allowTransfer = false, rulesVersion: RulesVersion = ENV_RULES_VERSION): boolean {
    const actions = loadedActionSets(data);
    if (!actions
      || policyMazeProblem(data, allowTransfer)
      || (data.rulesVersion !== undefined && !isRulesVersion(data.rulesVersion))
      || (!allowTransfer && (data.rulesVersion ?? ENV_RULES_VERSION) !== rulesVersion)
      || (data.motionFeatures ?? false) !== this.motionFeatures
      || (this.motionFeatures && (actions.train !== 'none' || actions.play !== 'none'))
      || (data.escapeFeatures ?? false) !== this.escapeFeatures
      || data.version !== this.featureSchemaVersion
      || (currentNumGhosts !== undefined && data.numGhostsEncoded !== undefined
        && data.numGhostsEncoded !== currentNumGhosts)) return false;
    if (data.numGhostsEncoded !== undefined
      && (!Number.isInteger(data.numGhostsEncoded) || data.numGhostsEncoded < 0)) return false;
    const weights = data.weights?.[0];
    if (!Array.isArray(data.weights) || data.weights.length !== 1
      || !Array.isArray(weights) || weights.length !== this.w.length
      || Array.from(weights).some((value) => !Number.isFinite(value) || !Number.isFinite(Math.fround(value)))) {
      return false;
    }
    const hyper = data.hyper;
    if (!hyper || typeof hyper !== 'object' || Array.isArray(hyper)
      || ![hyper.alpha, hyper.gamma, hyper.epsilon, hyper.epsilonDecay, hyper.epsilonMin].every(Number.isFinite)
      || (hyper.nStep !== undefined && (!Number.isInteger(hyper.nStep) || hyper.nStep < 1))
      || Object.values(hyper).some((value) => value !== undefined && !Number.isFinite(value))) {
      return false;
    }

    this.hyper = {
      ...hyper,
      epsilon: this.hyper.epsilon,
      epsilonDecay: this.hyper.epsilonDecay,
      epsilonMin: this.hyper.epsilonMin,
      endgameEpsilon: this.hyper.endgameEpsilon,
      endgameBucketThreshold: this.hyper.endgameBucketThreshold,
    };
    this.trainActions = actions.train;
    this.playActions = actions.play;
    this.loadedNumGhosts = data.numGhostsEncoded ?? null;
    this.trainedNumGhosts = data.numGhostsEncoded ?? null;
    this.w.set(weights);
    this.discardPendingTransitions();
    // D9: a policy file has no target weights, so loading one is a warm start:
    // sync the target to the loaded weights rather than leave a stale/zero
    // target fighting them. restoreTrainingState() keeps the real target.
    this.wTarget.set(this.w);
    this.stepsSinceSync = 0;
    return true;
  }

  saveTrainingState() {
    return {
      algorithm: 'linear' as const,
      version: this.featureSchemaVersion,
      hyper: { ...this.hyper },
      w: this.w.slice(),
      wTarget: this.wTarget.slice(),
      stepsSinceSync: this.stepsSinceSync,
      pending: this.nStepBuffer.snapshot(),
      trainActions: this.trainActions,
      playActions: this.playActions,
      loadedNumGhosts: this.loadedNumGhosts,
      trainedNumGhosts: this.trainedNumGhosts,
    };
  }

  /** Continue exactly from saveTrainingState(). Throws when the features differ. */
  restoreTrainingState(state: LinearTrainingState): void {
    if (state.version !== this.featureSchemaVersion || state.w.length !== this.w.length) {
      throw new Error(`training state has feature schema ${state.version}; this agent uses ${this.featureSchemaVersion}`);
    }
    this.hyper = { ...state.hyper };
    this.w.set(state.w);
    this.wTarget.set(state.wTarget);
    this.stepsSinceSync = state.stepsSinceSync;
    this.nStepBuffer.restore(state.pending);
    this.trainActions = state.trainActions;
    this.playActions = state.playActions;
    this.loadedNumGhosts = state.loadedNumGhosts;
    this.trainedNumGhosts = state.trainedNumGhosts;
  }
}

/** The action sets a policy file asks for, or null when they are malformed or
 *  mix the explicit pair with legacy fields. Legacy files keep their behavior:
 *  earlier weight files and the frozen teacher, with no guard, used all legal
 *  actions for both purposes. */
export function loadedActionSets(data: Pick<SerializedLinearPolicy, 'trainActions' | 'playActions' | 'routeGuard' | 'routePlanner' | 'playPlanner'>): ActionSets | null {
  const legacy = data.routeGuard !== undefined || data.routePlanner !== undefined || data.playPlanner !== undefined;
  if (data.trainActions !== undefined || data.playActions !== undefined) {
    return !legacy && isActionSet(data.trainActions) && isActionSet(data.playActions)
      ? { train: data.trainActions, play: data.playActions } : null;
  }
  if ((data.routeGuard !== undefined && typeof data.routeGuard !== 'boolean')
    || (data.routePlanner !== undefined && !isRoutePlanner(data.routePlanner))
    || (data.playPlanner !== undefined && !isRoutePlanner(data.playPlanner))) return null;
  return fromLegacy({ routeGuard: data.routeGuard ?? false, routePlanner: data.routePlanner ?? 'escape', playPlanner: data.playPlanner ?? null });
}
