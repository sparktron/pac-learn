/**
 * Overnight headless training bench.
 *
 * Run:
 *   npx vite-node scripts/overnight-bench.ts -- [options]
 *
 * Algorithm selection:
 *   algorithm=<tabular|linear> algorithm type (default: linear)
 *     tabular: discrete Q-table with bucketed state features (~120k states)
 *     linear:  linear approximation with continuous distance features (9 weights)
 *   tdClip=<f>             linear TD error cap (0 = off). Defaults to 100 when
 *                          a training filter is requested, independent of
 *                          whether the environment supports the filter.
 *   trainActions=<none|escape|verified|endgame|verified-endgame> candidate
 *                          actions for exploration and the Bellman target;
 *                          none = every legal move (linear default:
 *                          DEFAULT_TRAINING_PRESET.trainActions; tabular: none)
 *   playActions=<same|none|escape|verified|endgame|verified-endgame> candidate
 *                          actions for greedy evaluation; same = trainActions
 *                          (linear default: DEFAULT_TRAINING_PRESET.playActions)
 *   With loadPolicy, the policy's own sets apply unless a flag overrides them.
 *   Legacy flags, not combinable with the two above (their old meaning:
 *   routeGuard=0 means none for both purposes):
 *   routeGuard=<0|1> routePlanner=<planner> playPlanner=<same|planner>
 *   corridorExitFeature=<0|1> experimental tenth linear feature (default: 0)
 *   motionFeatures=<0|1>   local heading, junctions, timers and progress, all legal moves
 *   escapeFeatures=<0|1|depth> five per-action escape-route linear features
 *                          (ML_INDEPENDENCE_PLAN §1; default: 0); depth = only
 *                          the first of them (escape depth)
 *
 * Q-learning options:
 *   alpha=<f>              learning rate (default: 0.1 tabular, 0.02 linear)
 *   gamma=<f>              discount factor (linear: 0.997, tabular: 0.99)
 *   eps=<f>                starting epsilon (default: 0.5 tabular, 0.3 linear)
 *   epsSteps=<n>           replace the per-episode decay with a schedule in
 *                          environment steps: ε falls exponentially from eps
 *                          to epsEnd at step n, continues, and stops at
 *                          epsMin. Runs whose episodes differ in length then
 *                          share the same requested rate (omit to disable).
 *   epsEnd=<f>             ε at step epsSteps (required with epsSteps)
 *   splitStreams=<0|1>     draw episode seeds from their own random stream, so
 *                          runs with one seed play the same boards whatever
 *                          their exploration draws (default: 0 = one stream)
 *   epsDecay=<f>           per-episode epsilon decay (default: 0.999997
 *                          tabular, 0.9995 linear)
 *   epsMin=<f>             epsilon floor (default: 0.20 tabular, 0.05 linear)
 *   endgameEps=<f>         state-conditional ε floor when in endgame pellet
 *                          buckets (default: 0.25 tabular, 0 linear)
 *   endgameBucket=<n>      bucket threshold (≤ this triggers endgameEps).
 *                          0=only-final, 1=late+final (default: 1)
 *   targetSyncSteps=<n>    linear agent only: TD-bootstrap target network
 *                          sync interval, in update() calls (default: 2000
 *                          for linear, 0/ignored for tabular). 0 disables it.
 *   nStep=<n>              rewards accumulated before Q-learning bootstraps
 *                          (default: 1; positive integer for both agents).
 *   epsMinDecay=<f>        tabular agent only: per-episode decay applied to
 *                          epsilonMin itself, once ε has reached it (default:
 *                          1 = disabled, epsilonMin stays fixed forever).
 *   epsMinFloor=<f>        floor the epsMinDecay above shrinks epsilonMin
 *                          toward (default: epsMin, i.e. no-op unless set
 *                          lower than epsMin).
 *
 * Environment options:
 *   rulesVersion=<1|2>     legacy v1 or strict v2 (policy version or v1 by default)
 *   maze=<id>              maze id (default: pacman-classic)
 *   pacRegionGrid=<1|3>    tabular observation region grid (default: 1;
 *                          3 enables T5's 3×3 Pac-Man region feature)
 *   ghosts=<n>             numGhosts (default: 2)
 *   maxSteps=<n>           maxEpisodeSteps (default: 1000, matching the env/GUI)
 *   ghostSpeed=<f>         ghost speed in tiles/step (default: 0.95)
 *   capture=<touch|tile>   collision detection mode (default: tile)
 *   powerPellets=<bool>    enable power pellets (default: true)
 *   illegalMove=<noop|stay> illegal-move handling (default: stay)
 *   preset=<name>          reward preset: default | ghost-hunting |
 *                          pellet-collection | survival (default: default)
 *   stepPenalty=<f>        override reward.stepPenalty
 *   reversePenalty=<f>     override reward.reversePenalty
 *   winBonus=<f>           override reward.winBonus
 *   deathPenalty=<f>       override reward.deathPenalty
 *   pelletEscalationMax=<f> override final pellet reward multiplier (min 1)
 *   shapingScale=<f>       potential-based pellet-progress scale (default: 0)
 *   shapingGamma=<f>       potential shaping discount (default: 0.997; match
 *                          gamma for policy invariance)
 *
 * Run control:
 *   seed=<n>               RNG seed (default: 7)
 *   loadPolicy=<path>      warm start: begin a new run from a policy file's
 *                          weights. Exploration rate, target weights, random
 *                          stream, episode and counters all start fresh.
 *   transferPolicy=<path>  explicitly warm start across maze geometry or rules versions
 *   resume=<outDir>        continue a stopped run exactly, in its own outDir,
 *                          from its training-state.bin. The run's flags are
 *                          reused. Only episodes, trainingSteps, durationMin
 *                          (totals for the whole run), reportEvery and
 *                          snapshotEvery may be given to change them.
 *   outDir=<path>          output directory (default: ./bench-out)
 *   reportEvery=<sec>      progress log interval in seconds (default: 60)
 *   evalEvery=<episodes>   greedy-eval interval in episodes (default: 2000; 0=off)
 *   evalEpisodes=<n>       episodes per eval panel (default: 200)
 *   evalPanels=<a,b,...>   held-out eval seed bases (default: 1000000). Panel
 *                          `b` evaluates games seeded b..b+evalEpisodes-1.
 *                          Bases must be >= evalEpisodes apart. Multiple
 *                          panels report a per-panel row plus a mean/worst
 *                          summary line — use them to tell a policy that
 *                          generalizes from one fit to the default panel.
 *   snapshotEvery=<sec>    policy snapshot interval (default: 600; 0=off)
 *   episodes=<n>           stop after N episodes (default: Infinity)
 *   trainingSteps=<n>      stop after N environment steps (default: Infinity)
 *   evalCaptureAudit=<0|1> replay captures to test every legal final action (default: 0)
 *   durationMin=<n>        stop after N minutes (default: Infinity)
 *   endgameCurriculum=<f>  probability of starting an episode in an endgame
 *                          state (0-1, default: 0 = off). When triggered, the
 *                          env clears most pellets so the agent has to learn
 *                          endgame survival directly. Eval episodes always
 *                          start from a full maze.
 *
 * Output (in outDir):
 *   policy-latest.json     most recent snapshot (rewritten periodically + at exit)
 *   training-state.bin     everything resume= needs, saved with each snapshot
 *   episodes.csv           per-episode: score / length / epsilon / qTableSize
 *   evals.csv              greedy eval rows: episode / avgScore / avgLen /
 *                          winRate / ... / panel (one row per panel per pass)
 *   summary.json           final summary including full config
 */
import { existsSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, resolve, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { PacmanEnvironment, defaultParams } from '../src/env/environment';
import { ENV_RULES_VERSION, isRulesVersion } from '../src/env/rulesVersion';
import {
  observationKey,
  observationKeyToString,
  OBSERVATION_KEY_VERSION,
  type Observation,
} from '../src/env/observation';
import { DEFAULT_EVAL_TIE_BREAK, QLearningAgent, type GreedyTieBreak, type SerializedPolicy } from '../src/rl/qlearning';
import {
  LinearQLearningAgent,
  extractFeatures,
  type SerializedLinearPolicy,
} from '../src/rl/linearQlearning';
import type { EscapeFeatures } from '../src/env/escapeRoutes';
import { type Decision, effectiveActions, policyActions, requestedActions, TrainingController, trainingTdClip } from '../src/rl/trainingController';
import { describeActionSets, fromLegacy, isActionSet, NO_ACTION_FILTER, toLegacy, type ActionSets } from '../src/rl/actionSets';
import { percentile } from '../src/rl/benchMetrics';
import { REWARD_PRESETS, type RewardConfig } from '../src/rl/rewardPresets';
import { DEFAULT_TRAINING_PRESET, initializeTrainingEpisode } from '../src/rl/trainingPreset';
import { MAZES, mazeFingerprint, policyMazeProblem } from '../src/mazes/mazes';
import { assertClean, checkCompletedRun, checkGameSeeds } from '../src/bench/integrity';
import { buildLinearAgent, readLinearPolicySchema, type LinearPolicySchema } from '../src/rl/policySchema';
import { SeededRng } from '../src/engine/prng';
import { isRoutePlanner, STALL, SURVIVAL } from '../src/env/survivalPlanner';
import { DIRECTIONS, type Action } from '../src/engine/types';
import { LINEAR_HYPER_DEFAULTS, TABULAR_HYPER_DEFAULTS } from '../src/rl/hyperDefaults';
import { checkTrainingManifest, configDifferences } from '../src/bench/manifest';
import { buildManifest, codeProvenance, environmentInfo, runtimeInfo, sha256, sha256File, trainingCodeFingerprint } from './lib/provenance';
import {
  readTrainingState, resumeArgs, TRAINING_STATE_FILE, TRAINING_STATE_SCHEMA, trimCsvs, writeTrainingState,
  type TrainingState,
} from './lib/trainingState';

// ---------- arg parsing ----------
let args = new Map<string, string>();
for (const raw of process.argv.slice(2)) {
  if (raw === '--') continue;
  if (raw === '--diagnostic-log') {
    args.set('diagnosticLog', 'true');
    continue;
  }
  const eq = raw.indexOf('=');
  if (eq <= 0) {
    throw new Error(`Unsupported argument: ${raw} (use key=value)`);
  }
  args.set(raw.slice(0, eq).replace(/^-+/, ''), raw.slice(eq + 1));
}
// Everything below sees a resumed run's own flags, as if it were starting.
const resumed = ((): TrainingState | null => {
  const dir = args.get('resume');
  if (dir === undefined) return null;
  const state = readTrainingState(join(resolve(dir), TRAINING_STATE_FILE));
  args = resumeArgs(state.args, args);
  args.set('outDir', dir);
  return state;
})();
// Track options the parser actually read. A typo in an experiment arm used
// to run the control silently (including requests for unsupported ghost AI).
const unread = new Set(args.keys());
const option = (k: string) => {
  unread.delete(k);
  return args.get(k);
};
const arg = (k: string, def: string): string => option(k) ?? def;
const checkRunDir = option('checkRun');
const num = (k: string, def: number): number => {
  const v = option(k);
  if (v === undefined) return def;
  // Reject non-numeric values loudly rather than coercing to NaN. A NaN here
  // poisons every subsequent Q-update silently — training looks like it's
  // running, scores stay flat, no error message ever surfaces.
  // Note: we abort on any explicit non-finite input even when the default is
  // Infinity (e.g. durationMin). Otherwise a typo like durationMin=abc would
  // silently fall back to "run forever".
  const n = Number(v);
  if (!Number.isFinite(n)) {
    console.error(`[abort] CLI arg ${k}=${v} is not a finite number`);
    process.exit(1);
  }
  return n;
};

// ---------- reward presets ----------
// EMPIRICALLY VALIDATED (via sweep-01→sweep-02→sweep-03→final-1hr):
// - 'default' preset ONLY viable option (0% wins with pellet-collection over 162M episodes)
// - With endgameCurriculum=0.90 + endgameEps=0.25 + alpha=0.1, achieves 0.676% win rate
//   (sweep-03 discovered alpha=0.1 critical: 2.7× improvement over alpha=0.2)
// - Other presets (ghost-hunting, pellet-collection, survival) do not converge to winning
//
// The 'default' preset's high winBonus (1000 vs others' 100-300) is critical to pushing
// the agent to actually finish mazes rather than settling on safe partial strategies.
// Reward presets are the shared REWARD_PRESETS from src/rl/rewardPresets.ts
// (D5.11) so the bench, App, and presetBench.test can't drift. See that module
// for the empirical notes on why 'default' is the only win-converging preset.

// ---------- arg parsing ----------
// Algorithm selection
const algorithmName = arg('algorithm', DEFAULT_TRAINING_PRESET.algorithm);
if (algorithmName !== 'tabular' && algorithmName !== 'linear') {
  console.error(`[abort] algorithm=${algorithmName} unrecognized (use tabular or linear)`);
  process.exit(1);
}
const algorithm = algorithmName as 'tabular' | 'linear';

const warmStartPath = option('loadPolicy');
const transferPath = option('transferPolicy');
if (warmStartPath !== undefined && transferPath !== undefined) throw new Error('Choose either loadPolicy or transferPolicy');
const loadPath = transferPath ?? warmStartPath;
const allowTransfer = transferPath !== undefined;
const policyText = !resumed && loadPath !== undefined ? readFileSync(loadPath, 'utf8') : null;
const loadedFile: unknown = resumed ? resumed.source?.policy : policyText === null ? null : JSON.parse(policyText);
const fileSchema = ((): LinearPolicySchema | null => {
  if (loadPath === undefined || algorithm !== 'linear') return null;
  const result = readLinearPolicySchema(loadedFile, allowTransfer);
  if (result.ok) return result.schema;
  throw new Error(`Policy ${loadPath} is incompatible: ${result.reason}`);
})();
const tabularFile = ((): SerializedPolicy | null => {
  if (loadPath === undefined || algorithm !== 'tabular') return null;
  if (!loadedFile || typeof loadedFile !== 'object' || !('algorithm' in loadedFile)
    || loadedFile.algorithm !== 'qlearning') throw new Error(`Policy ${loadPath} is incompatible with tabular Q-learning`);
  const policy = loadedFile as SerializedPolicy;
  if (!MAZES.some(maze => maze.id === policy.mazeId)) throw new Error(`Policy maze "${policy.mazeId}" is not a known maze`);
  const problem = policyMazeProblem(policy, allowTransfer);
  if (problem) throw new Error(`Policy ${loadPath} is incompatible: ${problem}`);
  return policy;
})();

const sourceMaze = fileSchema?.mazeId ?? tabularFile?.mazeId;
const sourceRules = fileSchema?.rulesVersion ?? tabularFile?.rulesVersion ?? ENV_RULES_VERSION;
const rulesVersion = num('rulesVersion', sourceRules);
if (!isRulesVersion(rulesVersion)) throw new Error('rulesVersion must be 1 (legacy) or 2 (strict)');
if (loadPath !== undefined && rulesVersion !== sourceRules && !allowTransfer) {
  throw new Error(`Policy uses rules version ${sourceRules}; use transferPolicy= to train with rulesVersion=${rulesVersion}`);
}
const mazeId = arg('maze', sourceMaze ?? defaultParams.mazeId);
const geometry = mazeFingerprint(mazeId);
if (!geometry) throw new Error(`Unknown maze: ${mazeId}`);
if (sourceMaze !== undefined && mazeId !== sourceMaze && !allowTransfer) {
  throw new Error(`Policy was trained on "${sourceMaze}"; use transferPolicy= to train it on "${mazeId}"`);
}
const numGhosts    = num('ghosts', fileSchema?.numGhosts ?? tabularFile?.numGhostsEncoded ?? defaultParams.numGhosts);
const pacRegionGrid = num('pacRegionGrid', defaultParams.pacRegionGrid);
if (pacRegionGrid !== 1 && pacRegionGrid !== 3) {
  console.error(`[abort] pacRegionGrid=${pacRegionGrid} must be 1 or 3`);
  process.exit(1);
}
// 1000 to match the env/GUI default (defaultParams.maxEpisodeSteps) so headless
// training and the in-app trainer cap episodes identically. A maze has ~280
// pellets at 1 per tile (optimal path ~290 steps); the prior bench defaults (400
// then 800) capped episodes below what the GUI used, so overnight runs didn't
// reflect the in-app environment. Earlier 400 made winning structurally
// impossible (0 wins across 1.13M episodes — agent died before the last cluster).
const maxSteps     = num('maxSteps', defaultParams.maxEpisodeSteps);
const ghostSpeed   = num('ghostSpeed', defaultParams.ghostSpeed);
const captureRules = arg('capture', defaultParams.captureRules) as 'tile' | 'touch';
const powerPellets = ((): boolean => {
  // Strict boolean parse so powerPellets=0 / powerPellets=off / typos don't
  // silently enable power pellets via the prior "anything-but-false" rule.
  const v = arg('powerPellets', String(defaultParams.enablePowerPellets)).toLowerCase();
  if (v === 'true'  || v === '1' || v === 'yes' || v === 'on')  return true;
  if (v === 'false' || v === '0' || v === 'no'  || v === 'off') return false;
  console.error(`[abort] powerPellets=${v} unrecognized (use true/false)`);
  process.exit(1);
})();
const illegalMove  = arg('illegalMove', defaultParams.illegalMoveMode) as 'stay' | 'noop';
// 'default' preset is empirically better: winBonus=1000 vs pellet-collection's 300.
// pellet-collection got 0% wins over 14M episodes; default got wins within 1 hour.
const presetName   = arg('preset', DEFAULT_TRAINING_PRESET.rewardPreset);
if (!Object.prototype.hasOwnProperty.call(REWARD_PRESETS, presetName)) throw new Error(`Unknown preset: ${presetName}`);
if (!['tile', 'touch'].includes(captureRules)) throw new Error('capture must be tile or touch');
if (!['stay', 'noop'].includes(illegalMove)) throw new Error('illegalMove must be stay or noop');
if (!Number.isInteger(numGhosts) || numGhosts < 0) throw new Error('ghosts must be a nonnegative integer');
if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new Error('maxSteps must be a positive integer');
if (ghostSpeed < 0) throw new Error('ghostSpeed must be nonnegative');
const presetBase = REWARD_PRESETS[presetName];
const preset: RewardConfig = {
  ...presetBase,
  stepPenalty: num('stepPenalty', presetBase.stepPenalty),
  reversePenalty: num('reversePenalty', presetBase.reversePenalty),
  winBonus: num('winBonus', presetBase.winBonus),
  deathPenalty: num('deathPenalty', presetBase.deathPenalty),
  pelletEscalationMax: num('pelletEscalationMax', presetBase.pelletEscalationMax),
  potentialShapingScale: num('shapingScale', presetBase.potentialShapingScale),
  potentialShapingGamma: num('shapingGamma', presetBase.potentialShapingGamma),
};
if (preset.pelletEscalationMax < 1) {
  console.error(`[abort] pelletEscalationMax=${preset.pelletEscalationMax} must be at least 1`);
  process.exit(1);
}
if (preset.potentialShapingScale < 0) {
  console.error(`[abort] shapingScale=${preset.potentialShapingScale} must be non-negative`);
  process.exit(1);
}
if (preset.potentialShapingGamma < 0 || preset.potentialShapingGamma > 1) {
  console.error(`[abort] shapingGamma=${preset.potentialShapingGamma} must be in [0, 1]`);
  process.exit(1);
}

const defaultActionSets: ActionSets = algorithm === 'linear'
  ? { train: DEFAULT_TRAINING_PRESET.trainActions, play: DEFAULT_TRAINING_PRESET.playActions } : NO_ACTION_FILTER;
const legacyFlags = ['routeGuard', 'routePlanner', 'playPlanner'].filter(k => args.has(k));
const newFlags = ['trainActions', 'playActions'].filter(k => args.has(k));
if (legacyFlags.length && newFlags.length) throw new Error(`${legacyFlags.join(', ')} cannot be combined with ${newFlags.join(', ')}`);
/** The sets the flags ask for, on top of `base` (the defaults, or a loaded policy's sets). */
const requestedActionSets = (base: ActionSets): ActionSets => {
  if (legacyFlags.length) {
    const old = toLegacy(base);
    const guard = arg('routeGuard', old.routeGuard ? '1' : '0');
    if (!['0', '1'].includes(guard)) throw new Error('routeGuard must be 0 or 1');
    const routePlanner = arg('routePlanner', old.routePlanner);
    if (!isRoutePlanner(routePlanner)) throw new Error('routePlanner must be escape, verified, endgame or verified-endgame');
    const playPlanner = arg('playPlanner', old.playPlanner ?? 'same');
    if (playPlanner !== 'same' && !isRoutePlanner(playPlanner)) throw new Error('playPlanner must be same or a route planner');
    return fromLegacy({ routeGuard: guard === '1', routePlanner, playPlanner: playPlanner === 'same' ? null : playPlanner });
  }
  const train = arg('trainActions', base.train);
  if (!isActionSet(train)) throw new Error('trainActions must be none, escape, verified, endgame or verified-endgame');
  const playArg = arg('playActions', base.play);
  const play = playArg === 'same' ? train : playArg;
  if (!isActionSet(play)) throw new Error('playActions must be same, none, escape, verified, endgame or verified-endgame');
  return { train, play };
};
const motionFlag = arg('motionFeatures', fileSchema?.motionFeatures ? '1' : '0');
if (!['0', '1'].includes(motionFlag)) throw new Error('motionFeatures must be 0 or 1');
const motionFeatures = motionFlag === '1';
const initialActionSets = requestedActionSets(motionFeatures ? NO_ACTION_FILTER : defaultActionSets);
if (algorithm !== 'linear' && (initialActionSets.train !== 'none' || initialActionSets.play !== 'none')) {
  throw new Error('action sets other than none require algorithm=linear');
}
const corridorFlag = arg('corridorExitFeature', fileSchema?.corridorExitFeature ? '1' : '0');
if (!['0', '1'].includes(corridorFlag) || (corridorFlag === '1' && algorithm !== 'linear')) {
  console.error('[abort] corridorExitFeature must be 0 or 1 and requires algorithm=linear when enabled');
  process.exit(1);
}
const corridorExitFeature = corridorFlag === '1';
const escapeFlagOf = (features: EscapeFeatures): string => (features === 'depth' ? 'depth' : features ? '1' : '0');
const escapeFlag = arg('escapeFeatures', escapeFlagOf(fileSchema?.escapeFeatures ?? false));
if (!['0', '1', 'depth'].includes(escapeFlag) || (escapeFlag !== '0' && algorithm !== 'linear')) {
  console.error('[abort] escapeFeatures must be 0, 1 or depth and requires algorithm=linear when enabled');
  process.exit(1);
}
const escapeFeatures: EscapeFeatures = escapeFlag === 'depth' ? 'depth' : escapeFlag === '1';
if (fileSchema && motionFeatures !== Boolean(fileSchema.motionFeatures)) throw new Error('Motion schema mismatch');
if (motionFeatures && (algorithm !== 'linear' || escapeFeatures || corridorExitFeature
  || initialActionSets.train !== 'none' || initialActionSets.play !== 'none')) {
  throw new Error('Motion learning requires linear training, all legal moves and no route features');
}
if (fileSchema && (numGhosts !== fileSchema.numGhosts || corridorExitFeature !== fileSchema.corridorExitFeature
  || escapeFeatures !== fileSchema.escapeFeatures)) {
  console.error(`[abort] flags contradict policy ${loadPath}: it needs ghosts=${fileSchema.numGhosts} `
    + `corridorExitFeature=${Number(fileSchema.corridorExitFeature)} escapeFeatures=${escapeFlagOf(fileSchema.escapeFeatures)}`);
  process.exit(1);
}
const hyperDefaults = algorithm === 'linear' ? LINEAR_HYPER_DEFAULTS : TABULAR_HYPER_DEFAULTS;
console.log(`[setup] using ${algorithm} Q-learning`);

// VALIDATED via sweep-03: alpha=0.1 converges 2.7× better than 0.2 (0.676% vs 0.237%)
// Slower, more careful Q-value updates = better exploration and convergence.
// Linear approximation typically needs smaller alpha (0.01-0.05) to avoid weight divergence.
const alpha        = num('alpha', hyperDefaults.alpha);
const gamma        = num('gamma', hyperDefaults.gamma);
const nStep        = num('nStep', hyperDefaults.nStep ?? 1);
if (!Number.isInteger(nStep) || nStep < 1) {
  console.error(`[abort] nStep=${nStep} must be a positive integer`);
  process.exit(1);
}
const epsilon      = num('eps', hyperDefaults.epsilon);
// 0.999997 keeps ε above the floor until ~400k episodes (0.999997^400_000 ≈ 0.30
// before hitting the 0.20 floor). Prior default 0.99999 decayed to epsMin at
// ~120k episodes — the Q-table only had 54k states at that point (vs 253k at
// end of run), so the agent locked into a near-greedy policy on an undertrained
// table and plateaued for the remaining 880k episodes.
const epsSteps = num('epsSteps', 0);
const epsEnd = num('epsEnd', 0);
const epsilonDecay = epsSteps > 0 ? 1 : num('epsDecay', hyperDefaults.epsilonDecay);
// 0.20 floor keeps enough exploration to discover new states throughout a run.
// Prior 0.15 was too low — Q-table was still growing at 1M episodes with
// near-zero exploration, meaning the agent spent most of the run re-exploiting
// states it already knew poorly.
const epsilonMin   = num('epsMin', hyperDefaults.epsilonMin);
// State-conditional ε floor for endgame states. Validated: 0.25 optimal.
// Sweep results: 0.25 >> 0.30 > 0.35 > 0.40. Less randomness in endgame = better.
// Converged value from sweep-01→sweep-02→final-1hr validation.
const endgameEpsilon = num(
  'endgameEps',
  algorithm === 'linear' ? 0 : TABULAR_HYPER_DEFAULTS.endgameEpsilon,
);
const endgameBucketThreshold = num(
  'endgameBucket',
  algorithm === 'linear' ? 1 : TABULAR_HYPER_DEFAULTS.endgameBucketThreshold,
);
// Root cause #3 (2026-07-01 win-rate investigation) / qlearning.ts D10: a
// fixed epsilonMin explores randomly forever. epsilonMinDecay=1 (default)
// keeps that behavior exactly; a tabular-agent-only knob, ignored by linear.
const epsilonMinDecay = num('epsMinDecay', 1);
const epsilonMinFloor = num('epsMinFloor', epsilonMin);
const seed         = num('seed', DEFAULT_TRAINING_PRESET.seed);
if (args.has('epsSteps') || args.has('epsEnd')) {
  if (!Number.isSafeInteger(epsSteps) || epsSteps <= 0 || !(epsEnd > 0 && epsEnd <= epsilon && epsilon <= 1)
      || epsilonMin < 0 || epsilonMin > epsEnd || args.has('epsDecay') || args.has('epsMinDecay')) {
    throw new Error('Use positive integer epsSteps with 0 < epsEnd <= eps <= 1 and 0 <= epsMin <= epsEnd, without epsDecay or epsMinDecay');
  }
}
const splitFlag = arg('splitStreams', '0');
if (splitFlag !== '0' && splitFlag !== '1') throw new Error('splitStreams must be 0 or 1');
const splitStreams = splitFlag === '1';
const experimentSettings = {
  ...(motionFeatures ? { motionFeatures } : {}),
  ...(epsSteps > 0 ? { epsSteps, epsEnd } : {}),
  ...(splitStreams ? { splitStreams } : {}),
};
const outDir       = resolve(arg('outDir', './bench-out'));
const reportEvery  = num('reportEvery', 60);
const evalEvery    = num('evalEvery', 2000);
// 200 (was 30) — with per-eval stdScore typically 500-900, evalEpisodes=30 gave
// SE of the mean ~100 points, larger than most learning gains we'd want to
// detect. 200 quarters that to ~50 points, enough resolution to distinguish
// signal from noise. Cost: ~30s per eval pass instead of ~5s.
const evalEpisodes = num('evalEpisodes', 200);
const captureAuditFlag = arg('evalCaptureAudit', '0');
if (!Number.isInteger(evalEpisodes) || evalEpisodes <= 0 || !Number.isInteger(evalEvery) || evalEvery < 0
  || !['0', '1'].includes(captureAuditFlag)) {
  console.error('[abort] expected positive evalEpisodes, nonnegative integer evalEvery and evalCaptureAudit=0 or 1');
  process.exit(1);
}
const evalCaptureAudit = captureAuditFlag === '1';
// Held-out evaluation panels. Every eval pass replays each panel: panel `b`
// runs `evalEpisodes` games seeded `b + i`. Historically there was exactly one
// hardcoded panel at 1_000_000, so every result in test_history.md is a score
// on that single fixed set of 200 mazes — a repeatable mean there does not
// prove the policy generalizes off it. Default stays [1_000_000] so existing
// baselines remain comparable; the soak passes several bases to measure the
// worst-panel tail.
const evalPanels = ((): number[] => {
  const raw = arg('evalPanels', '1000000');
  const panels = raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0).map((s) => {
    const n = Number(s);
    // Same loud-abort policy as num(): a NaN panel base would silently reset
    // the env to seed NaN and evaluate 200 identical mazes.
    if (!Number.isFinite(n)) {
      console.error(`[abort] CLI arg evalPanels contains non-numeric base "${s}"`);
      process.exit(1);
    }
    return n;
  });
  if (panels.length === 0) {
    console.error('[abort] CLI arg evalPanels is empty');
    process.exit(1);
  }
  // Overlapping bases would report the same mazes as independent panels and
  // make "worst panel" meaningless.
  assertClean(checkGameSeeds(panels.flatMap(base => [base, base + evalEpisodes - 1]), 'evalPanels'), 'Invalid panel range');
  const sorted = [...panels].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] - sorted[i - 1] < evalEpisodes) {
      console.error(
        `[abort] evalPanels bases ${sorted[i - 1]} and ${sorted[i]} overlap ` +
        `at evalEpisodes=${evalEpisodes} (need >= ${evalEpisodes} apart)`,
      );
      process.exit(1);
    }
  }
  return panels;
})();
// Per-panel greedy win rates for the current eval pass; reused across passes.
const panelWinRates: number[] = resumed?.panelWinRates ?? [];
// Greedy-evaluation tie-break, defaulting per algorithm to the value each
// agent was measured best with: 'pellet' for tabular (T4, +44% score),
// 'random' for linear (2026-07-28 A/B, +6.1 points of eval win rate — see
// LinearQLearningAgent.defaultEvalTieBreak). Exposed as a knob because
// 6da23a9 changed it with no benchmark re-run, and that cost six months of
// baseline comparability; A/B-ing it must not require editing this file.
const evalTieBreak = ((): GreedyTieBreak => {
  const v = arg('evalTieBreak', algorithm === 'linear' ? 'random' : DEFAULT_EVAL_TIE_BREAK);
  if (v !== 'random' && v !== 'visits' && v !== 'pellet') {
    console.error(`[abort] CLI arg evalTieBreak=${v} must be random|visits|pellet`);
    process.exit(1);
  }
  return v;
})();
const snapshotEvery= num('snapshotEvery', 600);
const diagnosticLog = ['true', '1', 'yes', 'on'].includes(arg('diagnosticLog', 'false').toLowerCase());
const diagnosticLogPath = resolve(arg('diagnosticLogPath', './notebooklm_diagnostics/failure_simulation_log.txt'));
const maxEpisodes  = num('episodes', diagnosticLog ? 1 : Number.POSITIVE_INFINITY);
const trainingStepLimit = num('trainingSteps', Number.POSITIVE_INFINITY);
if (args.has('trainingSteps') && (!Number.isInteger(trainingStepLimit) || trainingStepLimit <= 0)) {
  console.error('[abort] trainingSteps must be a positive integer');
  process.exit(1);
}
const maxDurationMs= num('durationMin', Number.POSITIVE_INFINITY) * 60_000;
// Full-board starts match the in-app trainer. Historical curriculum runs can opt in.
const endgameCurriculum = num('endgameCurriculum', DEFAULT_TRAINING_PRESET.endgameCurriculum);
if (endgameCurriculum < 0 || endgameCurriculum > 1) {
  console.error('[abort] endgameCurriculum must be in [0, 1]');
  process.exit(1);
}
// D9: target-network sync interval for the linear agent's TD bootstrap (see
// linearQlearning.ts header). Ignored by the tabular agent. 0 = disabled
// (bootstraps off the live weights, the pre-D9 behavior).
const targetSyncSteps = num('targetSyncSteps', algorithm === 'linear' ? LINEAR_HYPER_DEFAULTS.targetSyncSteps : 0);

