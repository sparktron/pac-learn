import { MAZES } from '../mazes/mazes';
import type { EnvParams } from '../env/environment';
import type { EscapeFeatures } from '../env/escapeRoutes';
import type { ActionSets } from './actionSets';
import {
  featureCount,
  LinearQLearningAgent,
  loadedActionSets,
  type LinearQHyperParams,
  type SerializedLinearPolicy,
} from './linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from './hyperDefaults';

/**
 * Phase 2A (ML_REVIEW_2026-12-17): read what a linear policy file says about
 * itself, check it, and only then build the agent and environment it needs.
 *
 * Before this, every caller built an agent with its own guess of the feature
 * flags (often the defaults) and asked `load()` whether the weights fit. A
 * mismatch came back as a bare `false`; a file for an unknown maze loaded and
 * then played on the first maze, because the environment silently falls back.
 */

/** Feature schema version → the observation features it was trained on.
 *  Versions below 6 are discarded on load (see linearQlearning.ts). */
export const SCHEMA_FEATURES: Record<number, { corridorExitFeature: boolean; escapeFeatures: EscapeFeatures }> = {
  6: { corridorExitFeature: false, escapeFeatures: false },
  7: { corridorExitFeature: true, escapeFeatures: false },
  8: { corridorExitFeature: false, escapeFeatures: true },
  9: { corridorExitFeature: true, escapeFeatures: true },
  10: { corridorExitFeature: false, escapeFeatures: 'depth' },
};

export interface LinearPolicySchema {
  version: number;
  corridorExitFeature: boolean;
  escapeFeatures: EscapeFeatures;
  featureCount: number;
  mazeId: string;
  numGhosts: number;
  actions: ActionSets;
}

/** The environment settings a policy's weights were fitted against. Spread
 *  them over the caller's params: everything else is the caller's choice. */
export type PolicyEnvParams = Pick<EnvParams, 'mazeId' | 'numGhosts' | 'corridorExitFeature' | 'escapeFeatures'>;

export type SchemaResult =
  | { ok: true; schema: LinearPolicySchema }
  | { ok: false; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Validate a parsed policy file's metadata and weight shape. Every rejection
 *  says why, so the GUI and the tools can report it. */
export function readLinearPolicySchema(data: unknown): SchemaResult {
  const fail = (reason: string): SchemaResult => ({ ok: false, reason });
  if (!isRecord(data)) return fail('not a JSON object');
  if (data.algorithm !== 'linear-qlearning') return fail(`algorithm is ${JSON.stringify(data.algorithm)}, not "linear-qlearning"`);
  const version = data.version;
  if (typeof version !== 'number' || !Number.isInteger(version)) return fail('feature schema version is missing');
  const features = SCHEMA_FEATURES[version];
  if (!features) {
    return fail(`feature schema version ${version} is not supported (supported: ${Object.keys(SCHEMA_FEATURES).join(', ')}); `
      + 'older weights were fitted to different features');
  }
  if (data.escapeFeatures !== undefined && typeof data.escapeFeatures !== 'boolean' && data.escapeFeatures !== 'depth') return fail('escapeFeatures is not a boolean or "depth"');
  if ((data.escapeFeatures ?? false) !== features.escapeFeatures) {
    return fail(`escapeFeatures=${String(data.escapeFeatures ?? false)} contradicts schema version ${version}`);
  }
  if (typeof data.mazeId !== 'string') return fail('mazeId is missing');
  if (!MAZES.some((maze) => maze.id === data.mazeId)) return fail(`maze "${data.mazeId}" is not a known maze`);
  const numGhosts = data.numGhostsEncoded;
  if (typeof numGhosts !== 'number' || !Number.isInteger(numGhosts) || numGhosts < 0) return fail('numGhostsEncoded is not a non-negative integer');
  const actions = loadedActionSets(data as unknown as SerializedLinearPolicy);
  if (!actions) return fail('action sets are malformed, half a pair, or mixed with the legacy route fields');
  const count = featureCount(features.corridorExitFeature, features.escapeFeatures);
  const weights = Array.isArray(data.weights) ? data.weights : null;
  if (!weights || weights.length !== 1 || !Array.isArray(weights[0])) return fail('weights must be one shared vector');
  if (weights[0].length !== count) return fail(`schema ${version} has ${count} features but the file has ${weights[0].length} weights`);
  if (!isRecord(data.hyper)) return fail('hyper is missing');
  return { ok: true, schema: { version, ...features, featureCount: count, mazeId: data.mazeId, numGhosts, actions } };
}

export const policyEnvParams = (schema: LinearPolicySchema): PolicyEnvParams => ({
  mazeId: schema.mazeId,
  numGhosts: schema.numGhosts,
  corridorExitFeature: schema.corridorExitFeature,
  escapeFeatures: schema.escapeFeatures,
});

export interface LoadedLinearPolicy {
  agent: LinearQLearningAgent;
  schema: LinearPolicySchema;
  envParams: PolicyEnvParams;
}

export interface BuildOptions {
  /** Hyperparameters the agent starts with; load() then takes the file's,
   *  keeping these exploration settings (see LinearQLearningAgent.load). */
  hyper?: LinearQHyperParams;
  /** What reset() restores. Default: the file's own action sets. */
  defaultActions?: ActionSets;
}

/** Build an agent shaped by the file's schema, then load its weights. Throws
 *  with the reason when the file cannot be used. */
export function buildLinearAgent(data: unknown, options: BuildOptions = {}): LoadedLinearPolicy {
  const result = readLinearPolicySchema(data);
  if (!result.ok) throw new Error(`Incompatible linear policy: ${result.reason}`);
  const { schema } = result;
  const agent = new LinearQLearningAgent(
    { ...(options.hyper ?? LINEAR_HYPER_DEFAULTS) },
    schema.corridorExitFeature,
    options.defaultActions ?? schema.actions,
    schema.escapeFeatures,
  );
  // The schema check covers what load() checks, except value ranges.
  if (!agent.load(data as SerializedLinearPolicy, schema.numGhosts)) {
    throw new Error('Incompatible linear policy: weights or hyperparameters are not finite');
  }
  return { agent, schema, envParams: policyEnvParams(schema) };
}

/** For tools that run on a fixed environment: refuse a policy whose maze or
 *  ghost count differs, instead of evaluating it somewhere it was not trained. */
export function requirePolicyEnv(schema: LinearPolicySchema, env: Pick<EnvParams, 'mazeId' | 'numGhosts'>): void {
  if (schema.mazeId !== env.mazeId) throw new Error(`Policy was trained on maze "${schema.mazeId}", not "${env.mazeId}"`);
  if (schema.numGhosts !== env.numGhosts) throw new Error(`Policy was trained with ${schema.numGhosts} ghosts, not ${env.numGhosts}`);
}

/** Check a tool's environment against the policy, then switch on the
 *  observation features its weights read. */
export function preparePolicyEnv(
  env: { params: EnvParams; setParams(params: Partial<EnvParams>): void },
  loaded: LoadedLinearPolicy,
): void {
  requirePolicyEnv(loaded.schema, env.params);
  env.setParams(loaded.envParams);
}
