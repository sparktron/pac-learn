# Neutral starts for the motion network

The five files are frozen final checkpoints from 250,000 steps on strict
Classic. They were trained with `--neutral-output`: random hidden units and zero
output weights. The gain did not replicate on ten fresh training seeds
([validation](../motion-validation/README.md)), so random output is the default. This makes all legal moves tie at initialization. The seeded
tie breaker and exploration still operate. The network learns from game rewards
with no escape planner. These research files use the headless runner.

Replay the disjoint 500-game panel per member from the project root with Node 22.

```bash
set -eu
D=$(mktemp -d)
cli=node_modules/vite-node/dist/cli.mjs
mkdir "$D/neutral" "$D/random"
for s in 31 43 59 71 89; do
  node "$cli" scripts/train-motion-network.ts -- "$D/neutral" "$s" "experiments/motion-consistency/neutral-$s.json" --confirmation
  node "$cli" scripts/train-motion-network.ts -- "$D/random" "$s" "experiments/neural-stability/slow-$s.json" --confirmation
  mkdir "$D/motion-$s"
  cp "experiments/neural-stability/linear-$s.json" "$D/motion-$s/policy-latest.json"
done
node "$cli" scripts/eval-motion.ts -- - "$D" 721000000 500 > "$D/linear.jsonl"
for a in neutral random; do
  cat "$D/$a"/neural-*/rows.jsonl > "$D/$a.jsonl"
done
for a in random linear; do
  node scripts/compare-stability.mjs "$D/$a.jsonl" "$D/neutral.jsonl" --confirmation
done
```

To train from scratch, run
`node node_modules/vite-node/dist/cli.mjs scripts/train-motion-network.ts -- OUTPUT_DIR MEMBER --neutral-output`
with a fresh output root. The optional training flags are mutually exclusive.
Without `--neutral-output`, every arm starts from random output weights. Use no
flag for the default, `--ema` to score an exponential average with half-life
1,000 optimizer updates, `--short-horizon` for discount 0.95, or `--init=31`
to replace only the initialization seed. The archived 0.001 arm still uses
`--original-rate`. Training evaluates the final model on the original 200
development games. The separate confirmation panel is for frozen replay.

Run `node node_modules/vite-node/dist/cli.mjs scripts/motion-divergence.ts -- 71`
to trace the first different action on each development board against the
linear control. The optional second argument is an alternate checkpoint.
A corridor has exactly two legal moves and a junction has at least three.
Stalls count decisions at least 32 steps since the last pellet. First
differences describe choices along shared prefixes and cannot establish
what would happen if just that move were replaced.