assertClean(checkGameSeeds([seed], 'seed'), 'Invalid training seed');
// A policy can supply the requested training filter. Resolve clipping after load.
const requestedClip = args.has('tdClip') ? num('tdClip', 0) : undefined;
if (unread.size) throw new Error(`Unknown bench option(s): ${[...unread].join(', ')}`);

// ---------- setup ----------
const env = new PacmanEnvironment();
env.setParams({
  ...(rulesVersion === ENV_RULES_VERSION ? {} : { rulesVersion }),
  mazeId,
  pacRegionGrid,
  numGhosts,
  maxEpisodeSteps: maxSteps,
  ghostSpeed,
  captureRules,
  enablePowerPellets: powerPellets,
  illegalMoveMode: illegalMove,
  reward: preset,
  corridorExitFeature,
  escapeFeatures,
  ...(motionFeatures ? { motionFeatures } : {}),
});
const rng = new SeededRng(resumed?.rng ?? seed);
if (splitStreams && resumed && !Number.isInteger(resumed.episodeRng)) {
  throw new Error('Missing episode RNG position for splitStreams resume');
}
const episodeRng = splitStreams ? new SeededRng(resumed?.episodeRng ?? (seed ^ 0x5EED)) : rng;
const exploration = resumed ? (resumed.exploration ?? null)
  : { requested: 0, random: 0, randomChoice: 0, singleCandidate: 0 };

