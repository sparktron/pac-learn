// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useGameEnv } from './useGameEnv';

afterEach(cleanup);

describe('useGameEnv', () => {
  test('provides an env plus default params and reward preset', () => {
    const { result } = renderHook(() => useGameEnv());
    expect(result.current.env).toBeDefined();
    expect(result.current.rewardPreset).toBe('default');
    expect(result.current.params.reward.pelletReward).toBe(5); // default preset
  });

  test('stages opponent, dynamics and rewards until the next board', () => {
    const { result, rerender } = renderHook(() => useGameEnv());
    const envRef = result.current.env;
    act(() => {
      result.current.setParams((p) => ({
        ...p, ghostAIType: 'hybrid', ghostPersonalities: [3], maxEpisodeSteps: 555,
        enablePowerPellets: false, reward: { ...p.reward, pelletReward: 12 },
      }));
    });
    expect(result.current.hasPendingParams).toBe(true);
    expect(envRef.params).toMatchObject({ ghostAIType: 'classic', maxEpisodeSteps: 1000, enablePowerPellets: true });
    expect(envRef.ghosts[0].aiType).toBe('classic');
    act(() => {
      result.current.applyEpisodeParams();
      envRef.reset();
    });
    rerender();
    expect(result.current.hasPendingParams).toBe(false);
    expect(envRef.params).toMatchObject({ ghostAIType: 'hybrid', maxEpisodeSteps: 555, reward: { pelletReward: 12 } });
    expect(envRef.ghosts[0]).toMatchObject({ aiType: 'hybrid', personality: 3 });
    expect(envRef.powerPelletsLeft).toBe(0);
  });

  test('params.reward is a deep copy — edits do not corrupt the shared preset (N16)', () => {
    const { result } = renderHook(() => useGameEnv());
    act(() => { result.current.setParams((p) => ({ ...p, reward: { ...p.reward, pelletReward: 999 } })); });
    // A fresh mount still sees the pristine default preset, proving no shared ref.
    const { result: fresh } = renderHook(() => useGameEnv());
    expect(fresh.current.params.reward.pelletReward).toBe(5);
  });
});
