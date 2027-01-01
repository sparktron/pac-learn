# Neural stability on the closed Classic maze

These are all final 250k checkpoints, including the weak runs. The neural
trainer uses Adam at 0.00025 (slow). The original rate was 0.001. Linear
motion is an independent all-legal control. Each checkpoint records the maze.
The SHA-256 of the UTF-8 maze fingerprint is
`e50a101b602cafd10cefca964fc42df42d4a394b0ac644965b1b67611d979042`.

Replay all three arms from the repo root with Node 22. The output directory
must be new. The neural files use the research runner, separate from the GUI.

```bash
set -eu
D=$(mktemp -d)
P=experiments/neural-stability
cli=node_modules/vite-node/dist/cli.mjs
mkdir "$D/original" "$D/slow"
for s in 31 43 59 71 89; do
  for arm in original slow; do
    node "$cli" scripts/train-motion-network.ts -- "$D/$arm" "$s" "$P/$arm-$s.json" --diagnostics
  done
  mkdir "$D/motion-$s"
  cp "$P/linear-$s.json" "$D/motion-$s/policy-latest.json"
done
node "$cli" scripts/eval-motion.ts -- - "$D" > "$D/linear.jsonl"
for arm in original slow; do
  cat "$D/$arm"/neural-*/rows.jsonl > "$D/$arm.jsonl"
done
for arm in original linear; do
  node scripts/compare-stability.mjs "$D/$arm.jsonl" "$D/slow.jsonl"
done
```

To reproduce the junction analysis, train into fresh directories. The first
network controls the entire trajectory. At every visit with three or more
moves and a legal reversal, all five checkpoints score the same feature vectors.
The signed margin is Q(reverse) minus the highest Q among the other moves.
A positive margin strictly favors reversing. Displacement counts the 50k
choice falling strictly below the new maximum. Values use scaled reward units.

```bash
D=$(mktemp -d)
cli=node_modules/vite-node/dist/cli.mjs
mkdir "$D/original" "$D/slow" "$D/mid"
for s in 31 43 59 71 89; do
  node "$cli" scripts/train-motion-network.ts -- "$D/original" "$s" --original-rate
  node "$cli" scripts/train-motion-network.ts -- "$D/slow" "$s" --random-output
  node "$cli" scripts/motion-junctions.ts -- "$D/original" "$s" > "$D/junctions-$s.jsonl"
  node "$cli" scripts/train-motion-network.ts -- "$D/mid" "$s" "$D/original/neural-$s/model-100000.json"
  node "$cli" scripts/overnight-bench.ts -- outDir="$D/motion-$s" seed="$s" rulesVersion=2 \
    trainingSteps=250000 epsSteps=250000 epsEnd=0.07 eps=0.30 epsMin=0.05 splitStreams=1 \
    trainActions=none playActions=none tdClip=0 motionFeatures=1 evalPanels=153000000 \
    evalEpisodes=200 evalEvery=999999 snapshotEvery=0
done
```