// Instantiate appropriate agent type
type Agent = QLearningAgent | LinearQLearningAgent;
let agent: Agent;

if (algorithm === 'linear') {
  const hyper = {
    alpha, gamma, epsilon, epsilonDecay, epsilonMin,
    endgameEpsilon, endgameBucketThreshold,
    lambda: 0, // L2 regularization off by default
    targetSyncSteps,
    nStep,
  };
  agent = fileSchema
    ? buildLinearAgent(loadedFile, { hyper, defaultActions: initialActionSets, allowTransfer }).agent
    : new LinearQLearningAgent(hyper, corridorExitFeature, initialActionSets, escapeFeatures, motionFeatures);
} else {
  agent = new QLearningAgent({
    alpha, gamma, epsilon, epsilonDecay, epsilonMin,
    endgameEpsilon, endgameBucketThreshold,
    epsilonMinDecay, epsilonMinFloor,
    nStep,
  });
}

if (loadPath !== undefined) {
  if (agent instanceof QLearningAgent && (!tabularFile || !agent.load(tabularFile, numGhosts, allowTransfer, rulesVersion))) {
    throw new Error('Policy is incompatible with the selected algorithm/environment');
  }
  if (agent instanceof LinearQLearningAgent && (legacyFlags.length || newFlags.length)) {
    const sets = requestedActionSets({ train: agent.trainActions, play: agent.playActions });
    agent.trainActions = sets.train;
    agent.playActions = sets.play;
  }
  // BUG FIX: agent.load() replaces hyper with the saved policy's hyper, so CLI
  // overrides (eps/epsDecay/epsMin/alpha/gamma) were silently discarded. This
  // made run2-resume and run3-explore produce byte-identical evals despite
  // claiming different ε. Reapply CLI hypers here to restore intended semantics.
  agent.hyper = {
    ...agent.hyper,
    alpha, gamma, epsilon, epsilonDecay, epsilonMin,
    endgameEpsilon, endgameBucketThreshold,
    nStep,
    ...(algorithm === 'linear' ? { targetSyncSteps } : { epsilonMinDecay, epsilonMinFloor }),
  };

  if (!resumed) console.log(`[init] ${allowTransfer ? 'transfer' : 'warm start'} from ${loadPath}; CLI training settings applied`);
}

