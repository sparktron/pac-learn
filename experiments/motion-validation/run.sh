#!/usr/bin/env bash
set -euo pipefail

# Run from the repo root with Node 22 and a fresh or empty output directory.
out=${1:?supply an empty output directory}
mkdir -p "$out"
if [[ -n $(ls -A "$out") ]]; then
  echo "Expected an empty output directory" >&2
  exit 1
fi

cli=node_modules/vite-node/dist/cli.mjs
members=(103 107 109 113 127 131 137 139 149 151)
first=836000000
games=500
mkdir "$out"/{neutral,random,panel-neutral,panel-random}
mkdir "$out"/logs
git rev-parse HEAD > "$out/revision"
git status --porcelain > "$out/status"
git diff HEAD -- scripts/train-motion-network.ts scripts/eval-motion.ts > "$out/runner.patch"
node --version > "$out/node-version"
lscpu > "$out/cpu"
for member in "${members[@]}"; do
  for arm in neutral random linear; do
    printf '%s %s\n' "$arm" "$member"
  done
done | xargs -n 2 -P 6 bash -eu -c '
  out=$1 cli=$2 first=$3 games=$4 arm=$5 member=$6
  exec > "$out/logs/$arm-$member.log" 2>&1
  if [[ $arm == linear ]]; then
    node "$cli" scripts/overnight-bench.ts -- outDir="$out/motion-$member" seed="$member" rulesVersion=2 \
      trainingSteps=250000 epsSteps=250000 epsEnd=0.07 eps=0.30 epsMin=0.05 splitStreams=1 \
      trainActions=none playActions=none tdClip=0 motionFeatures=1 evalPanels=153000000 \
      evalEpisodes=200 evalEvery=999999 snapshotEvery=0
  else
    mode=()
    if [[ $arm == neutral ]]; then mode=(--neutral-output); fi
    node "$cli" scripts/train-motion-network.ts -- "$out/$arm" "$member" "${mode[@]}"
    node "$cli" scripts/train-motion-network.ts -- "$out/panel-$arm" "$member" \
      "$out/$arm/neural-$member/model-250000.json" "--panel=$first,$games"
  fi
' _ "$out" "$cli" "$first" "$games"
node "$cli" scripts/eval-motion.ts -- - "$out" "$first" "$games" \
  "--members=$(IFS=,; echo "${members[*]}")" > "$out/linear.jsonl"
for arm in neutral random; do
  cat "$out/panel-$arm"/neural-*/rows.jsonl > "$out/$arm.jsonl"
done
