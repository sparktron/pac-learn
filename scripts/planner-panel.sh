#!/usr/bin/env bash
# Sharded frozen-policy planner evaluation, merged into OUT_DIR/merged.json.
#   scripts/planner-panel.sh OUT_DIR POLICY.json PLANNER SEED_BASE GAMES [SHARDS] [EXTRA ARGS...]
set -euo pipefail
out=$1 policy=$2 planner=$3 base=$4 games=$5 shards=${6:-5}
shift $(( $# < 6 ? $# : 6 ))
mkdir -p "$out"
per=$(( (games + shards - 1) / shards ))
for ((i = 0; i < shards; i++)); do
  b=$(( base + i * per )); n=$(( games - i * per < per ? games - i * per : per ))
  (( n > 0 )) || continue
  node ./node_modules/vite-node/dist/cli.mjs scripts/planner-eval.ts -- "$out/shard-$i.json" "$policy" "$planner" "$b" "$n" "$@" > "$out/shard-$i.log" &
done
wait
node ./node_modules/vite-node/dist/cli.mjs scripts/planner-merge.ts -- "$out/merged.json" "$out"/shard-*.json
