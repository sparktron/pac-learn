#!/usr/bin/env bash
# Run from any directory; use Node 22 with the native GPU addon installed.
set -euo pipefail
cd "$(dirname "$0")/.."
out_root="${1:-bench-out/2026-12-08-cnn-gamma}"
backend="${BACKEND:-native-gpu}"
steps="${TRAINING_STEPS:-250000}"
eval_episodes="${EVAL_EPISODES:-50}"
dirs=()
for seed in 7 11; do
  for gamma in 0.997 0.99; do
    dir="$out_root/seed-${seed}-gamma-${gamma}"
    if [[ -e "$dir" ]]; then
      echo "Refusing to overwrite $dir; choose a fresh output root." >&2
      exit 1
    fi
    dirs+=("$dir")
  done
done
for seed in 7 11; do
  for gamma in 0.997 0.99; do
    dir="$out_root/seed-${seed}-gamma-${gamma}"
    mkdir -p "$dir"
    printf '\n=== seed=%s gamma=%s steps=%s ===\n' "$seed" "$gamma" "$steps"
    npm run bench:cnn -- backend="$backend" seed="$seed" gamma="$gamma" \
      trainingSteps="$steps" episodes=10000000 maxSteps=1000 \
      observation=legacy maze=pacman-classic ghosts=2 endgameCurriculum=0 \
      trainEvery=16 warmupTransitions=16 batchSize=16 replayCapacity=50000 \
      learningRate=0.001 targetSyncSteps=2000 eps=0.3 epsDecay=0.9995 epsMin=0.05 \
      evalEpisodes="$eval_episodes" evalPanels=1000000,2000000,3000000,4000000 \
      saveWeights=1 outDir="$dir" 2>&1 | tee "$dir/run.log"
  done
done
node ./node_modules/vite-node/dist/cli.mjs scripts/cnn-calibrate.ts -- "${dirs[@]}" \
  2>&1 | tee "$out_root/calibration.log"
