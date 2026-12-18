#!/usr/bin/env bash
# Sharded frozen-policy planner evaluation, merged into OUT_DIR/merged.json.
#   scripts/planner-panel.sh OUT_DIR POLICY.json PLANNER SEED_BASE GAMES [SHARDS] [EXTRA ARGS...]
# Runs on Node 22 (scripts/lib/node22.sh). Exits nonzero if any shard fails, a
# shard file or merged.json is missing, or the merge does not hold exactly the
# games SEED_BASE .. SEED_BASE+GAMES-1.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/node22.sh"
out=$1 policy=$2 planner=$3 base=$4 games=$5 shards=${6:-5}
shift $(( $# < 6 ? $# : 6 ))
# Check before clearing old shard files: SHARDS=0 divides by zero below, and
# GAMES=0 would start no shards and merge an empty file list.
[[ "$base" =~ ^[0-9]+$ ]] || { echo "[planner-panel] SEED_BASE must be a non-negative integer, got '$base'" >&2; exit 2; }
[[ "$games" =~ ^[1-9][0-9]*$ ]] || { echo "[planner-panel] GAMES must be a positive integer, got '$games'" >&2; exit 2; }
[[ "$shards" =~ ^[1-9][0-9]*$ ]] || { echo "[planner-panel] SHARDS must be a positive integer, got '$shards'" >&2; exit 2; }
mkdir -p "$out"
rm -f "$out"/shard-*.json "$out/merged.json"
per=$(( (games + shards - 1) / shards ))
pids=() idx=()
for ((i = 0; i < shards; i++)); do
  b=$(( base + i * per )); n=$(( games - i * per < per ? games - i * per : per ))
  (( n > 0 )) || continue
  node ./node_modules/vite-node/dist/cli.mjs scripts/planner-eval.ts -- "$out/shard-$i.json" "$policy" "$planner" "$b" "$n" "$@" > "$out/shard-$i.log" 2>&1 &
  pids+=("$!") idx+=("$i")
done
failed=0
for k in "${!pids[@]}"; do
  i=${idx[$k]}
  if ! wait "${pids[$k]}"; then
    echo "[planner-panel] shard $i failed ($out/shard-$i.log):" >&2
    tail -n 5 "$out/shard-$i.log" >&2
    failed=1
  elif [[ ! -s "$out/shard-$i.json" ]]; then
    echo "[planner-panel] shard $i exited 0 but wrote no $out/shard-$i.json" >&2
    failed=1
  fi
done
(( failed == 0 )) || { echo "[planner-panel] aborting: not merging $out" >&2; exit 1; }
shard_files=()
for i in "${idx[@]}"; do shard_files+=("$out/shard-$i.json"); done
node ./node_modules/vite-node/dist/cli.mjs scripts/planner-merge.ts -- "$out/merged.json" "${shard_files[@]}"
[[ -s "$out/merged.json" ]] || { echo "[planner-panel] merge wrote no $out/merged.json" >&2; exit 1; }
node -e '
const [file, base, games] = [process.argv[1], +process.argv[2], +process.argv[3]];
const m = JSON.parse(require("fs").readFileSync(file, "utf8"));
const seeds = new Set((m.rows ?? []).map(r => r.seed));
const ok = m.summary.games === games && seeds.size === games &&
  [...seeds].every(s => s >= base && s < base + games);
if (!ok) { console.error(`[planner-panel] ${file}: expected ${games} distinct games from ${base}, found ${m.summary.games} (${seeds.size} distinct seeds)`); process.exit(1); }
' "$out/merged.json" "$base" "$games"
