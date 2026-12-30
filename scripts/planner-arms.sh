#!/usr/bin/env bash
# Phase 4 planner arms: matched linear training (250,000 steps, production
# recipe) per arm and training seed, then 1,000 fresh frozen evaluations each.
#   scripts/planner-arms.sh OUT_DIR EVAL_BASE [SEEDS...]
# Arms: A=escape (baseline) B=verified C=endgame D=verified-endgame.
# An existing run is reused only if it completed with these settings
# (scripts/check-run.ts); otherwise the script stops rather than evaluate a
# partial or stale policy. Any failed job makes the script exit 1.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/node22.sh"
source "$here/lib/jobs.sh"
steps=250000
out=$1 evalBase=$2; shift 2
seeds=${*:-31 43 59 71 89}
declare -A arm=([A]=escape [B]=verified [C]=endgame [D]=verified-endgame)
vnode() { node ./node_modules/vite-node/dist/cli.mjs "$@"; }
run_arm() {
  local mode=$1 a=$2 s=$3 run=$4
  local flags=(algorithm=linear "routePlanner=${arm[$a]}" "seed=$s" "trainingSteps=$steps" evalEvery=0 snapshotEvery=0)
  if [[ "$mode" == check ]]; then
    vnode scripts/check-run.ts -- "$run" "${flags[@]}"
  else
    vnode scripts/overnight-bench.ts -- "${flags[@]}" "outDir=$run"
  fi
}
mkdir -p "$out/eval"
# Check every existing run before launching anything, so a bad run never
# leaves training jobs running after the script has exited.
declare -A reuse=()
for a in A B C D; do for s in $seeds; do
  run="$out/$a-$s"
  if [[ -e "$run/policy-latest.json" || -e "$run/summary.json" ]]; then
    run_arm check "$a" "$s" "$run" || {
      echo "[planner-arms] $run holds a run with other settings or an unfinished one; move it or use another OUT_DIR" >&2; exit 1; }
    reuse[$a-$s]=1
  fi
done; done
for a in A B C D; do for s in $seeds; do
  run="$out/$a-$s"
  if [[ -n "${reuse[$a-$s]:-}" ]]; then echo "[planner-arms] reusing completed run $run"; continue; fi
  bg_launch "training $a-$s" "$out/$a-$s.log" run_arm train "$a" "$s" "$run"
done; done
bg_wait planner-arms || exit 1
for a in A B C D; do for s in $seeds; do
  run_arm check "$a" "$s" "$out/$a-$s" || exit 1
done; done
for a in A B C D; do
  for s in $seeds; do
    bg_launch "evaluation $a-$s" "$out/eval/$a-$s.log" \
      scripts/planner-panel.sh "$out/eval/$a-$s" "$out/$a-$s/policy-latest.json" "${arm[$a]}" "$evalBase" 1000 4
  done
  bg_wait planner-arms || exit 1
done
