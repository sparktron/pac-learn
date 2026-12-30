import { describe, expect, test } from 'vitest';
import { canonicalJson, checkManifest, checkManifestsAgree, checkReplay, checkTrainingManifest, checkWrittenTogether, MANIFEST_SCHEMA, selectReplaySeeds, type RunManifest } from './manifest';

const recipe = {
  algorithm: 'linear', mazeFingerprint: 'maze@1:geometry', rulesVersion: 1,
  featureSchema: 6, reward: { winBonus: 1000 }, tdClip: 100, effectiveActions: { train: 'endgame', play: 'none' },
  opponent: { type: 'classic' }, initialHyper: { alpha: 0.02 },
};

const evalManifest = (over: Partial<RunManifest> = {}): RunManifest => ({
  schema: MANIFEST_SCHEMA, kind: 'eval',
  code: { revision: 'abc123', dirty: false, diffSha256: null },
  runtime: { node: 'v22.23.5', platform: 'linux', arch: 'x64' },
  environment: { mazeId: 'classic', fingerprint: 'env-1' },
  featureSchema: 6,
  config: { planner: 'verified-endgame', survival: { mode: 'rescue', depth: 12 }, stallSteps: 40 },
  seed: null,
  games: { count: 500, first: 175_000_000, last: 175_000_499, seedsSha256: 'g0' },
  checkpoint: { path: 'p.json', sha256: 'ck-1' },
  ...over,
});

const trainManifest = (over: Partial<RunManifest> = {}): RunManifest => evalManifest({
  kind: 'train', seed: 31, games: null, config: { algorithm: 'linear', routePlanner: 'endgame' },
  recipe,
  status: { reason: 'completed', totalSteps: 250_000 }, ...over,
});

describe('canonicalJson', () => {
  test('ignores key order at every depth', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: 0 } })).toBe(canonicalJson({ a: { c: 0, d: [1, { x: 1, y: 2 }] }, b: 1 }));
  });
});

describe('checkManifest', () => {
  test('accepts complete manifests', () => {
    expect(checkManifest(evalManifest(), 'm')).toEqual([]);
    expect(checkManifest(trainManifest(), 'm')).toEqual([]);
  });

  test('rejects a missing manifest, another schema version and missing fields', () => {
    expect(checkManifest(undefined, 'm')).toEqual(['m: no manifest']);
    expect(checkManifest({ ...evalManifest(), schema: 'pac-learn/run-manifest@0' }, 'm')).toHaveLength(1);
    expect(checkManifest(evalManifest({ games: null }), 'm')).toEqual(['m: evaluation manifest has no game range']);
    expect(checkManifest({ ...trainManifest(), status: undefined }, 'm')).toEqual(['m: training manifest has no status']);
  });
});

describe('checkManifestsAgree', () => {
  test('shards that split the games of one evaluation agree', () => {
    const b = evalManifest({ games: { count: 500, first: 175_000_500, last: 175_000_999, seedsSha256: 'g1' } });
    expect(checkManifestsAgree([evalManifest(), b], ['s0', 's1'], ['games'])).toEqual([]);
  });

  test('rejects shards with different planner overrides, code or environment', () => {
    const mixed = [
      evalManifest(),
      evalManifest({ config: { planner: 'verified-endgame', survival: { mode: 'rescue', depth: 16 }, stallSteps: 40 } }),
      evalManifest({ code: { revision: 'abc123', dirty: true, diffSha256: 'd1' } }),
      evalManifest({ environment: { mazeId: 'classic', fingerprint: 'env-2' } }),
    ];
    const problems = checkManifestsAgree(mixed, ['s0', 's1', 's2', 's3'], ['games']);
    expect(problems.map(p => p.split(' ').slice(0, 2).join(' '))).toEqual(['s1: config', 's2: code', 's3: environment']);
  });

  test('rejects shards of two different checkpoints', () => {
    expect(checkManifestsAgree([evalManifest(), evalManifest({ checkpoint: { path: 'p.json', sha256: 'ck-2' } })], ['s0', 's1'], ['games']))
      .toEqual([expect.stringMatching(/^s1: checkpoint/)]);
  });
});

