#!/usr/bin/env bash
set -euo pipefail
out=${1:?output directory}
seed=${2:?training seed}
algorithm=${3:?cnn or linear}
runner=node_modules/.bin/vite-node
for budget in 512 2048 clock; do
  dir="$out/$algorithm-$seed-$budget"
  if [[ $algorithm == cnn ]]; then
    limit="trainingSteps=$budget"
    if [[ $budget == clock ]]; then limit=trainingSeconds=45; fi
    "$runner" scripts/cnn-bench.ts -- episodes=10000000 seed="$seed" "$limit" batchSize=8 warmupTransitions=8 trainEvery=16 replayCapacity=512 targetSyncSteps=64 endgameCurriculum=0 evalEpisodes=0 saveWeights=1 outDir="$dir"
  elif [[ $algorithm == linear ]]; then
    limit="trainingSteps=$budget"
    if [[ $budget == clock ]]; then limit=durationMin=0.75; fi
    "$runner" scripts/overnight-bench.ts -- seed="$seed" "$limit" evalEvery=0 snapshotEvery=0 outDir="$dir"
  else
    exit 2
  fi
done