const configuredActions = requestedActions(agent);
const tdClip = trainingTdClip(agent, requestedClip);
if (tdClip < 0 || (tdClip > 0 && algorithm !== 'linear')) throw new Error('tdClip must be nonnegative and requires linear');
const actionSets: ActionSets = { train: effectiveActions(env, agent, 'train'), play: effectiveActions(env, agent, 'play') };
const routeGuard = actionSets.train !== 'none';
if (agent instanceof LinearQLearningAgent && (legacyFlags.length || newFlags.length)
  && (actionSets.train !== agent.trainActions || actionSets.play !== agent.playActions)) {
  throw new Error(`Route filters are unsupported in this environment; requested ${describeActionSets({ train: agent.trainActions, play: agent.playActions })}`);
}
// Legacy summary keys, still read by earlier reports: the
// training planner (null when training is unfiltered) and the play planner.
const plannerName = actionSets.train === 'none' ? null : actionSets.train;
const playPlannerName = actionSets.play === 'none' ? null : actionSets.play;
console.log(`[init] requested ${describeActionSets(configuredActions)} · effective ${describeActionSets(actionSets)} · tdClip=${tdClip}`);
const trainer = new TrainingController(env, agent);
trainer.setSeed(seed);

const episodesCsv = join(outDir, 'episodes.csv');
const evalsCsv    = join(outDir, 'evals.csv');
const policyPath  = join(outDir, 'policy-latest.json');
const summaryPath = join(outDir, 'summary.json');
// Written only when the run finishes, so a crashed run leaves none behind.
const manifestPath = join(outDir, 'manifest.json');
const statePath = join(outDir, TRAINING_STATE_FILE);

// ---------- training loop ----------
// Elapsed time, like steps and episodes, counts from the start of the original run.
const startedAt = Date.now() - (resumed?.counters.elapsedMs ?? 0);
let lastReportAt = Date.now();
let lastSnapshotAt = lastReportAt;
let stepsSinceReport = 0;
let totalSteps = resumed?.counters.totalSteps ?? 0;
let episodes = resumed?.counters.episodes ?? 0;
let episodeStartedAt = startedAt;
let totalWins = resumed?.counters.totalWins ?? 0;  // # training episodes that ended in a win (pelletsLeft=0)

let lastPolicy: { sha256: string; featureSchema: number | null } | null = null;
const writePolicy = (): void => {
  // Atomic write: serialize to a tmp file then rename. A SIGKILL during the
  // serial write of a 10MB+ JSON would leave a truncated policy-latest.json
  // that merge-policies.ts silently skips on JSON.parse failure — and you'd
  // never know a worker had been dropped from the merge.
  const tmp = `${policyPath}.tmp`;
  const policy = agent.serialize(mazeId, numGhosts, rulesVersion);
  const json = JSON.stringify(policy, null, 2);
  writeFileSync(tmp, json);
  renameSync(tmp, policyPath);
  lastPolicy = { sha256: sha256(json), featureSchema: policy.algorithm === 'linear-qlearning' ? policy.version : null };
};

const getAgentSize = (): number => {
  if (agent instanceof QLearningAgent) {
    return agent.q.size;
  } else {
    // LinearQLearningAgent doesn't have state count; return 0 as placeholder
    return 0;
  }
};

const runConfig = () => ({ ...experimentSettings, algorithm, mazeId, rulesVersion, trainActions: actionSets.train, playActions: actionSets.play, routeGuard, routePlanner: plannerName, playPlanner: playPlannerName, tdClip, corridorExitFeature, escapeFeatures, evalCaptureAudit, preset: presetName, ghosts: numGhosts, pacRegionGrid, maxSteps, ghostSpeed, capture: captureRules, powerPellets, illegalMove, reward: preset, alpha, gamma, nStep, eps: epsilon, epsDecay: epsilonDecay, epsMin: epsilonMin, seed, trainingStepLimit: Number.isFinite(trainingStepLimit) ? trainingStepLimit : null, endgameCurriculum, endgameEpsilon, endgameBucketThreshold, evalEpisodes, evalPanels, evalTieBreak, ...(algorithm === 'linear' ? { targetSyncSteps } : { epsilonMinDecay, epsilonMinFloor }) });

// Resolve the same recipe for new runs, reuse checks and exact resumes.
const featureSchema = agent instanceof LinearQLearningAgent ? agent.serialize(mazeId, numGhosts).version : null;
const environment = environmentInfo(env.params);
const sourceSha256 = resumed ? resumed.source?.sha256 ?? null : policyText === null ? null : sha256(policyText);
const recipe = {
  version: 1,
  rulesVersion,
  implementation: trainingCodeFingerprint(),
  runtime: runtimeInfo(),
  algorithm,
  featureSchema,
  observationSchema: OBSERVATION_KEY_VERSION,
  mazeId,
  mazeFingerprint: geometry,
  environment: environment.fingerprint,
  opponent: { type: env.params.ghostAIType, personalities: env.params.ghostPersonalities },
  reward: { ...env.params.reward },
  requestedActions: configuredActions,
  effectiveActions: actionSets,
  planner: { survival: { ...SURVIVAL }, stallSteps: STALL.steps },
  tdClip,
  ...experimentSettings,
  initialHyper: { ...agent.hyper },
  seed,
  endgameCurriculum,
  warmStart: sourceSha256 === null ? null : { sha256: sourceSha256, transfer: allowTransfer },
  evaluation: { evalEvery, evalEpisodes, evalPanels, evalTieBreak, evalCaptureAudit },
  diagnosticLog,
};
const reuseRecipe = {
  ...recipe,
  limits: {
    steps: Number.isFinite(trainingStepLimit) ? trainingStepLimit : null,
    episodes: Number.isFinite(maxEpisodes) ? maxEpisodes : null,
    durationMs: Number.isFinite(maxDurationMs) ? maxDurationMs : null,
  },
};

if (checkRunDir !== undefined) {
  if (!Number.isFinite(trainingStepLimit)) throw new Error('Run reuse requires trainingSteps=');
  const readArtifact = (file: string): unknown => {
    const path = join(checkRunDir, file);
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  };
  assertClean([
    ...checkCompletedRun(readArtifact('summary.json') as Parameters<typeof checkCompletedRun>[0], { trainingSteps: trainingStepLimit, seed }),
    ...checkTrainingManifest(readArtifact('manifest.json'), {
      trainingSteps: trainingStepLimit, seed, featureSchema, environment, recipe: reuseRecipe,
      checkpointSha256: sha256File(join(checkRunDir, 'policy-latest.json')),
    }),
  ], `${checkRunDir} is not a reusable completed run`);
  process.exit(0);
}

// Snapshot provenance before training or touching an existing run.
codeProvenance();
const resumes: TrainingState['resumed'] = resumed ? [...resumed.resumed,
  { at: new Date().toISOString(), totalSteps: resumed.counters.totalSteps, previousCode: resumed.code }] : [];