describe('checkTrainingManifest', () => {
  const expected = {
    trainingSteps: 250_000, seed: 31, recipe, environment: trainManifest().environment,
    featureSchema: 6, checkpointSha256: 'ck-1',
  };

  test('accepts the completed run whose policy file it describes', () => {
    expect(checkTrainingManifest(trainManifest(), expected)).toEqual([]);
  });

  test('rejects a stale checkpoint: the policy file changed after the manifest', () => {
    expect(checkTrainingManifest(trainManifest(), { ...expected, checkpointSha256: 'ck-other' }))
      .toEqual([expect.stringMatching(/stale or replaced checkpoint/)]);
  });

  test('rejects an interrupted run and one trained with other settings', () => {
    expect(checkTrainingManifest(trainManifest({ status: { reason: 'SIGTERM', totalSteps: 90_000 } }), expected)).toHaveLength(2);
    expect(checkTrainingManifest(trainManifest({ seed: 43, recipe: { ...recipe, algorithm: 'tabular' } }), expected)).toHaveLength(2);
  });

  test.each([
    ['mazeFingerprint', 'same-id-different-maze'], ['rulesVersion', 2], ['featureSchema', 8], ['reward', { winBonus: 900 }],
    ['tdClip', 0], ['effectiveActions', { train: 'endgame', play: 'escape' }], ['opponent', { type: 'hybrid' }],
    ['initialHyper', { alpha: 0.05 }],
  ])('refuses a run when only the recipe field %s differs', (field, value) => {
    expect(checkTrainingManifest(trainManifest({ recipe: { ...recipe, [String(field)]: value } }), expected))
      .toEqual([`training recipe differs: ${field}`]);
  });

  test('refuses a legacy manifest without the resolved recipe', () => {
    expect(checkTrainingManifest(trainManifest({ recipe: undefined }), expected)).toEqual(['manifest has no full training recipe']);
  });

  test('rejects a run with no manifest or no policy file', () => {
    expect(checkTrainingManifest(null, expected)).toEqual(['manifest.json: no manifest']);
    expect(checkTrainingManifest(trainManifest(), { ...expected, checkpointSha256: null })).toEqual(['no policy file to compare with the manifest']);
  });
});

describe('adopting a run from before manifests', () => {
  const rows = [
    { seed: 10, outcome: 'clear', steps: 500, left: 0 },
    { seed: 11, outcome: 'capture', steps: 90, left: 40 },
    { seed: 12, outcome: 'clear', steps: 510, left: 0 },
    { seed: 13, outcome: 'timeout', steps: 1000, left: 2 },
    { seed: 14, outcome: 'clear', steps: 520, left: 0 },
    { seed: 15, outcome: 'clear', steps: 530, left: 0 },
  ];
  test('replays every loss plus evenly spread clears', () => {
    expect(selectReplaySeeds(rows, 2)).toEqual([10, 11, 13, 14]);
    expect(selectReplaySeeds(rows, 99)).toEqual([10, 11, 12, 13, 14, 15]);
  });
  test('accepts an exact replay and names every diverging game', () => {
    expect(checkReplay(rows, rows.slice(0, 3))).toEqual([]);
    const off = [{ ...rows[1], outcome: 'clear', left: 0 }, { seed: 99, outcome: 'clear' }];
    expect(checkReplay(rows, off)).toEqual(['game 11: outcome capture → clear, left 40 → 0', 'game 99: not in the archived evaluation']);
    expect(checkReplay(rows, [])).toEqual(['no games replayed']);
  });
  test('requires the policy to be written with its summary and before its evaluation', () => {
    expect(checkWrittenTogether({ policy: 1000, summary: 1001, evaluationStarted: 60000 })).toEqual([]);
    expect(checkWrittenTogether({ policy: 90000, summary: 1000, evaluationStarted: 60000 })).toEqual([
      'policy written 89.0 s from its summary; expected together', 'policy written 30.0 s after its evaluation started']);
  });
});
