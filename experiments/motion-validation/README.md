# Independent validation of neutral initialization

[Protocol](plan.md) · [Machine-readable results](results.jsonl) · [Frozen game rows](rows/)

The neutral initialization gain did not replicate. Two of ten training seeds
improved over random initialization. Neutral cleared 37.88% of games, random
cleared 43.46%, and linear motion cleared 39.34%. The paired 95% interval for
neutral minus random was −14.38 to +1.70 percentage points. The interval
against linear motion was −10.16 to +5.74 points. Both comparisons missed
the preregistered gate.

Seed 109 accounted for all five neutral timeouts and a 37.8-point clear-rate
shortfall versus its random counterpart. Excluding that seed descriptively
leaves a 2.0-point deficit. The primary estimate includes all ten seeds.

## Reproduce

Run from the repository root with dependencies installed and Node 22.

```bash
bash experiments/motion-validation/run.sh bench-out/my-motion-validation
node experiments/motion-validation/analyze.mjs bench-out/my-motion-validation
node experiments/motion-validation/analyze.mjs experiments/motion-validation/rows
```

Training ran on Linux x86_64 with Node 22.23.5 and an Intel i9-10900K
(20 logical CPUs, at most six concurrent training processes). The source
was `8fc573f23017589840f8e3abb515018122419cd1` with the two evaluator
CLI changes and experiment runner in this validation commit. Training
logic was unchanged. The archived JSONL panels contain the full maze
fingerprints and frozen checkpoint hashes. Local logs, configs, checkpoints,
and the source patch are in `bench-out/motion-validation.45oCwd/`.