if (resumed) {
  const changed = configDifferences(resumed.config, recipe);
  if (changed.length) throw new Error(`Cannot resume ${outDir}: training recipe differs: ${changed.join(', ')}`);
  if (trainingStepLimit < totalSteps || maxEpisodes < episodes || maxDurationMs < resumed.counters.elapsedMs) {
    throw new Error('Resume limits cannot precede the saved training position');
  }
  if (agent instanceof LinearQLearningAgent && resumed.agent.algorithm === 'linear') agent.restoreTrainingState(resumed.agent);
  else if (agent instanceof QLearningAgent && resumed.agent.algorithm === 'tabular') agent.restoreTrainingState(resumed.agent);
  else throw new Error(`training state is ${resumed.agent.algorithm} but the run is ${algorithm}`);
  env.restoreState(resumed.env);
  Object.assign(trainer.stats, resumed.stats);
  trimCsvs([episodesCsv, evalsCsv].map(path => ({ path, bytes: resumed.csvBytes[basename(path)] })));
  rmSync(manifestPath, { force: true });
  console.log(`[init] resumed ${outDir} at step ${totalSteps}, episode ${episodes + 1}`);
} else {
  initializeTrainingEpisode(env, seed, episodeRng, endgameCurriculum);
  mkdirSync(outDir, { recursive: true });
  rmSync(manifestPath, { force: true });
  rmSync(statePath, { force: true });
  // Extended schema: pelletsLeft + termReason help diagnose 0% win rate by showing
  // whether the agent gets close to finishing or dies/times-out far from the goal.
  writeFileSync(episodesCsv, 'episode,score,length,epsilon,qTableSize,stepsPerSec,pelletsLeft,termReason\n');
  // Eval schema adds stdScore + wins so we can see variance directly and spot
  // single wins immediately (instead of waiting for winRate to round above zero).
  // pelletsLeft p5/p25/p50/p75/p95 = quintile distribution across eval games —
  // reveals whether the agent is *consistently* close to winning, or only
  // occasionally (e.g. p50 falling while p5 stays flat means the median game
  // improved without the agent ever pushing the best game closer to a win).
  // `panel` stays in column 13 so positions 1-13 remain stable for existing
  // readers. Sentinel-rate diagnostics are appended after it.
  writeFileSync(
    evalsCsv,
    'episode,avgScore,stdScore,avgLength,winRate,wins,minPelletsLeft,pl_p5,pl_p25,pl_p50,pl_p75,pl_p95,panel,pelletSentinelRate,pelletSentinelB0,pelletSentinelB1,pelletSentinelB2,pelletSentinelB3,pelletSentinelB4,trainingSteps,captures,unavoidableCaptures\n',
  );
}

const source = (() : TrainingState['source'] => {
  if (resumed) return resumed.source;
  if (sourceSha256 === null) return null;
  if (tabularFile) {
    const { qTable: _q, visitTable: _visits, ...metadata } = tabularFile;
    // The active table is already in the agent snapshot.
    return { sha256: sourceSha256, policy: { ...metadata, qTable: {} } };
  }
  return { sha256: sourceSha256, policy: loadedFile as SerializedLinearPolicy };
})();

const saveTrainingState = (): void => {
  if (diagnosticLog) return; // its step log is not saved, so such a run cannot resume
  writeTrainingState(statePath, {
    schema: TRAINING_STATE_SCHEMA,
    args: [...args].filter(([key]) => key !== 'outDir'),
    config: recipe,
    code: codeProvenance(),
    resumed: resumes,
    agent: agent.saveTrainingState(),
    source,
    env: env.saveState(),
    decision: nextDecision,
    rng: rng.position,
    ...(splitStreams ? { episodeRng: episodeRng.position } : {}),
    exploration,
    counters: { totalSteps, episodes, totalWins, lastEvalStep, elapsedMs: Date.now() - startedAt, episodeElapsedMs: Date.now() - episodeStartedAt },
    stats: trainer.stats,
    panelWinRates,
    csvBytes: Object.fromEntries([episodesCsv, evalsCsv].map(path => [basename(path), statSync(path).size])),
  });
};

const writeManifest = (reason: string): void => {
  if (!lastPolicy) return;
  writeFileSync(manifestPath, JSON.stringify(buildManifest({
    kind: 'train', environment, featureSchema: lastPolicy.featureSchema, recipe: reuseRecipe,
    config: runConfig(), seed, games: null,
    checkpoint: { path: policyPath, sha256: lastPolicy.sha256 }, status: { reason, totalSteps },
    ...(resumes.length ? { resumed: resumes } : {}),
  }), null, 2) + '\n');
};

const writeSummary = (reason: string): void => {
  const scores = trainer.stats.episodeScores;
  const lens   = trainer.stats.episodeLengths;
  const tail   = (arr: number[], n: number): number[] => arr.slice(-n);
  const mean   = (arr: number[]): number => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  writeFileSync(summaryPath, JSON.stringify({
    reason,
    config: runConfig(),
    elapsedSec: (Date.now() - startedAt) / 1000,
    episodes,
    totalSteps,
    exploration: exploration && totalSteps > 0 ? {
      ...exploration,
      requestedFraction: exploration.requested / totalSteps,
      randomFraction: exploration.random / totalSteps,
      randomChoiceFraction: exploration.randomChoice / totalSteps,
      singleCandidateFraction: exploration.singleCandidate / totalSteps,
    } : null,
    finalGreedyEval: panelWinRates.length === 0 ? null : {
      gamesPerPanel: evalEpisodes,
      meanWinRate: panelWinRates.reduce((total, rate) => total + rate, 0) / panelWinRates.length,
      worstPanelWinRate: Math.min(...panelWinRates),
    },
    qTableSize: getAgentSize(),
    epsilon: agent.hyper.epsilon,
    trainingWins: totalWins,            // # training episodes that hit pelletsLeft=0
    trainingWinRate: episodes > 0 ? totalWins / episodes : 0,
    meanScoreAll: mean(scores),
    meanLenAll: mean(lens),
    meanScoreLast1000: mean(tail(scores, 1000)),
    meanLenLast1000: mean(tail(lens, 1000)),
  }, null, 2));
};

const fmt = (n: number, p = 2): string => Number.isFinite(n) ? n.toFixed(p) : String(n);
const report = (force = false): void => {
  const now = Date.now();
  if (!force && (now - lastReportAt) / 1000 < reportEvery) return;
  const elapsed = (now - startedAt) / 1000;
  const recentScores = trainer.stats.episodeScores.slice(-200);
  const recentLens   = trainer.stats.episodeLengths.slice(-200);
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const sps = stepsSinceReport / Math.max(0.001, (now - lastReportAt) / 1000);
  console.log(
    `[t=${fmt(elapsed, 0)}s] ep=${episodes} steps=${totalSteps} ` +
    `sps=${fmt(sps, 0)} ε=${fmt(agent.hyper.epsilon, 4)} ` +
    `qStates=${getAgentSize()} ` +
    `avgScore200=${fmt(mean(recentScores))} avgLen200=${fmt(mean(recentLens), 1)}`,
  );
  lastReportAt = now;
  stepsSinceReport = 0;
};

console.log(`[init] preset=${presetName} ghosts=${numGhosts} pacRegionGrid=${pacRegionGrid} maxSteps=${maxSteps} ghostSpeed=${ghostSpeed} capture=${captureRules} powerPellets=${powerPellets} illegalMove=${illegalMove}`);
console.log(
  `[init] rewards stepPenalty=${preset.stepPenalty} reversePenalty=${preset.reversePenalty} ` +
  `winBonus=${preset.winBonus} deathPenalty=${preset.deathPenalty} pelletEscalationMax=${preset.pelletEscalationMax} ` +
  `shapingScale=${preset.potentialShapingScale} shapingGamma=${preset.potentialShapingGamma}`,
);
console.log(`[init] α=${alpha} γ=${gamma} nStep=${nStep} ε=${epsilon} decay=${epsilonDecay} epsMin=${epsilonMin}`);
if (algorithm === 'tabular' && epsilonMinDecay < 1) {
  console.log(`[init] epsilonMinDecay=${epsilonMinDecay} epsilonMinFloor=${epsilonMinFloor} (second-stage floor decay, engages once ε reaches epsMin)`);
}
if (epsSteps > 0) console.log(`[init] ε schedule: ${epsilon} → ${epsEnd} at step ${epsSteps}, floor ${epsilonMin}`);
if (splitStreams) console.log('[init] episode seeds use their own random stream');
console.log(`[init] outDir=${outDir}`);
console.log(`[init] reportEvery=${reportEvery}s evalEvery=${evalEvery}ep snapshotEvery=${snapshotEvery}s`);
if (endgameCurriculum > 0) {
  console.log(`[init] endgameCurriculum=${endgameCurriculum} (P of starting episode in 10-25%-pellets endgame state)`);
}
if (endgameEpsilon > 0) {
  console.log(`[init] endgameEps=${endgameEpsilon} when pelletsRemainingBucket ≤ ${endgameBucketThreshold}`);
}
console.log(`[init] training started — press Ctrl-C to stop and save.`);

