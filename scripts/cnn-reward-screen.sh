#!/usr/bin/env bash
# Fresh matched CNN runs under the four app presets plus two research candidates.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p bench-out
out_root="${1:-$(mktemp -d bench-out/cnn-rewards.XXXXXX)}"
backend="${BACKEND:-native-gpu}"
steps="${TRAINING_STEPS:-100000}"
eval_episodes="${EVAL_EPISODES:-50}"
if [[ ! "$eval_episodes" =~ ^[1-9][0-9]*$ ]]; then
  echo "EVAL_EPISODES must be a positive integer for the reward screen." >&2
  exit 1
fi
presets=(default ghost-hunting pellet-collection survival less-ghost-bonus capture-penalty-120)

for seed in 7 11; do
  for preset in "${presets[@]}"; do
    dir="$out_root/seed-$seed-$preset"
    if [[ -e "$dir" ]]; then
      echo "Refusing to overwrite $dir. Choose a fresh output root." >&2
      exit 1
    fi
  done
done

printf 'Results directory: %s\n' "$out_root"
for seed in 7 11; do
  for preset in "${presets[@]}"; do
    dir="$out_root/seed-$seed-$preset"
    mkdir -p "$dir"
    printf '\n=== seed=%s preset=%s steps=%s ===\n' "$seed" "$preset" "$steps"
    npm run bench:cnn -- backend="$backend" seed="$seed" preset="$preset" \
      gamma=0.99 observation=legacy trainingSteps="$steps" episodes=10000000 \
      maxSteps=1000 maze=pacman-classic ghosts=2 endgameCurriculum=0 \
      trainEvery=16 warmupTransitions=16 batchSize=16 replayCapacity=50000 \
      learningRate=0.001 targetSyncSteps=2000 eps=0.3 epsDecay=0.9995 epsMin=0.05 \
      evalEpisodes="$eval_episodes" evalPanels=1000000,2000000,3000000,4000000 \
      saveWeights=1 outDir="$dir" 2>&1 | tee "$dir/run.log"
  done
done

node --input-type=module - "$out_root" "${presets[@]}" <<'JS' | tee "$out_root/results.tsv"
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const [root, ...presets] = process.argv.slice(2);
const rows = presets.flatMap(preset => [7, 11].map(seed => {
  const { config, panels } = JSON.parse(readFileSync(join(root, `seed-${seed}-${preset}`, 'summary.json'), 'utf8'));
  const games = panels.length * config.evalEpisodes;
  const sum = key => panels.reduce((total, panel) => total + panel[key], 0);
  return {
    preset, seed, games, wins: sum('wins'), captures: sum('captures'), timeouts: sum('timeouts'),
    pelletsLeft: sum('meanPelletsLeft') / panels.length,
    score: sum('avgScore') / panels.length,
    reversals: 100 * sum('reversals') / sum('steps'),
  };
}));
const columns = ['preset','seed','games','wins','captures','timeouts','pelletsLeft','score','reversals'];
console.log(columns.join('\t'));
for (const row of rows) {
  console.log(columns.map(key => typeof row[key] === 'number' && !Number.isInteger(row[key])
    ? row[key].toFixed(3) : row[key]).join('\t'));
}
JS
