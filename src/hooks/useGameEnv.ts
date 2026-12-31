import { useCallback, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { canonicalJson } from '../bench/manifest';
import { createDefaultEnv, type EnvParams, type PacmanEnvironment } from '../env/environment';
import { DEFAULT_TRAINING_PRESET } from '../rl/trainingPreset';

export interface GameEnv {
  env: PacmanEnvironment;
  params: EnvParams;
  setParams: Dispatch<SetStateAction<EnvParams>>;
  applyEpisodeParams: () => void;
  hasPendingParams: boolean;
  rewardPreset: string;
  setRewardPreset: Dispatch<SetStateAction<string>>;
}

// The feature flags belong to the agent's schema and are applied when it is replaced.
const episodeParams = ({ corridorExitFeature: _corridor, escapeFeatures: _escape, motionFeatures: _motion, ...params }: EnvParams) => params;

/** Hold board edits until the controller is about to reset the environment. */
export function useGameEnv(): GameEnv {
  const env = useMemo(() => createDefaultEnv(), []);
  // N16: structuredClone so params (and its nested reward object) shares no
  // reference with env.params or the reward preset — a direct reference
  // would be mutated by reward-field edits and silently corrupt the preset.
  const [params, setParams] = useState<EnvParams>(
    () => structuredClone(env.params),
  );
  const [rewardPreset, setRewardPreset] = useState<string>(DEFAULT_TRAINING_PRESET.rewardPreset);

  const draft = useRef(params);
  const applied = useRef(params);
  useLayoutEffect(() => { draft.current = params; }, [params]);
  const applyEpisodeParams = useCallback(() => {
    if (draft.current === applied.current) return;
    const next = episodeParams(draft.current);
    if (canonicalJson(next) !== canonicalJson(episodeParams(env.params))) {
      env.setParams({ ...next, ghostAITypes: next.ghostAITypes });
    }
    applied.current = draft.current;
  }, [env]);
  const active = env.params;
  const hasPendingParams = useMemo(
    () => canonicalJson(episodeParams(params)) !== canonicalJson(episodeParams(active)),
    [params, active],
  );

  return { env, params, setParams, applyEpisodeParams, hasPendingParams, rewardPreset, setRewardPreset };
}
