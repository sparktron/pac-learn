import { MAZES, policyMazeProblem } from '../mazes/mazes';
import { ENV_RULES_VERSION, isRulesVersion, type RulesVersion } from '../env/rulesVersion';
import type { EnvParams } from '../env/environment';
import type { EscapeFeatures } from '../env/escapeRoutes';
import type { ActionSets } from './actionSets';
import {
  CORRIDOR_ESCAPE_FEATURE_SCHEMA_VERSION,
  CORRIDOR_FEATURE_SCHEMA_VERSION,
  ESCAPE_DEPTH_FEATURE_SCHEMA_VERSION,
  ESCAPE_FEATURE_SCHEMA_VERSION,
  FEATURE_SCHEMA_VERSION,
  MOTION_FEATURE_SCHEMA_VERSION,
  featureCount,
  LinearQLearningAgent,
  loadedActionSets,
  type LinearQHyperParams,
  type SerializedLinearPolicy,
} from './linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from './hyperDefaults';

/** Feature schema version → the observation features it was trained on.
 *  Version 12 adds six motion features to the nine base features. */
export const SCHEMA_FEATURES: Partial<Record<number, { corridorExitFeature: boolean; escapeFeatures: EscapeFeatures; motionFeatures: boolean }>> = {
  [FEATURE_SCHEMA_VERSION]: { corridorExitFeature: false, escapeFeatures: false, motionFeatures: false },
  [CORRIDOR_FEATURE_SCHEMA_VERSION]: { corridorExitFeature: true, escapeFeatures: false, motionFeatures: false },
  [ESCAPE_FEATURE_SCHEMA_VERSION]: { corridorExitFeature: false, escapeFeatures: true, motionFeatures: false },
  [CORRIDOR_ESCAPE_FEATURE_SCHEMA_VERSION]: { corridorExitFeature: true, escapeFeatures: true, motionFeatures: false },
  [ESCAPE_DEPTH_FEATURE_SCHEMA_VERSION]: { corridorExitFeature: false, escapeFeatures: 'depth', motionFeatures: false },
  [MOTION_FEATURE_SCHEMA_VERSION]: { corridorExitFeature: false, escapeFeatures: false, motionFeatures: true },
};

export interface LinearPolicySchema {
  rulesVersion: RulesVersion;
  version: number;
  corridorExitFeature: boolean;
  escapeFeatures: EscapeFeatures;
  motionFeatures: boolean;
  featureCount: number;
  mazeId: string;
  numGhosts: number;
  actions: ActionSets;
}

/** The environment settings a policy's weights were fitted against. Spread
 *  them over the caller's params: everything else is the caller's choice. */
export type PolicyEnvParams = Pick<EnvParams, 'mazeId' | 'numGhosts' | 'corridorExitFeature' | 'escapeFeatures' | 'motionFeatures'>;

