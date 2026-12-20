# Source this file to run background jobs and wait for all of them reliably.
#   bg_launch LABEL LOG CMD [ARGS...]   start CMD in the background, output to LOG
#   bg_wait STAGE                       wait for every launched job; return 1
#                                       (after naming each failure) if any failed
# The PID is recorded the moment a job starts. Rebuilding the list with
# `jobs -p` at wait time can miss a child that already exited, and then a
# failed job looks like success (ML_REVIEW_2026-12-17.md, engineering findings).
BG_PIDS=() BG_LABELS=() BG_LOGS=()
bg_launch() {
  local label=$1 log=$2; shift 2
  "$@" > "$log" 2>&1 &
  BG_PIDS+=("$!") BG_LABELS+=("$label") BG_LOGS+=("$log")
}
bg_wait() {
  local stage=$1 k rc failed=0
  for k in "${!BG_PIDS[@]}"; do
    rc=0; wait "${BG_PIDS[$k]}" || rc=$?
    if (( rc != 0 )); then
      failed=1
      echo "[$stage] ${BG_LABELS[$k]} failed (exit $rc); log: ${BG_LOGS[$k]}" >&2
      tail -n 5 "${BG_LOGS[$k]}" >&2 2>/dev/null || true
    fi
  done
  BG_PIDS=() BG_LABELS=() BG_LOGS=()
  return "$failed"
}
