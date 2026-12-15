#!/usr/bin/env bash
# Phase 4 planner arms: matched linear training (250,000 steps, production
# recipe) per arm and training seed, then 1,000 fresh frozen evaluations each.
#   scripts/planner-arms.sh OUT_DIR EVAL_BASE [SEEDS...]
# Arms: A=escape (baseline) B=verified C=endgame D=verified-endgame.
set -euo pipefail
out=$1 evalBase=$2; shift 2
seeds=${*:-31 43 59 71 89}
declare -A arm=([A]=escape [B]=verified [C]=endgame [D]=verified-endgame)
mkdir -p "$out"
for a in A B C D; do for s in $seeds; do
  [ -f "$out/$a-$s/policy-latest.json" ] && continue
  node ./node_modules/vite-node/dist/cli.mjs scripts/overnight-bench.ts -- algorithm=linear routePlanner=${arm[$a]} \
    seed=$s trainingSteps=250000 evalEvery=0 snapshotEvery=0 outDir="$out/$a-$s" > "$out/$a-$s.log" 2>&1 &
done; done
wait
for a in A B C D; do for s in $seeds; do
  scripts/planner-panel.sh "$out/eval/$a-$s" "$out/$a-$s/policy-latest.json" "${arm[$a]}" "$evalBase" 1000 4 > /dev/null &
done; wait; done
