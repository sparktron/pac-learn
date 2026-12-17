#!/usr/bin/env bash
# Re-run the frozen Dec 6 protocol against the Dec 4/5 parent artifacts.
# Run from the repository root; wall-clock arms vary with machine load.
set -euo pipefail
out=${1:?usage: bash scripts/reproduce-policy-study.sh NEW_OUTPUT_DIR}
mkdir "$out"
runner=node_modules/.bin/vite-node
policies=(7 11 23 47 71)
npm test -- --maxWorkers=2 src/env/fork.test.ts
for p in "${policies[@]}"; do "$runner" scripts/teacher-panel.ts screen "$p" "$out"; done
python3 scripts/policy-results.py "$out" screen > "$out/screen-results.json"
teacher_ok=1
python3 - "$out/screen-results.json" <<'PY' || teacher_ok=0
import json, sys
r = json.load(open(sys.argv[1]))
if r['corrected']['ci'][0] <= 0 or any(t <= b for t, b in zip(r['corrected']['byPolicy'], r['baseline']['byPolicy'])):
    sys.exit('Teacher missed the screen gate. Continuing with the independent controls.')
PY
for p in "${policies[@]}"; do
  if [[ $teacher_ok == 0 ]]; then break; fi
  "$runner" scripts/dagger-bench.ts collect "$p" "$out"
  "$runner" scripts/dagger-bench.ts screen "$p" "$out"
  python3 scripts/search-cost.py "$out" "$p" linear
done
"$runner" scripts/cnn-bench.ts -- episodes=1 maxSteps=128 ghosts=0 batchSize=8 trainEvery=16 warmupTransitions=8 replayCapacity=512 evalEpisodes=0 endgameCurriculum=0 outDir="$out/smoke"
"$runner" scripts/dqn-fixture.ts "$out"
for p in 7 11; do
  python3 scripts/search-cost.py "$out" "$p" risk
  for alg in linear cnn; do bash scripts/policy-controls.sh "$out" "$p" "$alg"; done
done
shopt -s nullglob
sha256sum "$out"/labels-*.json "$out"/cnn-*/online.f32 "$out"/linear-*/policy-latest.json bench-out/2026-12-04-plateau/*102958/policy-latest.json bench-out/2026-12-05-action-spatial/model-*.json > "$out/frozen.sha256"
for p in "${policies[@]}"; do
  "$runner" scripts/teacher-panel.ts confirm "$p" "$out"
  if [[ $teacher_ok == 0 ]]; then continue; fi
  "$runner" scripts/dagger-bench.ts confirm "$p" "$out"
  for split in screen confirm; do
    for b in search student; do "$runner" scripts/control-eval.ts linear "$out/linear-$p-$b" "$split"; done
  done
done
for p in 7 11; do for alg in linear cnn; do for b in 512 2048 clock; do
  for split in screen confirm; do "$runner" scripts/control-eval.ts "$alg" "$out/$alg-$p-$b" "$split"; done
done; done; done
python3 scripts/policy-results.py "$out" confirm > "$out/confirm-results.json"
if [[ $teacher_ok == 0 ]]; then exit 0; fi
python3 scripts/experiment-tables.py "$out" > "$out/tables.md"
python3 scripts/teacher-browser.py "$out" --page
"$runner" scripts/node-latency.ts "$out"
