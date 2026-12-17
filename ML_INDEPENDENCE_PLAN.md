# Plan: a learned policy that does not need the route guard

Status (2026-12-15): §1 is implemented behind the `escapeFeatures` flag, and
Gate 1 has passed (see "Gate 1 result" below). §2–6 are design only. The production
agent is still linear Q-learning over nine action features, plus the hand-written
escape-route guard and stall routing (`src/env/escapeRoutes.ts`,
`src/env/survivalPlanner.ts`). Greedy play adds a sampled-future survival
rescue (`playPlanner: 'verified-endgame'`, 4,985/5,000 on panel 171000000). Without the guard the bounded linear policy clears
0/1,000 held-out games. This plan describes how to move that competence into
learned weights, then measure how much of the guard can be removed.

## What the evidence says

1. **The guard is the policy.** Guard-trained linear weights clear 0/1,000 games
   without the guard and 995/1,000 with it. The danger weights have the wrong
   sign. Untrained random ties with the guard clear 0/200 (191 timeouts). The
   learner contributes pellet seeking; the guard contributes survival.
2. **Guard errors are false alarms, not misses.** Phase 1 forensics on 151000181
   and 151000342 found the fatal decisions several ticks before the point of no
   return. In each case the move that would have saved Pac-Man had been removed
   by the guard. The guard's BFS ignores ghost headings and targeting.
   Timeouts happen because the guard repeatedly removes the direction of the
   nearest pellet. In those games the same states recurred 107–120 times, and
   the pellet direction was removed about 320 times per game.
3. **CNN failures came from what the network was asked to learn, not from
   capacity.** Each CNN experiment failed in its own way:
   - Million-step DQN reached zero full-board clears.
   - A supervised teacher clone matched the teacher's move 91.8–93.3% of the
     time on held-out teacher states. It still lost every game it played itself
     (960/960 captured).
   - Learner-state corrections and recovery sequences improved endgame starts
     (10 pellets: 5%→15.67%). Full boards stayed at 0.
   - Recovery CNNs lost all 120 games unassisted. With the guard they timed
     out 116 times.

   Three causes are consistent with all of these results. The reward and labels
   only say which move is good, not why. Capture is a rare, delayed event the
   network must infer from six raw planes. And imitation targets come from teacher
   states, which differ from the states the learner reaches (covariate shift).

## Design

The core change is to give the learner the guard's information as targets to
predict, rather than as a hard filter that hides its mistakes.

### 1. Action-conditioned escape-depth features (cheap, linear-compatible)

For each legal action, add the values that `EscapeRoutes.depths` already computes:

- depth / horizon;
- whether the action is tied for best depth;
- the number of reachable tiles at depth ≥ horizon;
- time-to-first-threat along the action, from `threatFields` in `survivalPlanner.ts`;
- ghost-aware pellet distance from `pelletProgressActions`.

These are features, not filters, so the learner can trade them off against
pellets and can learn when the guard is too pessimistic. Bump the feature schema
version. Old policies keep loading through the existing version check: they
discard their weights, and `routePlanner` stays.

*Why this beats the CNN attempts:* the guard's ~6 µs computation becomes an
input, so the learner no longer has to find interception geometry from pixels.

*As implemented* (`EscapeRoutes.actionFeatures`, `escapeFeatures=1`, feature
schema 8): five values per move, each in [0, 1]. Two details differ from the
list above:

- Threat time and pellet distance use `EscapeRoutes`' own cached ghost fields,
  with the guard's ghost filter, rather than `survivalPlanner.ts`.
- Breadth counts the BFS frontier at exactly the horizon, capped at 8 tiles.

A policy file records the flag, and `load` refuses a mismatch. Old schema-6
policies are unaffected because the flag defaults to off.

### 2. Auxiliary collision-risk prediction

Train a head that predicts, for each action, whether Pac-Man is captured within
k ∈ {4, 8, 16} ticks. Generate labels offline: `env.fork()` replays exact
outcomes, and K sampled futures from `plannerFork` cover counterfactual actions.
Exact future RNG is used only to make labels, never at decision time. The
loss is a binary cross-entropy per action and horizon.

*Why this beats the CNN attempts:* every tick yields dense labels for every
legal action, including actions the teacher or learner never took. The TD signal
from a capture reached only one transition per lost game.

### 3. Pellet-routing supervision

A second auxiliary head predicts the ghost-aware BFS distance to the nearest
pellet after each action, plus a "makes progress" bit. This targets the timeout
failure, which is a routing problem, not a survival problem.

### 4. Multi-task network

The network has a shared trunk and three heads: Q / policy logits, collision risk
(3 horizons × 4 actions) and pellet distance. Its input is the existing
six-plane board plus the action-conditioned features from §1, broadcast per
action. The model stays small (≤ 50k parameters) so that browser inference runs
in < 1 ms on WASM. The CNN latency in `scripts/teacher-latency.ts` is the
reference.

### 5. Teacher distillation with DAgger

The teacher is the full production stack:
`policies/linear-endgame-seed31.json` with the escape guard, endgame routing
and verified play. It cleared 995–1,000 of 1,000 games on each of five panels. Training proceeds in rounds:

1. Round 0: behaviour-clone teacher actions on teacher rollouts, with the
   auxiliary losses switched on.
2. Rounds 1…N: roll out the student with β-mixing (teacher acts with
   probability β, decaying 1 → 0). Label every student-visited state with the
   teacher's action and the exact auxiliary targets. Aggregate the datasets and
   retrain.

Earlier evidence shows that one corrective label per state is not enough
(learner-state corrections failed). Store teacher follow-up sequences of
16 moves, which improved endgame clears from 5% to 15.67%.

