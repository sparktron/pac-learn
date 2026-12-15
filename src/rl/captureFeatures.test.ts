import { describe, expect, it } from 'vitest';
import { PacmanEnvironment } from '../env/environment';
import { captureFeatures } from '../../scripts/capture-features';

describe('capture features', () => {
  it('encodes the candidate direction and keeps the state unchanged', () => {
    const env = new PacmanEnvironment();
    env.reset(21000000);
    const obs = env.observe();
    const actions = env.getLegalActionIndices();
    expect(actions.length).toBeGreaterThan(1);
    const before = JSON.stringify(env.observe());
    const a = captureFeatures(env, obs, actions[0]);
    const b = captureFeatures(env, obs, actions[1]);
    expect(a).toHaveLength(121);
    expect(a.slice(9, 13).reduce((sum, value) => sum + value, 0)).toBe(1);
    expect(a.slice(9, 13)).not.toEqual(b.slice(9, 13));
    expect(a.every(Number.isFinite)).toBe(true);
    expect(JSON.stringify(env.observe())).toBe(before);
  });
});
