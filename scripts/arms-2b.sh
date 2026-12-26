#!/usr/bin/env bash
# Phase 2B arms (ML_REVIEW_2026-12-17.md): matched linear training that differs
# only in escape inputs, training action filter and TD-error clip.
# G was added after the review, to give C's input E's filter and clip.
#   scripts/arms-2b.sh screen OUT_DIR [SEEDS...]   50k steps, 200 games (default seeds 31 43 89)
#   scripts/arms-2b.sh full   OUT_DIR [SEEDS...]   250k steps, 1,000 games (default 31 43 59 71 89)
# Every checkpoint plays the panel at EVAL_BASE (default 153000000) with each
# play filter in PLANNERS (default "none verified-endgame escape").
# At most JOBS processes run at once (default 6).
#
# `full` continues the screen's runs exactly (resume=), so their first 50k steps
# are the screened ones; the screen's policies stay in OUT_DIR/50k. All arms use
# one exploration schedule in steps, and arms with one seed play one board list.
# An existing run is reused only when scripts/check-run.ts accepts it.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/node22.sh"
stage=${1:-} out=${2:-}
case "$stage" in
  screen) steps=50000 games=200 seeds="31 43 89" ;;
  full) steps=250000 games=1000 seeds="31 43 59 71 89" ;;
  *) echo "usage: arms-2b.sh screen|full OUT_DIR [SEEDS...]" >&2; exit 2 ;;
esac
[[ -n "$out" ]] || { echo "[arms-2b] OUT_DIR is missing" >&2; exit 2; }
shift 2
seeds=${*:-$seeds}
export out steps games evalBase=${EVAL_BASE:-153000000}
planners=${PLANNERS:-none verified-endgame escape}

vnode() { node ./node_modules/vite-node/dist/cli.mjs "$@"; }
# arm → escape inputs, training filter, TD clip
arm() {
  case "$1" in
    A) echo "0 none 0" ;;
    B) echo "1 none 0" ;;
    C) echo "depth none 0" ;;
    D) echo "1 none 100" ;;
    E) echo "1 endgame 100" ;;
    F) echo "0 endgame 100" ;;
    G) echo "depth endgame 100" ;;
  esac
}
check() { # RUN_DIR STEPS ARM SEED
  local features filter clip recorded
  read -r features filter clip <<< "$(arm "$3")"
  case "$features" in 0) recorded=false ;; 1) recorded=true ;; *) recorded=$features ;; esac
  vnode scripts/check-run.ts -- "$1" "$2" "$4" linear "$filter" \
    escapeFeatures="$recorded" tdClip="$clip" epsSteps=250000 epsEnd=0.07 splitStreams=true
}
train() { # ARM SEED
  local run="$out/run/$1-$2" features filter clip
  read -r features filter clip <<< "$(arm "$1")"
  if [[ ! -e "$run" ]]; then
    vnode scripts/overnight-bench.ts -- algorithm=linear seed="$2" escapeFeatures="$features" trainActions="$filter" \
      playActions=none tdClip="$clip" eps=0.3 epsSteps=250000 epsEnd=0.07 epsMin=0.05 splitStreams=1 \
      trainingSteps="$steps" evalEvery=0 snapshotEvery=0 outDir="$run"
  elif ! check "$run" "$steps" "$1" "$2" 2>/dev/null; then
    # Not done yet: only a finished screen run may be continued.
    (( steps > 50000 )) || { check "$run" "$steps" "$1" "$2"; return 1; }
    check "$run" 50000 "$1" "$2" || return 1
    [[ -s "$out/50k/$1-$2/policy-latest.json" ]] || { echo "no copy of the 50k run $run" >&2; return 1; }
    vnode scripts/overnight-bench.ts -- resume="$run" trainingSteps="$steps"
  fi
  check "$run" "$steps" "$1" "$2" || return 1
  local kept="$out/$((steps / 1000))k/$1-$2"
  if [[ ! -e "$kept" ]]; then mkdir -p "$(dirname "$kept")"; cp -r "$run" "$kept.tmp"; mv "$kept.tmp" "$kept"; fi
}
evaluate() { # PLANNER ARM SEED
  local dir="$out/eval-$((steps / 1000))k/$1/$2-$3"
  [[ -s "$dir/merged.json" ]] && return 0
  scripts/planner-panel.sh "$dir" "$out/$((steps / 1000))k/$2-$3/policy-latest.json" "$1" "$evalBase" "$games" 1
}
job() { # KIND ARGS... : one logged job, named when it fails
  local name="$steps-$*"; name=${name// /-}
  local log="$out/logs/$name.log"
  # A child shell, because errexit is off inside a function tested by `if`.
  if ! bash -euo pipefail -c '"$@"' _ "$@" > "$log" 2>&1; then
    echo "[arms-2b] $* failed; log: $log" >&2; tail -n 5 "$log" >&2; return 1
  fi
}
export -f vnode arm check train evaluate job
run_all() { xargs -r -L 1 -P "${JOBS:-6}" bash -c 'job "$@"' _; }

mkdir -p "$out/logs" "$out/run"
for s in $seeds; do for a in A B C D E F G; do echo "train $a $s"; done; done | run_all
echo "[arms-2b] trained to $steps steps"
for p in $planners; do for s in $seeds; do for a in A B C D E F G; do echo "evaluate $p $a $s"; done; done; done | run_all
echo "[arms-2b] evaluated"