### 6. Gradual planner removal (the measurable path)

Evaluate each checkpoint at four guard strengths:

| Level | Inference-time help |
|---|---|
| G3 | Full guard plus stall routing (current production) |
| G2 | Guard used only as a veto when the student's own risk head says p(capture ≤ 8) > 0.5 |
| G1 | Guard consulted only for tie-breaking |
| G0 | No guard (pure network) |

Promote to the next lower level only when **all** of these hold on 1,000 fresh
seeds × 5 training seeds:

- clears ≥ 99.5%;
- captures no higher than G3;
- p95 browser latency < 16.7 ms;
- a confirmation panel that was not used for selection.

Report intervention counts, meaning how often the guard overruled the student,
as the main independence metric.

## Gates and stopping rules

- **Gate 1 (cheap, CPU):** §1 features with linear Q at G0 must beat 0/1,000.
  Target ≥ 362/1,000, which matches the unguarded conventional control. If it
  fails, the features do not capture what the guard knows: stop and diagnose
  before spending GPU time.
- **Gate 2 (GPU):** the risk head reaches AUROC ≥ 0.95 at k = 8 on held-out
  states, and clears at G2 are ≥ 99%.
- **Gate 3:** G1 or G0 clears ≥ 95% without a capture increase, with paired
  analysis clustered by game seed (`scripts/planner-arms-report.ts`).

Stop any track that fails its gate twice with different hyperparameters, and
record it in `ENGINEERING_JOURNAL.md`.

### Gate 1 result (2026-12-15): passed

Linear Q was trained and played with no guard, five training seeds × 1,000
games. Clears out of 5,000:

| Play | Panel | No-feature control | `escapeFeatures=1` | Paired Δ [95% CI] |
|---|---|---:|---:|---|
| G0 | 153M | 1,750 | 4,503 | +.551 [.520, .581] |
| G0 | 174M (unopened) | 1,725 | 4,464 | +.548 [.517, .578] |
| escape guard | 153M | 4,952 | 4,706 | −.049 [−.058, −.041] |
| verified-endgame | 153M | 4,995 | 4,980 | −.003 [−.006, −.0004] |

- Every features seed cleared 827–951 of 1,000, against the 362 target.
- The bar "beats 0/1,000" turned out to be weak. That figure came from
  guard-trained weights played without the guard. A control trained without
  the guard and without the features already clears 35%.
- G0 is still far from the 99.5% promotion bar: about 10% of games end in
  capture.
- The features make *guarded* play worse, mostly through endgame stalls
  (timeouts). They stay off by default.
- On the unopened panel 175M, the guard-free control played with
  `verified-endgame` cleared 4,978 of 5,000; arm E cleared 4,969. Paired Δ
  +.0018 [−.0020, +.0056]. That is non-inferior at a −0.005 margin. The
  gain comes from arm E's weak seed 89 and is not significant. Training
  with the guard is not needed for production-level guarded play.

Details are in `ENGINEERING_JOURNAL.md` ("Gate 1") and `test_history.md`.

## RTX 3090 commands (run by the user; not launched here)

Use Node 22, as the earlier native CUDA runs did. The `escapeFeatures` flag exists,
and Gate 1 has been run with the commands below. The scripts in steps 2–4 do not exist yet;
they are this plan's implementation tasks.

```sh
nvm use 22
# Gate 1 (CPU, done): escape-depth features vs a no-feature control, linear, no guard at inference.
O=bench-out/indep/gate1
for e in 0 1; do for s in 31 43 59 71 89; do node ./node_modules/vite-node/dist/cli.mjs scripts/overnight-bench.ts -- \
  algorithm=linear routeGuard=0 escapeFeatures=$e seed=$s trainingSteps=250000 evalEvery=0 snapshotEvery=0 \
  outDir=$O/f$e-$s & done; done; wait
for e in 0 1; do for s in 31 43 59 71 89; do
  scripts/planner-panel.sh $O/eval/f$e-$s $O/f$e-$s/policy-latest.json none 153000000 1000 2; done; done
node ./node_modules/vite-node/dist/cli.mjs scripts/paired-arms-report.ts -- $O/report-153M.md 31,43,59,71,89 \
  "control=$O/eval/f0-{s}:$O/f0-{s}" "escapeFeatures=$O/eval/f1-{s}:$O/f1-{s}"

# Step 2: label teacher rollouts with exact-fork collision and pellet targets (CPU, parallel shards).
node ./node_modules/vite-node/dist/cli.mjs scripts/distill-dataset.ts -- bench-out/indep/data 160000000 2000 --shards 16

# Step 3: multi-task distillation with DAgger on the GPU (round 0 = BC, then 4 DAgger rounds).
CUDA_VISIBLE_DEVICES=0 node ./node_modules/vite-node/dist/cli.mjs scripts/distill-train.ts -- \
  bench-out/indep/run1 bench-out/indep/data --rounds 5 --beta 1,0.5,0.25,0.1,0 --seeds 241,251,257 \
  --aux collision:4,8,16 --aux pellet --batch 256 --updates 20000

# Step 4: evaluate every checkpoint at G3/G2/G1/G0 on 1,000 fresh seeds, then the untouched panel.
node ./node_modules/vite-node/dist/cli.mjs scripts/distill-eval.ts -- bench-out/indep/run1 165000000 1000 --levels G3,G2,G1,G0
```

Estimated GPU time is about 1–2 h per DAgger round with three seeds. The 3090
measured 607 env steps/s while training DQN. Distillation updates are cheaper
than DQN updates because no target network rollouts are needed.