export type SchemaResult =
  | { ok: true; schema: LinearPolicySchema }
  | { ok: false; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Validate a parsed policy file's metadata and weight shape. Every rejection
 *  says why, so the GUI and the tools can report it. */
export function readLinearPolicySchema(data: unknown, allowTransfer = false): SchemaResult {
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
  for (const flag of ['corridorExitFeature', 'escapeFeatures', 'motionFeatures'] as const) {
    const allowsDepth = flag === 'escapeFeatures';
    if (data[flag] !== undefined && typeof data[flag] !== 'boolean' && !(allowsDepth && data[flag] === 'depth')) {
      return fail(`${flag} is not a boolean${allowsDepth ? ' or "depth"' : ''}`);
    }
    // Legacy corridor schemas inferred this flag from the version alone.
    if (flag === 'corridorExitFeature' && data[flag] === undefined) continue;
    if ((data[flag] ?? false) !== features[flag]) {
      return fail(`${flag}=${String(data[flag] ?? false)} contradicts schema version ${version}`);
    }
  }
  if (typeof data.mazeId !== 'string') return fail('mazeId is missing');
  if (!MAZES.some((maze) => maze.id === data.mazeId)) return fail(`maze "${data.mazeId}" is not a known maze`);
  const mazeProblem = policyMazeProblem({ mazeId: data.mazeId, mazeFingerprint: data.mazeFingerprint }, allowTransfer);
  if (mazeProblem) return fail(mazeProblem);
  const rulesVersion = data.rulesVersion === undefined ? ENV_RULES_VERSION : data.rulesVersion;
  if (!isRulesVersion(rulesVersion)) return fail(`unsupported environment rules version ${String(rulesVersion)}`);
  const numGhosts = data.numGhostsEncoded;
  if (typeof numGhosts !== 'number' || !Number.isInteger(numGhosts) || numGhosts < 0) return fail('numGhostsEncoded is not a non-negative integer');
  const actions = loadedActionSets(data as unknown as SerializedLinearPolicy);
  if (!actions) return fail('action sets are malformed, half a pair, or mixed with the legacy route fields');
  if (features.motionFeatures && (data.trainActions !== 'none' || data.playActions !== 'none')) {
    return fail('motionFeatures requires explicit trainActions and playActions both "none"');
  }
  const count = featureCount(features.corridorExitFeature, features.escapeFeatures, features.motionFeatures);
  const weights = Array.isArray(data.weights) ? data.weights : null;
  if (!weights || weights.length !== 1 || !Array.isArray(weights[0])) return fail('weights must be one shared vector');
  if (weights[0].length !== count) return fail(`schema ${version} has ${count} features but the file has ${weights[0].length} weights`);
  if (!isRecord(data.hyper)) return fail('hyper is missing');
  return { ok: true, schema: { version, rulesVersion, ...features, featureCount: count, mazeId: data.mazeId, numGhosts, actions } };
}

export const policyEnvParams = (schema: LinearPolicySchema): PolicyEnvParams => ({
  mazeId: schema.mazeId,
  numGhosts: schema.numGhosts,
  corridorExitFeature: schema.corridorExitFeature,
  escapeFeatures: schema.escapeFeatures,
  motionFeatures: schema.motionFeatures,
});

export interface LoadedLinearPolicy {
  agent: LinearQLearningAgent;
  schema: LinearPolicySchema;
  envParams: PolicyEnvParams;
}

export interface BuildOptions {
  /** Allow a deliberate warm start across maze geometry or rules versions. */
  allowTransfer?: boolean;
  /** Hyperparameters the agent starts with; load() then takes the file's,
   *  keeping these exploration settings (see LinearQLearningAgent.load). */
  hyper?: LinearQHyperParams;
  /** What reset() restores. Default: the file's own action sets. */
  defaultActions?: ActionSets;
}

/** Build an agent shaped by the file's schema, then load its weights. Throws
 *  with the reason when the file cannot be used. */
export function buildLinearAgent(data: unknown, options: BuildOptions = {}): LoadedLinearPolicy {
  const result = readLinearPolicySchema(data, options.allowTransfer);
  if (!result.ok) throw new Error(`Incompatible linear policy: ${result.reason}`);
  const { schema } = result;
  const agent = new LinearQLearningAgent(
    { ...(options.hyper ?? LINEAR_HYPER_DEFAULTS) },
    schema.corridorExitFeature,
    options.defaultActions ?? schema.actions,
    schema.escapeFeatures,
    schema.motionFeatures,
  );
  // The schema check covers what load() checks, except value ranges.
  if (!agent.load(data as SerializedLinearPolicy, schema.numGhosts, options.allowTransfer, schema.rulesVersion)) {
    throw new Error('Incompatible linear policy: weights or hyperparameters are not finite, or nStep is invalid');
  }
  return { agent, schema, envParams: policyEnvParams(schema) };
}

/** For tools that run on a fixed environment: refuse a policy whose maze or
 *  ghost count differs, instead of evaluating it somewhere it was not trained. */
export function requirePolicyEnv(schema: LinearPolicySchema, env: Pick<EnvParams, 'mazeId' | 'numGhosts' | 'rulesVersion'>, allowRulesTransfer = false): void {
  if (schema.mazeId !== env.mazeId) throw new Error(`Policy was trained on maze "${schema.mazeId}", not "${env.mazeId}"`);
  if (schema.numGhosts !== env.numGhosts) throw new Error(`Policy was trained with ${schema.numGhosts} ghosts, not ${env.numGhosts}`);
  if (!allowRulesTransfer && schema.rulesVersion !== (env.rulesVersion ?? ENV_RULES_VERSION)) {
    throw new Error(`Policy uses rules version ${schema.rulesVersion}; environment uses ${env.rulesVersion ?? ENV_RULES_VERSION}`);
  }
}

/** Check a tool's environment against the policy, then switch on the
 *  observation features its weights read. */
export function preparePolicyEnv(
  env: { params: EnvParams; setParams(params: Partial<EnvParams>): void },
  loaded: LoadedLinearPolicy,
  allowRulesTransfer = false,
): void {
  requirePolicyEnv(loaded.schema, env.params, allowRulesTransfer);
  env.setParams(loaded.envParams);
}
