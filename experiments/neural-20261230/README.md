# Independent motion network

These five final checkpoints are research artifacts for the headless runner. Each
stores the weights, seed and settings. The GUI linear policy loader uses a
different format. The networks scored 72/1,000 clears on 200 shared development
games. Keep all seeds together when reporting performance.

That score is from the board used before the Classic ghost-house doorway was
closed. The commands below now play the closed board, where the same checkpoints
clear 93/1,000 of those games. On the same closed board the linear controls clear
420 (A) and 403 (motion) of 1,000. Compare scores only within one board.

Replay the frozen networks from the repository root using Node 22 and installed
dependencies. Choose an empty output directory for every run.

```bash
out=$(mktemp -d)
for seed in 31 43 59 71 89; do
  node node_modules/vite-node/dist/cli.mjs scripts/train-motion-network.ts -- \
    "$out" "$seed" "experiments/neural-20261230/seed-$seed.json"
done
```

Omit the final JSON argument to train from scratch at the new 0.00025 rate.
Pass `--original-rate` in its place for the original 0.001 rate on the current board. Every 50,000 steps the
trainer saves inference weights and automatically scores the final checkpoint.
To score an intermediate checkpoint, pass its path as the third argument.
Append `--diagnostics` to also write `diagnostics.jsonl` with per-game counts
of decisions, reversals and decisions at least 32 steps since pellet pickup.
Use a separate output directory per training step.

The model has a shared 32-unit ReLU hidden layer with a scalar Q output.
The existing constant input supplies the hidden bias. Q-values use hundredths
of the original reward. Actions are all legal moves. The pellet direction
still uses the standard nearest-pellet search. There is no escape simulation.

For paired analysis, generate the baseline file with
`scripts/eval-motion.ts -- A_DIR MOTION_DIR 153000000 200 --transfer` via vite-node,
redirecting stdout to baseline.jsonl. `--transfer` admits policies trained before the
doorway was closed. The training flags and seed lists are in test_history.md.
Run `node scripts/compare-motion.mjs baseline.jsonl "$out"/neural-*/rows.jsonl`.