// We replicate trainingController.singleStep manually so we can drive the loop
// at maximum speed without rAF and without DOM-y options.

const termReason = { clear: 'won', capture: 'died', timeout: 'timeout' } as const;

const manhattanWrapX = (a: { x: number; y: number }, b: { x: number; y: number }, width: number): number => {
  const rawDx = Math.abs(a.x - b.x);
  const dx = Math.min(rawDx, width - rawDx);
  return dx + Math.abs(a.y - b.y);
};

const nearestPelletDistance = (): number | null => {
  const pac = env.getPacmen()[0]?.pos;
  if (!pac) return null;
  let best = Number.POSITIVE_INFINITY;
  for (let y = 0; y < env.world.height; y += 1) {
    for (let x = 0; x < env.world.width; x += 1) {
      if (!env.world.pellets[y]?.[x] && !env.world.powerPellets[y]?.[x]) continue;
      best = Math.min(best, manhattanWrapX(pac, { x, y }, env.world.width));
    }
  }
  return Number.isFinite(best) ? best : null;
};

const effectiveEpsilon = (obs: Observation): number => {
  const endgameEps = agent.hyper.endgameEpsilon ?? 0;
  const threshold = agent.hyper.endgameBucketThreshold ?? 0;
  if (endgameEps > agent.hyper.epsilon && obs.pelletsRemainingBucket <= threshold) return endgameEps;
  return agent.hyper.epsilon;
};

const actionName = (action: number): string => DIRECTIONS[action] ?? `unknown(${action})`;

const compactStateSummary = (obs: Observation): string => [
  `key=${observationKeyToString(observationKey(obs))}`,
  `wallMask=${obs.wallMask}`,
  `nearestPelletDir=${obs.nearestPelletDir}`,
  `ghostCodes=${obs.ghostCodes.join('/')}`,
  `ghostHeadings=${obs.ghostHeadings.join('/')}`,
  `lastAction=${obs.lastAction}`,
  `pelletBucket=${obs.pelletsRemainingBucket}`,
  `powerBucket=${obs.powerPelletsLeftBucket}`,
].join(';');

let diagnosticLines: string[] = [];
if (diagnosticLog) {
  mkdirSync(dirname(diagnosticLogPath), { recursive: true });
  diagnosticLines = [
    '# Pac-Learn diagnostic failure simulation log',
    `# generatedAt=${new Date().toISOString()}`,
    `# command=${process.argv.join(' ')}`,
    `# config algorithm=${algorithm} maze=${mazeId} ghosts=${numGhosts} seed=${seed} preset=${presetName} maxSteps=${maxSteps}`,
    `# hyper alpha=${alpha} gamma=${gamma} nStep=${nStep} epsilon=${epsilon} epsilonDecay=${epsilonDecay} epsilonMin=${epsilonMin} endgameEpsilon=${endgameEpsilon} endgameBucketThreshold=${endgameBucketThreshold}`,
    'tick\tepisode\tscore\tpacPos\tghostPositions\tnearestGhostDistance\tnearestPelletDistance\tavailableActions\tactionSelected\tactionSource\treward\tdone\tterminationReason\tepsilon\tstateSummary',
  ];
  console.log(`[diagnostic] writing one-episode step log to ${diagnosticLogPath}`);
}

// The last step already computed what the next one starts from. Nothing else in
// this file moves `env` or changes its settings (evaluations use their own
// board), so only a new episode clears it. A resume restores it: computing it
// again would count the same route decision twice in env.routeStats.
let nextDecision: Decision | null = resumed?.decision ?? null;

const stepOnce = (): boolean => {
  const obs = nextDecision?.obs ?? env.observe();
  const legal = nextDecision?.legal ?? policyActions(env, agent);
  const randomDraws: number[] = [];
  if (epsSteps > 0) agent.hyper.epsilon = Math.max(epsilonMin, epsilon * (epsEnd / epsilon) ** (totalSteps / epsSteps));
  const epsForDecision = effectiveEpsilon(obs);

  const action = agent.act(obs, legal, () => {
    const v = rng.next();
    randomDraws.push(v);
    return v;
  });
  const pacBefore = { ...env.getPacmen()[0].pos };
  const ghostsBefore = env.ghosts.map((g) => ({ ...g.pos }));
  const nearestGhost = ghostsBefore.length
    ? Math.min(...ghostsBefore.map((g) => manhattanWrapX(pacBefore, g, env.world.width)))
    : null;
  const nearestPellet = diagnosticLog ? nearestPelletDistance() : null;
  const actionSource = epsForDecision > 0 && (randomDraws[0] ?? 1) < epsForDecision ? 'random' : 'policy';
  if (exploration) {
    exploration.requested += epsForDecision;
    if (legal.length === 1) exploration.singleCandidate += 1;
    if (actionSource === 'random') {
      exploration.random += 1;
      if (legal.length > 1) exploration.randomChoice += 1;
    }
  }
  const res = env.step(action);
  const nextLegal = res.done ? [] : policyActions(env, agent);
  agent.update(obs, action, res.reward, res.obs, res.done, nextLegal, tdClip);
  nextDecision = res.done ? null : { obs: res.obs, legal: nextLegal };
  totalSteps += 1;
  stepsSinceReport += 1;
  if (diagnosticLog) {
    diagnosticLines.push([
      totalSteps,
      episodes + 1,
      res.info.score.toFixed(2),
      `${pacBefore.x},${pacBefore.y}`,
      ghostsBefore.map((g) => `${g.x},${g.y}`).join('|'),
      nearestGhost ?? 'none',
      nearestPellet ?? 'none',
      legal.map(actionName).join('|'),
      actionName(action),
      actionSource,
      res.reward.toFixed(2),
      res.done,
      res.outcome === null ? '' : termReason[res.outcome],
      epsForDecision.toFixed(6),
      compactStateSummary(obs),
    ].join('\t'));
  }
  if (res.outcome !== null) {
    const score        = res.info.score;
    const length       = res.info.step;
    const pelletsLeft  = res.info.pelletsLeft;
    const reason = termReason[res.outcome];
    if (res.outcome === 'clear') totalWins += 1;
    trainer.stats.episodeScores.push(score);
    trainer.stats.episodeLengths.push(length);
    agent.endEpisode();
    trainer.stats.epsilons.push(agent.hyper.epsilon);
    episodes += 1;
    // Per-episode steps-per-second: length / wall-clock elapsed since this
    // episode started. The prior column divided `stepsSinceReport` by
    // elapsed-since-report-time, so every episode in a 60s window got the
    // same monotonically-growing sps until the next report() reset the
    // counter — meaningless per-row data.
    const epElapsedSec = Math.max(0.001, (Date.now() - episodeStartedAt) / 1000);
    const sps = length / epElapsedSec;
    appendFileSync(
      episodesCsv,
      `${episodes},${score},${length},${agent.hyper.epsilon.toFixed(6)},${getAgentSize()},${sps.toFixed(0)},${pelletsLeft},${reason}\n`,
    );
    episodeStartedAt = Date.now();
    initializeTrainingEpisode(env, episodeRng.int(1_000_000), episodeRng, endgameCurriculum);
    if (diagnosticLog) {
      writeFileSync(diagnosticLogPath, `${diagnosticLines.join('\n')}\n`);
      console.log(`[diagnostic] wrote ${diagnosticLogPath}`);
    }
    return true;
  }
  return false;
};

/**
 * Fraction of multi-action decisions where the linear agent's greedy argmax is
 * an exact tie. This is the mechanism behind the 2026-07-28 tie-break
 * regression — when actions score identically, the tie-break, not the learned
 * weights, picks the move. Reporting it alongside the win rate makes feature
 * work that claims to "separate actions" falsifiable. Returns null for the
 * tabular agent, whose ties come from optimistic init instead.
 */
const greedyTieFraction = (samples: Array<{ obs: Observation; legal: number[] }>): number | null => {
  if (!(agent instanceof LinearQLearningAgent)) return null;
  let multi = 0, tied = 0;
  for (const { obs, legal } of samples) {
    if (legal.length < 2) continue;
    multi += 1;
    let best = -Infinity, nBest = 0;
    for (const a of legal) {
      const f = extractFeatures(obs, a as Action, agent.corridorExitFeature, agent.escapeFeatures, agent.motionFeatures);
      let q = 0;
      for (let i = 0; i < agent.w.length; i += 1) q += agent.w[i] * f[i];
      if (q > best) { best = q; nBest = 1; } else if (q === best) { nBest += 1; }
    }
    if (nBest > 1) tied += 1;
  }
  return multi > 0 ? tied / multi : null;
};

const isUnavoidableCapture = (
  replay: PacmanEnvironment,
  seed: number,
  path: readonly Action[],
  finalActions: readonly Action[],
): boolean => {
  const chosen = path[path.length - 1];
  return finalActions.every((action) => {
    if (action === chosen) return true;
    replay.reset(seed);
    for (let i = 0; i < path.length - 1; i += 1) replay.step(path[i]);
    return replay.step(action).info.captured;
  });
};

