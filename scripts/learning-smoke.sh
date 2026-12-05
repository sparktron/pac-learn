#!/usr/bin/env bash
# Deterministic I1 regression smoke for the shipped training preset.
#
# Runs the shipped training preset twice, adding a mid-training evaluation in
# the second run. Compares deterministic training and final policy outputs, then
# asserts conservative quality floors.
# The fixed episode budget keeps this suitable for CI; output is temporary unless
# outDir=<path> is supplied for local inspection.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VITE_NODE="$REPO_DIR/node_modules/.bin/vite-node"

if [[ ! -x "$VITE_NODE" ]]; then
  echo "[abort] vite-node is unavailable; run npm ci first" >&2
  exit 1
fi

OUT_BASE=""
for value in "$@"; do
  case "$value" in
    outDir=*) OUT_BASE="${value#outDir=}" ;;
    *) echo "[abort] unrecognized argument '$value' (expected outDir=<path>)" >&2; exit 1 ;;
  esac
done

if [[ -n "$OUT_BASE" ]]; then
  if [[ -e "$OUT_BASE" ]]; then
    echo "[abort] outDir already exists: $OUT_BASE" >&2
    exit 1
  fi
  mkdir -p "$OUT_BASE"
else
  OUT_BASE="$(mktemp -d "${TMPDIR:-/tmp}/pac-learn-learning-smoke.XXXXXX")"
  trap 'rm -rf "$OUT_BASE"' EXIT
fi

cd "$REPO_DIR"
COMMON_ARGS=(
  episodes=2000
  evalEpisodes=50
  evalPanels=1000000,2000000,3000000,4000000
  snapshotEvery=0
  reportEvery=0
)

"$VITE_NODE" scripts/overnight-bench.ts -- "outDir=$OUT_BASE/run-a" evalEvery=2000 "${COMMON_ARGS[@]}" > "$OUT_BASE/run-a.log"
"$VITE_NODE" scripts/overnight-bench.ts -- "outDir=$OUT_BASE/run-b" evalEvery=1000 "${COMMON_ARGS[@]}" > "$OUT_BASE/run-b.log"

node scripts/assert-learning-smoke.mjs "$OUT_BASE"
