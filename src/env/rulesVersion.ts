/** Unversioned policies and replays use the historical step order. */
export const ENV_RULES_VERSION = 1;
export const STRICT_RULES_VERSION = 2;
export type RulesVersion = typeof ENV_RULES_VERSION | typeof STRICT_RULES_VERSION;

export const isRulesVersion = (value: unknown): value is RulesVersion =>
  value === ENV_RULES_VERSION || value === STRICT_RULES_VERSION;