const runEvalPanel = (evalEnv: PacmanEnvironment, seedBase: number): void => {
  const scores: number[] = [];
  const pelletsLeftSamples: number[] = [];
  // Sample decisions for the tie census. Capped so a 200-game panel does not
  // retain ~70k observations; the rate is stable well before that.
  const tieSamples: Array<{ obs: Observation; legal: number[] }> = [];
  let observationCount = 0;
  let pelletSentinelCount = 0;
  const bucketCount = [0, 0, 0, 0, 0];
  const bucketSentinelCount = [0, 0, 0, 0, 0];
  let lenSum = 0, wins = 0, captures = 0, unavoidableCaptures = 0;
  const replay = evalCaptureAudit ? new PacmanEnvironment() : undefined;
  replay?.setParams(evalEnv.params);
  for (let i = 0; i < evalEpisodes; i += 1) {
    const gameSeed = seedBase + i;
    const evalRng = new SeededRng(gameSeed ^ 0xE0A1);
    let obs = evalEnv.reset(gameSeed);
    const path = replay ? [] as Action[] : undefined;
    let done = false;
    while (!done) {
      observationCount++;
      bucketCount[obs.pelletsRemainingBucket]++;
      if (obs.nearestPelletDir === 4) {
        pelletSentinelCount++;
        bucketSentinelCount[obs.pelletsRemainingBucket]++;
      }
      const legal = policyActions(evalEnv, agent, 'play');
      if (tieSamples.length < 5000) tieSamples.push({ obs, legal: [...legal] });
      const a = agent.actGreedy(obs, legal, () => evalRng.next(), evalTieBreak);
      const replayLegal = path ? evalEnv.getLegalActionIndices() : undefined;
      path?.push(a);
      const r = evalEnv.step(a);
      obs = r.obs;
      done = r.done;
      if (done) {
        scores.push(r.info.score);
        lenSum += r.info.step;
        pelletsLeftSamples.push(r.info.pelletsLeft);
        if (r.outcome === 'clear') wins += 1;
        if (r.outcome === 'capture') {
          captures += 1;
          if (replay && path && replayLegal && isUnavoidableCapture(replay, gameSeed, path, replayLegal)) unavoidableCaptures += 1;
        }
      }
    }
  }
  const avgScore = scores.reduce((a, b) => a + b, 0) / scores.length;
  // Population std dev of eval scores — direct measurement of run-to-run noise.
  // Compare with score deltas across evals to decide if a change is signal or noise.
  const variance = scores.reduce((a, b) => a + (b - avgScore) ** 2, 0) / scores.length;
  const stdScore = Math.sqrt(variance);
  const avgLen   = lenSum / evalEpisodes;
  const winRate  = wins  / evalEpisodes;
  // Quintile distribution of pelletsLeft across eval games. p5 = best game's
  // pelletsLeft (effectively minPelletsLeft); p95 = worst game; p50 = median.
  // Comparing p5 vs p50 distinguishes "occasional lucky run" from "consistent
  // close finishes."
  const pelletsSorted = [...pelletsLeftSamples].sort((a, b) => a - b);
  const p5  = percentile(pelletsSorted, 0.05);
  const p25 = percentile(pelletsSorted, 0.25);
  const p50 = percentile(pelletsSorted, 0.50);
  const p75 = percentile(pelletsSorted, 0.75);
  const p95 = percentile(pelletsSorted, 0.95);
  const minPelletsLeft = pelletsSorted[0] ?? -1;
  const pelletSentinelRate = observationCount > 0 ? pelletSentinelCount / observationCount : 0;
  const bucketSentinelRates = bucketCount.map((count, bucket) =>
    count > 0 ? bucketSentinelCount[bucket] / count : 0,
  );
  appendFileSync(
    evalsCsv,
    `${episodes},${avgScore.toFixed(2)},${stdScore.toFixed(2)},${avgLen.toFixed(2)},${winRate.toFixed(3)},${wins},${minPelletsLeft},${p5.toFixed(1)},${p25.toFixed(1)},${p50.toFixed(1)},${p75.toFixed(1)},${p95.toFixed(1)},${seedBase},${pelletSentinelRate.toFixed(6)},${bucketSentinelRates.map((rate) => rate.toFixed(6)).join(',')},${totalSteps},${captures},${evalCaptureAudit ? unavoidableCaptures : ''}\n`,
  );
  const tieFrac = greedyTieFraction(tieSamples);
  console.log(
    `[eval ep=${episodes} panel=${seedBase}] avgScore=${avgScore.toFixed(2)}±${stdScore.toFixed(1)} ` +
    `avgLen=${avgLen.toFixed(2)} wins=${wins}/${evalEpisodes} ` +
    `pelletsLeft p5/p50/p95=${p5.toFixed(0)}/${p50.toFixed(0)}/${p95.toFixed(0)}` +
    ` sentinel=${(pelletSentinelRate * 100).toFixed(2)}%` +
    ` b0=${(bucketSentinelRates[0] * 100).toFixed(2)}%` +
    (tieFrac === null ? '' : ` tie=${(tieFrac * 100).toFixed(2)}%`) +
    (evalCaptureAudit ? ` unavoidableCaptures=${unavoidableCaptures}/${captures}` : ''),
  );
  panelWinRates.push(winRate);
};

const runEvalPass = (): void => {
  const evalEnv = new PacmanEnvironment();
  evalEnv.setParams(env.params);
  panelWinRates.length = 0;
  for (const seedBase of evalPanels) runEvalPanel(evalEnv, seedBase);
  // The soak's success bar is stated per-panel ("at least X% on the worst
  // held-out panel"), so surface mean/worst directly instead of making the
  // reader recompute it from the CSV. Single-panel runs already have this
  // printed above — don't duplicate the line.
  if (evalPanels.length > 1) {
    const mean = panelWinRates.reduce((a, b) => a + b, 0) / panelWinRates.length;
    const worst = Math.min(...panelWinRates);
    console.log(
      `[eval ep=${episodes} panels=${evalPanels.length}] ` +
      `meanWinRate=${(mean * 100).toFixed(1)}% worstPanel=${(worst * 100).toFixed(1)}%`,
    );
  }
};

let lastEvalStep = resumed?.counters.lastEvalStep ?? -1;
const evaluateCheckpoint = (): void => {
  runEvalPass();
  lastEvalStep = totalSteps;
};
let finished = false;
const finishRun = (reason: 'completed' | 'SIGINT' | 'SIGTERM'): void => {
  if (finished) return;
  finished = true;
  report(true);
  writePolicy();
  // The stop-only evaluation is provisional and discarded if training resumes.
  saveTrainingState();
  if (evalEvery > 0 && lastEvalStep !== totalSteps) {
    evaluateCheckpoint();
  }
  writeSummary(reason);
  writeManifest(reason);
  if (reason !== 'completed') process.exitCode = 0;
  console.log(`[done] episodes=${episodes} steps=${totalSteps} elapsed=${((Date.now() - startedAt) / 1000).toFixed(0)}s`);
  console.log(`[done] policy: ${policyPath}`);
  console.log(`[done] summary: ${summaryPath}`);
};
// Vite also handles SIGTERM. Flush synchronously before it exits the process.
process.on('SIGINT', () => finishRun('SIGINT'));
process.on('SIGTERM', () => finishRun('SIGTERM'));

report(true);

// N13: reset episodeStartedAt right before the main loop so the very first
// episode's sps column doesn't include process-boot + JIT warm-up time.
episodeStartedAt = Date.now() - (resumed?.counters.episodeElapsedMs ?? 0);

const shouldTrain = (): boolean => !finished && episodes < maxEpisodes && totalSteps < trainingStepLimit
  && (Date.now() - startedAt) < maxDurationMs;

while (shouldTrain()) {
  // Burst a chunk of steps before checking timers — keeps overhead negligible,
  // but still honor short smoke-test limits promptly.
  for (let i = 0; i < 5_000; i += 1) {
    if (!shouldTrain()) break;
    if (stepOnce() && evalEvery > 0 && episodes % evalEvery === 0) evaluateCheckpoint();
  }

  report();

  if (snapshotEvery > 0 && (Date.now() - lastSnapshotAt) / 1000 >= snapshotEvery) {
    lastSnapshotAt = Date.now();
    writePolicy();
    saveTrainingState();
    const agentInfo = algorithm === 'linear' ? `(weights)` : `(${getAgentSize()} states)`;
    console.log(`[snapshot ep=${episodes}] wrote ${policyPath} ${agentInfo}`);
  }
  await setImmediate(); // Give SIGINT/SIGTERM a chance to request a graceful checkpoint.
}

finishRun('completed');
