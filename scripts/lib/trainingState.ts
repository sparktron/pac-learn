/**
 * The bench's resumable training state (`training-state.bin` in a run's
 * outDir). A policy file is enough for a warm start: new exploration rate,
 * target weights, random stream and episode. This file holds those too, so
 * `resume=<outDir>` trains exactly as if the run had never stopped.
 *
 * It uses V8's structured serialization, not JSON, which would lose -0,
 * undefined and typed arrays. It is local to this machine's bench runs, not an
 * exchange format: policy-latest.json stays the file to share.
 */
import { readFileSync, renameSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { canonicalJson, type RunManifest } from '../../src/bench/manifest';
import type { EnvironmentState } from '../../src/env/environment';
import type { LinearTrainingState, SerializedLinearPolicy } from '../../src/rl/linearQlearning';
import type { TabularTrainingState } from '../../src/rl/qlearning';
import type { Decision } from '../../src/rl/trainingController';

export const TRAINING_STATE_SCHEMA = 'pac-learn/training-state@1';
export const TRAINING_STATE_FILE = 'training-state.bin';

/** Flags that may change on resume: they decide when to stop, report or save,
 *  not what is learned. Limits count from the start of the original run. */
export const RESUME_FLAGS = ['episodes', 'trainingSteps', 'durationMin', 'reportEvery', 'snapshotEvery'];

/** Sums over the run's decisions (see `exploration` in overnight-bench.ts). */
export interface ExplorationCounts { requested: number; random: number; randomChoice: number; singleCandidate: number }

export interface TrainingState {
  schema: typeof TRAINING_STATE_SCHEMA;
  /** The run's command-line flags, without resume= and outDir=. */
  args: Array<[string, string]>;
  /** The resolved settings those flags gave; changed defaults show up here. */
  config: Record<string, unknown>;
  code: RunManifest['code'];
  resumed: NonNullable<RunManifest['resumed']>;
  agent: LinearTrainingState | TabularTrainingState;
  /** Linear only: rebuilds the agent of a warm-started run without its original file. */
  policy: SerializedLinearPolicy | null;
  env: EnvironmentState;
  /** What the last step computed for the next one; null at an episode start.
   *  Missing from older files: the resume then computes it from the board. */
  decision?: Decision | null;
  rng: number;
  /** Position of the episode-seed stream; only with splitStreams=1. */
  episodeRng?: number;
  /** Missing from older files, which did not count it. */
  exploration?: ExplorationCounts | null;
  counters: { totalSteps: number; episodes: number; totalWins: number; lastEvalStep: number; elapsedMs: number; episodeElapsedMs: number };
  stats: { episodeScores: number[]; episodeLengths: number[]; epsilons: number[] };
  panelWinRates: number[];
  /** CSV sizes at the save. Later rows belong to steps the resume repeats. */
  csvBytes: Record<string, number>;
}

export const writeTrainingState = (path: string, state: TrainingState): void => {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, serialize(state));
  renameSync(tmp, path);
};

export const readTrainingState = (path: string): TrainingState => {
  let state: TrainingState;
  try {
    state = deserialize(readFileSync(path)) as TrainingState;
  } catch (error) {
    throw Object.assign(new Error(`cannot read training state ${path}: ${(error as Error).message}`), { cause: error });
  }
  if (state?.schema !== TRAINING_STATE_SCHEMA) throw new Error(`${path} is not a ${TRAINING_STATE_SCHEMA} file`);
  return state;
};

/** Merge a resume command's flags over the saved ones. Throws on a flag that would change the training. */
export const resumeArgs = (saved: TrainingState['args'], given: ReadonlyMap<string, string>): Map<string, string> => {
  const merged = new Map(saved);
  for (const [key, value] of given) {
    if (key === 'resume') continue;
    if (!RESUME_FLAGS.includes(key) && merged.get(key) !== value) {
      throw new Error(`${key}=${value} cannot change on resume (the run has ${key}=${merged.get(key) ?? 'its default'}). `
        + `Only ${RESUME_FLAGS.join(', ')} can; use loadPolicy= for a warm start with new settings`);
    }
    merged.set(key, value);
  }
  return merged;
};

export const configDifferences = (saved: Record<string, unknown>, now: Record<string, unknown>): string[] =>
  [...new Set([...Object.keys(saved), ...Object.keys(now)])]
    .filter(key => canonicalJson(saved[key] ?? null) !== canonicalJson(now[key] ?? null)).sort();

/** Cut the CSVs back to the saved step. Checks every file before changing any. */
export const trimCsvs = (sizes: ReadonlyArray<{ path: string; bytes: number }>): void => {
  for (const { path, bytes } of sizes) {
    const size = statSync(path).size; // throws when missing
    if (size < bytes) throw new Error(`${path} has ${size} bytes, fewer than the ${bytes} at the save`);
  }
  for (const { path, bytes } of sizes) truncateSync(path, bytes);
};
