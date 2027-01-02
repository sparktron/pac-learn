# Engineering Journal

This is the narrative record of how AI Pac-Man Lab is being engineered and
improved. It is meant to teach the process: what we believed, what we changed,
what failed, what the evidence showed, and why the next decision followed.

Use `test_history.md` for detailed experiment tables and historical metrics.
Use `ROADMAP.md` for current priorities. Use this journal for the reasoning
that connects them.

## Journal rules

1. Append an entry after every meaningful code change, investigation, or
   training experiment.
2. Record the hypothesis before interpreting the result.
3. Include failures, regressions, and discarded runs. Do not preserve only the
   successful path.
4. Separate observations from interpretations.
5. Link the exact commit, output directory, report, or test that supports the
   conclusion.
6. State the resulting decision: adopt, reject, retry, or leave unresolved.
7. Do not silently rewrite old conclusions. Add a dated correction when later
   evidence supersedes them.

## Entry template

```markdown
### YYYY-MM-DD — Short title

**Context:** Why this work was undertaken.

**Hypothesis:** The falsifiable belief being tested.

**Change / experiment:** Exact code or configuration change.

**Validation:** Tests, seeds, duration, evaluation set, and relevant artifacts.

**Result:** Measurements and observed behavior.

**Failures / surprises:** What broke, underperformed, or invalidated an earlier
assumption.

**Decision:** Adopt, reject, revise, or investigate further.

**Lesson:** The reusable engineering principle.
```

---

## Historical journal

### 2026-05-15 — Zero wins became an observability problem

**Context:** Early runs reported no useful learning signal.

**Hypothesis:** The agent might be making progress that the top-level win rate
did not expose.

**Change / experiment:** The benchmark gained raw win counts, termination
reasons, score variance, pellets remaining, and pellet-count percentiles.
Evaluation size later increased from 30 to 200 episodes.

**Result:** Runs that all displayed a rounded `0.000` win rate had materially
different near-win behavior. `p5`, minimum pellets remaining, and raw wins
showed movement before the rounded rate did.

**Failures / surprises:** The original metric made distinct policies look
equally unsuccessful. Small evaluation sets had score error larger than many
of the improvements being compared.

**Decision:** Keep raw wins and pellet percentiles as primary learning metrics.
Do not use rounded win rate alone to select a configuration.

**Lesson:** Improve the measurement system before changing the learning
algorithm. An invisible improvement is operationally indistinguishable from no
improvement.

### 2026-05-16 — Reward shaping and curriculum produced the first wins

**Context:** The original agent was rewarded for surviving and often could not
finish within the episode limit.

**Hypothesis:** Larger terminal value, no survival incentive, optimistic
initialization, and deliberate endgame exposure would make winning learnable.

**Change / experiment:** The work increased `winBonus` to 1000, removed
`survivalReward`, added late-pellet escalation, raised the episode limit,
introduced optimistic Q initialization, slowed epsilon decay, and added an
endgame curriculum.

**Result:** The two-ghost tabular track produced its first greedy wins and
eventually reached approximately 2.5% best evaluation win rate with
`p5 ≈ 55`.

**Failures / surprises:** A 400-step episode limit made completion effectively
impossible. Pessimistic initialization caused early commitment. Combining a
high endgame epsilon floor with curriculum hurt rather than helped.

**Decision:** Retain the win-seeking reward preset, optimistic initialization,
longer episodes, and curriculum. Treat exploration and curriculum as interacting
knobs rather than independently beneficial features.

**Lesson:** Reward design, horizon, initialization, and data distribution form
one learning system. Improving one component can fail if another still makes
the desired behavior unreachable or irrational.

### 2026-06-17 — Tuning alpha could not rescue the old linear agent

**Context:** Continuous pellet and ghost distances had been added to the linear
function approximator, but it remained far behind tabular.

**Hypothesis:** The learning rate might be the missing lever.

**Change / experiment:** Six five-minute runs swept
`alpha ∈ {0.001, 0.003, 0.01, 0.03, 0.1, 0.3}`.

**Result:** Viable values clustered around roughly 300 peak evaluation score,
about three times below tabular, with no wins. `alpha=0.001` learned too slowly
and `alpha=0.3` diverged.

**Failures / surprises:** A broad alpha sweep could not change the performance
class of the model.

**Decision:** Stop tuning alpha and inspect representational structure.

**Lesson:** Hyperparameter tuning cannot repair a model that cannot express the
required policy.

### 2026-06-27 — Deterministic greedy tie-breaking recovered hidden quality

**Context:** Optimistic Q initialization left many equal-valued actions, so a
nominally greedy evaluation still behaved randomly in undertrained states.

**Hypothesis:** Directing ties toward the nearest pellet would reveal policy
quality already present in the Q-table.

**Change / experiment:** The same policy and evaluation seeds were measured
with random, visit-count, and pellet-directed tie-breaking.

**Result:** Pellet-directed ties improved average greedy score from 799.7 to
1152.1, a 44% gain without retraining. Visit-count tie-breaking was roughly
neutral.

**Failures / surprises:** The evaluation policy, not only the learned values,
was suppressing measured performance.

**Decision:** Use pellet-directed greedy evaluation.

**Lesson:** Evaluation behavior is part of the experimental apparatus. Verify
that “greedy” really means deterministic exploitation.

### 2026-07-02 — Action-conditioned features fixed the linear model

**Context:** The old model used separate action weights over the same
state-only features: `Q(s,a)=w_a·f(s)`.

**Hypothesis:** The model could not express “take the action that approaches a
pellet” or “avoid the action that approaches a ghost” because features did not
describe the candidate action's consequence.

**Change / experiment:** D8 replaced the model with shared
action-conditioned features, `Q(s,a)=w·f(s,a)`, including post-action pellet
and ghost geometry.

**Result:** An eight-minute two-ghost run reached 15–27% wins per evaluation
checkpoint, versus roughly 0–1.5% for tabular under the comparison setup.

**Failures / surprises:** Performance oscillated from 0% to 27% rather than
converging smoothly.

**Decision:** Adopt action-conditioned features and investigate bootstrap
stability.

**Lesson:** Features should encode the effect of an action, not merely describe
the state beside an action label.

### 2026-07-02 — A target network reduced linear TD collapse

**Context:** Linear approximation, bootstrapping, and off-policy Q-learning
formed the classic deadly triad.

**Hypothesis:** Freezing bootstrap weights for a short interval would reduce
the moving-target feedback loop.

**Change / experiment:** D9 added a target weight vector synchronized every
2,000 updates.

**Result:** Mean checkpoint win rate improved from 15.8% to 23.0%, standard
deviation fell from 9.0 to 5.8 points, minimum improved from 0% to 3%, and the
last-30 mean improved from 14.6% to 25.4%.

**Failures / surprises:** Hard target synchronization improved stability but
did not eliminate checkpoint-level oscillation.

**Decision:** Keep `targetSyncSteps=2000` as the linear default.

**Lesson:** Stabilization can be as important as representational capacity when
using bootstrapped function approximation.

### 2026-07-03 — Tabular epsilon-floor decay helped non-sparse metrics

**Context:** A permanent 20% exploration floor disrupted rare endgame
trajectories, but lowering it early had previously removed wins.

**Hypothesis:** Decaying the floor only after epsilon reached it would preserve
early exploration and improve late exploitation.

**Change / experiment:** D10 added optional `epsilonMinDecay` and
`epsilonMinFloor`.

**Result:** In short comparisons, mean evaluation score improved from 996 to
1308 and mean `p5` pellets remaining improved from 145 to 113. Wins remained
too sparse to interpret.

**Failures / surprises:** The implemented floor schedule advances only when
epsilon catches the lowered floor, so its effective cadence differs from the
simple “decay every episode” description.

**Decision:** Keep the feature gated and treat the scheduling semantics as
unresolved before making it a production default.

**Lesson:** When the target metric is sparse, use supporting metrics—but do not
promote a change beyond what those metrics actually prove.

### 2026-07-21 — Full review found correctness defects in the experiment stack

**Context:** Learning numbers are meaningful only if GUI, headless training,
policy loading, and environment transitions implement the same problem.

**Hypothesis:** A full-stack review would uncover experiment-invalidating drift
that unit-level work had missed.

**Change / experiment:** The application, environment, agents, UI, scripts,
tests, and documentation were reviewed. See
[`CODE_REVIEW_2026-07-21.md`](CODE_REVIEW_2026-07-21.md).

**Result:** Three high-priority defects were confirmed and fixed:

- GUI and headless linear defaults had drifted.
- Cross-ghost-count policy loading could discard a policy while appearing to
  load it.
- Speeds above one skipped intermediate pellets and collisions.

**Failures / surprises:** The first microstep collision fix broke the existing
one-tile cross-over timing test by terminating before the ghost completed its
move. The full test suite caught it; the implementation was revised to resolve
intermediate contacts immediately while preserving final-tile cross-over
semantics.

**Decision:** Centralize defaults, return explicit policy-load results, and
resolve high-speed interactions at atomic tile boundaries.

**Lesson:** Regression tests encode behavioral contracts that are easy to lose
inside a locally “more correct” rewrite. Run the complete suite, not only the
new regression tests.

### 2026-07-26 — Corrected single-seed benchmark improved over D9

**Context:** The correctness fixes needed a learning-quality check.

**Hypothesis:** The stabilized action-conditioned linear agent would retain or
improve its D9 performance after the environment fixes.

**Change / experiment:** Linear and tabular agents ran side-by-side for eight
minutes with seed 7 and 200-game evaluation passes.

**Validation:** Artifacts:
`bench-out/20260726-031523-linear-vs-tabular/`.

**Result:** Linear averaged 27.7% evaluation wins, 29.9% over the final 30
checkpoints, and 30.5% in the final pass. Tabular recorded no evaluation wins.
This improved over D9's 23.0% mean and 25.4% last-30 mean.

**Failures / surprises:** An earlier run started before the cross-over
regression fix was loaded and was explicitly discarded rather than mixed into
the conclusion.

**Decision:** Run a multi-seed confirmation before treating the gain as
general.

**Lesson:** Discard contaminated runs openly. A plausible number from the wrong
code version is not evidence.

### 2026-07-26 — Five seeds confirmed the linear gain

**Context:** The seed-7 result could have been favorable training randomness.

**Hypothesis:** If the improvement was structural, independent training seeds
would converge to similar evaluation performance.

**Change / experiment:** Seeds 7, 1007, 2007, 3007, and 4007 each trained for
eight minutes with the production linear configuration.

**Validation:** Artifacts:
`bench-out/20260726-044028-linear-multiseed/`.

**Result:** The aggregate mean evaluation win rate was 27.55%; seed means ranged
from 27.42% to 27.84%, with 0.16 percentage points of seed-to-seed standard
deviation. Pooled training win rate was 10.38%. Mean last-30 and final
evaluation rates were 27.47% and 29.30%.

**Failures / surprises:** Individual checkpoints still dipped as low as 1.5%.
All learned policies were evaluated on the same fixed environment seeds, so the
narrow cross-training-seed interval does not measure environment-distribution
uncertainty.

**Decision:** Treat the D8/D9 gain as repeatable across training seeds. Before
the next tuning claim, diversify held-out evaluation seed panels and investigate
the remaining checkpoint collapses.

**Lesson:** Multi-seed training confirmation and multi-environment evaluation
answer different questions. A robust experiment needs both.

### 2026-07-26 — The engineering journal became a project invariant

**Context:** Metrics and code-review reports existed, but the reasoning that
connected failures to later decisions was spread across commit messages and
several documents.

**Hypothesis:** A structured, append-only narrative would make the process
teachable and prevent future work from repeating failed approaches.

**Change / experiment:** This journal was created and seeded from the review,
commit, and benchmark evidence. `AGENTS.md` now requires future work to record
context, hypothesis, validation, results, failures, decisions, and lessons.
The README and roadmap link back to the journal.

**Validation:** Markdown and whitespace checks passed; historical measurements
were reconciled against `test_history.md`, review reports, and benchmark
artifacts.

**Failures / surprises:** Reconstructing history after the fact is less precise
than recording intent before an experiment. Some older entries can explain the
documented hypothesis only from surviving evidence, not from a contemporaneous
journal note.

**Decision:** Treat journal maintenance as part of the definition of done for
meaningful engineering and training work.

**Lesson:** The process is itself an artifact. If the reasoning is not recorded
when decisions are made, later readers inherit results without the knowledge
needed to reproduce good judgment.

### 2026-07-27 — Linear evaluation honored the shared tie-break contract

**Context:** The shared evaluation default selected pellet-directed tie-breaking,
but the linear agent accepted the option only for interface parity and ignored
it. PR #58 was also based before the latest linear feature, correctness, and
experiment-history work, so updating it produced code and documentation
conflicts.

**Hypothesis:** Applying the shared tie-break only when linear Q-values are
exactly equal would make evaluation deterministic without changing exploratory
training or the learned value function.

**Change / experiment:** `LinearQLearningAgent.act()` now selects a legal
`nearestPelletDir` for pellet-mode ties and otherwise uses the lowest tied action
for deterministic modes. Random remains the direct-call default. The PR branch
was merged with current `master`; the evolved action-conditioned feature code,
both test sets, and the newer experiment history were retained.

**Validation:** `src/rl/linearQlearning.test.ts`,
`src/rl/trainingController.test.ts`, the full test suite, typecheck, lint, and
build were run on the resolved merge.

**Result:** Zero-weight initialization and other exact ties no longer consult
RNG during deterministic linear evaluation. Training behavior remains unchanged
unless a caller explicitly requests a deterministic tie-break.

**Failures / surprises:** The earlier assumption that continuous linear
Q-values effectively never tie was false at minimum during zero-weight
initialization. Resolving the old branch also required preferring current
history over duplicated, stale run counts.

**Decision:** Adopt the shared deterministic evaluation contract for both
tabular and linear agents.

**Lesson:** Interface parity is insufficient when a control changes experiment
semantics; every implementation must honor the option, including initialization
and fallback states.

### 2026-07-27 — Held-out evaluation panels, and the soak harness they unblock

**Context:** The roadmap's next item is a long soak of the D8/D9 linear agent,
whose stated success bar includes "at least 25% on the worst held-out panel."
No held-out panel existed. `runEvalPass()` hardcoded a single evaluation set —
`evalEpisodes` games seeded `1_000_000 + i` — so every result in
`test_history.md`, including the 27.55% five-seed mean, is a score on one fixed
set of 200 mazes. The soak could not have answered the question it was for.

**Hypothesis:** Evaluating each checkpoint on several disjoint seed panels
separates a policy that generalizes from one that has fit the default panel,
and can be added without perturbing the training stream at all, because
evaluation draws only from its own `evalRng` and never from the training `rng`.

**Change / experiment:** `overnight-bench.ts` gained `evalPanels=<a,b,…>`
(default `1000000`), aborting on non-numeric bases, an empty list, or bases
closer together than `evalEpisodes` — overlapping panels would report the same
mazes as independent evidence and make "worst panel" meaningless. Each pass
writes one `evals.csv` row per panel with a trailing `panel` column, chosen
over a new file so column positions 1–12 stay valid for existing readers
(`run-parallel.sh` reads column 7 positionally). Multi-panel passes also print
a mean/worst line. `scripts/run-soak.sh` runs seeds as independent processes
and aggregates `meanWinRate` / `worstPanelMean` / `checkpointP5`.

**Validation:** A/B against the committed bench at seed 7, 600 episodes: with
default panels, `evals.csv` columns 1–12, `episodes.csv` (every column but the
wall-clock `stepsPerSec`), and the serialized policy weights are identical —
only the `savedAt` timestamp differs. A second control at matched `evalEvery`
confirmed 4 panels versus 1 leaves the training stream identical and reproduces
the default panel's rows exactly, so panel count is a pure measurement change.
Guard rails were exercised directly; 270 tests, typecheck, lint, and a
two-seed end-to-end soak smoke all pass.

**Result:** The soak's success bar is now measurable. The smoke run's numbers
are not evidence about the agent — 0.4 minutes per seed, 30-game panels — but
they confirmed the aggregation reports the intended three statistics.

**Failures / surprises:** Two pre-existing artifacts surfaced while proving
non-perturbation. `runEvalPass()`'s closing `env.reset(episodeSeed)` fires
whenever the 5,000-step burst ends mid-episode, silently discarding that
in-flight training episode — no `endEpisode()`, no CSV row, no epsilon decay —
and it also wipes the endgame-curriculum fast-forward from the episode that
follows an eval. Both are roughly one episode per `evalEvery`, negligible at
the default 2000, and both predate this change. Filed separately rather than
folded in, to keep the measurement change free of training-behavior edits.

**Decision:** Land the panels and the harness before running the soak, so the
long run produces generalization evidence rather than another number on the
panel the agent has always been scored against.

**Lesson:** A metric that has never varied is not a validated metric. Five
seeds agreeing to 0.16 percentage points measured the stability of training,
not the generality of the policy, because the evaluation set was constant
across all five. Vary what you claim to be measuring over.

### 2026-07-28 — The soak answered a different question than it asked

**Context:** The 8-hour five-seed linear soak was stopped at ~6h50m (~85%),
after ~6.5M episodes per seed. The processes were SIGKILLed, so no
`summary.json` or `summary.tsv` was written, but `evals.csv` and
`episodes.csv` were complete and every number below is recomputed from them.

**Hypothesis under test:** that longer training would raise the mean and make
the occasional low checkpoint disappear (target ≥32% mean, ≥25% worst
held-out panel, ≥15% checkpoint p5).

**Result — the hypothesis is falsified, and not narrowly.** Win rate is flat
across the entire run. Seed 7 by decile: 20.86% (ep 2k–648k) → 21.48%
(mid) → 21.28% (ep 5.8M–6.5M). First-100 versus last-100 checkpoints across
all five seeds: −0.30, +0.38, +0.58, −0.07, −0.09 percentage points. The agent
is converged by its first checkpoint at episode 2,016 — roughly thirty seconds
— and 6h50m adds nothing measurable. Final: 21.0% mean, 19.4% worst panel,
16.0% checkpoint p5. One of three targets met, and the one met is the tail.

**The larger finding — a regression the soak surfaced by accident.** Matched
against the 2026-07-26 baseline on the same seeds, the same panel (1000000),
and the same episode range (<160k), the soak scored 6.4 points lower on every
seed: 21.82/20.56/20.50/21.62/21.16% versus 27.50/27.84/27.48/27.53/27.42%.
Training was untouched — 10.54% training win rate versus 10.38% — which
localized it to evaluation. The only code change between the two runs is
6da23a9, the 2026-07-27 commit that made the linear agent honor the shared
`pellet` evaluation tie-break.

**Change / experiment:** added `evalTieBreak=<random|visits|pellet>` to
`overnight-bench.ts` so this is config-only, then ran seed 7 for 8 minutes at
`evalEvery=500` with the tie-break as the sole variable.

| tie-break | ckpts | mean eval WR | min | max | avgLen | train WR |
|---|---:|---:|---:|---:|---:|---:|
| `pellet` (post-6da23a9) | 195 | 21.33% | 1.5% | 27.0% | 396.0 | 10.28% |
| `random` (pre-6da23a9) | 205 | **27.39%** | 3.5% | **37.0%** | 362.4 | 10.27% |

`random` reproduces the baseline (27.39 vs 27.50); `pellet` reproduces the
soak (21.33 vs 21.31). Training win rates match to four decimals.

**Mechanism.** 6da23a9 rested on the premise that continuous linear Q-values
effectively never tie. Measured on the converged soak policy, **1.7% of
multi-action decisions are exact ties** (1.5% two-way, 0.2% three-way). This is
structural, not incidental: of nine features, `features[0]` (bias) and
`features[3]` (pellet distance) are action-independent by construction and
therefore cancel in the argmax, and most of the remainder are binary
indicators — two actions sharing a (blocked, is-pellet-dir, ghost-bucket,
is-reverse) profile get *exactly* equal Q. Resolving those ties
deterministically locks recurring states into cycles. The signature is visible
in three independent places: average eval episode length rises 362 → 396 while
median pellets-left *improves* 42.6 → 39.9 (it gets closer and then fails to
finish); checkpoints below 5% rise from 0.33% to 1.25%; and the worst
checkpoint of all five seeds is the identical value 0.0138 — when the policy
degenerates, the deterministic tie-break decides everything, so the eval
trajectory stops depending on the training seed at all.

**Dated correction.** The 2026-07-27 entry above concluded that adopting the
shared deterministic tie-break for both agents was correct, and recorded
"training behavior remains unchanged" — which is true and is precisely why the
cost went unnoticed. That entry stands as written; this supersedes its
decision for the linear agent only. The T4 evidence behind `pellet` (+44%
greedy score, 799.7 → 1152.1) was measured on the *tabular* agent and does
transfer to it; it does not transfer to an agent with no visit counts and a
dense, mostly-binary action-conditioned feature space.

**Change:** each agent now declares its own `defaultEvalTieBreak` — `pellet`
for tabular, `random` for linear — and `TrainingController.evaluate()`, the
bench, and App.tsx watch mode all resolve through it rather than a single
shared constant. The option remains honored on both agents; only the default
moved. A regression test pins both defaults. `run-soak.sh` now reconstructs
its aggregate from `episodes.csv` when `summary.json` is missing and reports
on SIGINT/SIGTERM, so an interrupted run is no longer unreportable.

**Failures / surprises:** the soak was designed to measure the tail and
instead caught a six-point regression that four prior documented runs had
already been silently scored against. The held-out panels turned out *not* to
be where the surprise lived — panel spread is only 19.4–21.8%, so the
historical single panel was never badly unrepresentative. The infrastructure
built for one question paid off by answering a different one.

**Decision:** revert the linear evaluation default to `random`; stop soaking
the linear agent, since it converges in ~2,000 episodes and more compute is
provably not the lever; move to capacity work.

**Lesson:** a refactor justified as "interface parity" or "correctness" still
changes results if it touches the policy, and it must be benchmarked like any
tuning change. The tell we had and ignored: the commit changed what the greedy
argmax returns. Anything that changes action selection is an experiment, not a
cleanup — and evidence for one agent is not evidence for another that happens
to share the interface.

### 2026-07-28 — D11 feature capacity: two variants, both regressions, one bug fix kept

**Context:** With duration ruled out as a lever and the tie-break regression
fixed, the roadmap's next item was feature capacity. The 2026-07-28 census had
measured 1.7% of multi-action decisions as exact Q-value ties, and inspection
showed why: of nine features, `features[0]` (bias) and `features[3]` (pellet
distance) were action-independent and cancelled in the argmax, and
`features[1]` ("moves into a wall") was constant 0 on every input `act()` ever
sees, because `act()` only scores `getLegalActionIndices()` — which is exactly
the unblocked moves.

**Hypothesis:** features that describe each candidate move distinctly — a
per-action pellet distance, a pellet on the destination tile, dead-end and
escape-breadth indicators — would cut the tie rate and raise the win rate.

**Change / experiment:** two variants, each measured at seed 7, 8 min,
`evalEvery=500`, random tie-break, against the restored v4 baseline of 27.39%.

| features | α | mean eval WR | max | <5% ckpts | train WR |
|---|---|---:|---:|---:|---:|
| v4 baseline | 0.02 | **27.39%** | 37.0% | 1 | 10.27% |
| v5 attempt 1 (*replaced* f1 and f3) | 0.02 | 22.63% | 45.0% | 18 | 11.07% |
| v5 attempt 1 | 0.01 | 23.59% | 36.0% | 5 | 10.90% |
| v5 attempt 2 (*superset*, 12 features) | 0.02 | **0.99%** | 32.0% | 163 | **12.06%** |
| v5 attempt 2 | 0.01 | 0.60% | 27.0% | 162 | 11.66% |

Attempt 1 was confirmed across five seeds: 22.63/21.88/22.51/22.69/21.60%,
mean 22.2%. Not seed noise.

**Result:** both regressions, the second catastrophically. Attempt 2 opens at
64/200 — the best first checkpoint of any run in this experiment — then
converges by ~26k episodes to a stable attractor it never leaves: **0 wins,
`p5 = 2` pellets left, every checkpoint to the end.** It clears the whole maze
except the last two pellets and cannot finish.

**Mechanism.** `PELLET_SEARCH_RADIUS` is 12. When two pellets remain they are
almost always farther than that, so every pellet-distance feature returns its
"none in range" sentinel of 1.0 and carries no gradient — the agent is blind in
exactly the states that decide the win. v4 had one such feature; attempt 2 had
two, and doubling the saturating weight mass was enough to make "wander safely
forever" outrank "go find the last pellet". The 12.06% *training* win rate
against ~1% greedy eval is the same fact from the other side: at ε=0.05 the
random 5% eventually stumbles onto the last pellets, and the learned policy
never does.

**Failures / surprises — two reasoning errors, the second worse:**

1. Attempt 1's regression was attributed to α. Lowering α did cut collapsed
   checkpoints 18 → 5, so instability was real, but it left ~4 points
   unexplained. That was a partial cause reported as a diagnosis.
2. Attempt 2 was justified with the claim that a strict superset "cannot be
   worse in representational terms". True about capacity, and irrelevant:
   adding a *correlated feature that saturates in the states that decide the
   outcome* changes what is learned. An assumption was stated as a guarantee,
   and it was wrong by 26 percentage points.

The features did do what they were built to do — tie rate fell 1.7% → 1.12%,
training win rate rose, and attempt 1 reached a 45% peak checkpoint where v4
never exceeded 37%. None of that survived contact with the endgame.

**Decision:** revert the feature set to v4 (9 features) and remove `actionInfo`
and the per-direction BFS along with their throughput cost. **Keep** the
tunnel-aware `wallMask` fix — an unrelated genuine bug found along the way, in
which `wallMask` probed raw `pac.x + dx` while the env's `canMove()` wraps
through `nextPosition()` first, so at a tunnel mouth both agents were told
"wall" about the one legal move that crosses the maze. `OBSERVATION_KEY_VERSION`
9→10 and `FEATURE_SCHEMA_VERSION` 4→5: the feature *set* is v4, but
`features[1]` now reads a corrected mask, so old weights must not load.
Verified at seed 7: **27.79%** mean eval wins, back at baseline (27.39%); the
+0.4 is within single-seed noise and the runs had different CPU contention, so
the fix is neutral-to-slightly-positive, not an improvement.

**Lesson:** "this change strictly adds information" is a statement about
representational capacity, not about what gradient descent will do with it. The
question that mattered was not *can* the model express a better policy — it
demonstrably could, at a 45% peak — but *what does this feature do in the states
that decide the outcome*. Saturating features are worst precisely where the
task is hardest, and adding a second one doubled a blind spot instead of
widening the view. Check a proposed feature's behavior at the endgame, not at
the opening.

**Follow-on (measured, not theorized):** the agent provably stalls at two
pellets when they sit beyond the search radius. The pellet *horizon*, not the
feature count, is the next target — this is the concrete form of the roadmap's
Root cause A. Any future action-conditioned pellet feature should wait until the
horizon is fixed.

---

## Current open thread

The promoted baseline is the D8/D9 linear agent with T7 far-pellet direction
and T2 reward/discount defaults: **37.17%** pooled mean evaluation wins over
five training seeds and four held-out panels, with a 32.5% minimum worst-panel
mean.

Two things are now settled and should not be re-litigated:

- **Training duration is not a lever.** The agent converges in ~2,000 episodes;
  6.5M more changed nothing. Cap linear runs at minutes. Any future claim that
  a change needs a long run to show its effect needs to explain why this
  result does not apply.
- **The single fixed evaluation panel was not the problem.** Panel spread is
  19.4–21.8%. Keep evaluating on the four panels — it is nearly free and it is
  how the worst-panel target is stated — but do not expect held-out panels to
  be where the remaining gap lives.

A third thing is now settled: **D11's feature set is not a lever.** Both
variants regressed, and the 2026-07-29 fallback rescue still collapsed with
zero sentinel observations. Do not restore it unchanged.

The pellet horizon was a real binding constraint and is resolved. The current
sequence is now almost entirely measured:

1. ~~Add multiple held-out evaluation seed panels.~~ Done 2026-07-27
   (`evalPanels`, `scripts/run-soak.sh`); soak run and analyzed 2026-07-28.
2. ~~Enrich the action-conditioned features.~~ Attempted 2026-07-28; both
   variants regressed and were reverted. The tunnel-aware wall-encoding half
   was a real bug and was kept.
3. ~~**Extend the pellet horizon (roadmap T7).**~~ Done 2026-07-29: the
   far-direction fallback improved pooled five-seed/four-panel greedy wins
   25.54% → 35.17%. The D11 rescue still failed, so its collapse was not caused
   by the horizon alone.
4. ~~**Pin the regression floor and sweep reward/discount controls (I1/T2).**~~
   Done 2026-07-29: deterministic smoke is in CI; T2 raised the confirmed
   baseline to 37.17% mean and 32.5% minimum worst-panel mean.
5. ~~**Screen n-step returns, potential shaping, and coarse regions
   (T1/T3/T5).**~~ Done 2026-07-29; none earned promotion.
6. ~~**Measure the full-grid CNN portable path (T6).**~~ Done 2026-08-11:
   batch-64 browser smoke found per-step inference dominates. WebGL projected
   an optimistic 4.7-hour 2k floor; flagged WebGPU projected 25.6 hours. The
   2k/10k/50k/five-seed gates remain stopped.

The open decision is no longer another linear tuning sweep. T6 can continue
only by explicitly choosing a native TensorFlow.js or external GPU training
workflow with a versioned browser inference contract. Until then, the promoted
linear agent remains production and its 37.17%/32.5% gates remain authoritative.

### 2026-07-29 — T7 experiment decision: isolate far-pellet direction first

**Context and hypothesis:** D11 localized a plausible endgame blind spot:
`nearestPelletDir` becomes 4 and `nearestPelletDist` becomes 13 whenever the
nearest pellet is beyond the radius-12 BFS horizon. The strongest evidence is
the reverted superset's stable `0 wins, p5 = 2` attractor, but that result does
not by itself prove that a wider horizon improves the restored v4 baseline.
The falsifiable hypothesis is narrower: restoring the direction to the nearest
far pellet will improve greedy endgame routing without requiring new features.

**Decision:** preserve radius 12 as the fast path. On a miss, continue the same
BFS until the nearest reachable pellet is found. Return its direction and true
depth, but keep the existing linear distance normalization capped at 13. This
isolates the action-conditioned direction signal; changing the radius constant
would also rescale the state-only distance feature and make the result
ambiguous. Do not restore D11's per-direction BFS.

**Validation plan:** first land and run CI against the restored baseline/session
survivors. Add an eval census of sentinel-direction observations by
`pelletsRemainingBucket`, regression tests for far/near/tunnel/unreachable
pellets, and a focused observation-throughput benchmark. Then run a sequential,
fixed-episode seed-7 v4 A/B on the historical panel. Advance only if reachable
sentinels disappear, throughput remains at least 90% of baseline, mean greedy
win rate rises by at least 2 points, and pellet-left median/tail do not worsen.
A passing candidate gets the established five-seed/four-panel short
confirmation; it does not get an overnight soak because the agent converges by
about episode 2,000.

**Failure interpretation:** if v4 is neutral but the baseline census confirms
frequent endgame sentinel states, rerun the reverted D11 superset only as a
mechanism probe. The fallback must rescue the `p5 = 2` collapse. Failure to do
so falsifies the current single-cause explanation; demote T7 and investigate
the correlated-feature/TD dynamics instead of widening the search further.
Training win rate alone is explicitly not an acceptance metric.

**Result / artifacts:** planning decision only; no implementation or training
run yet. The executable gates are recorded in `ROADMAP.md`. No measured result
is claimed.

**Reusable lesson:** when a representation change and a normalization change
can be separated, test them separately. A failure mode is evidence for a
mechanism only if the proposed fix removes that failure under a controlled
comparison.

### 2026-07-29 — T7 result: far direction wins; D11 has a second failure mechanism

**Context and falsifiable hypotheses:** The predeclared T7 screen asked whether
continuing the existing BFS beyond radius 12 would improve restored v4 without
rescaling its distance feature. A second probe asked whether that change alone
would rescue D11's stable `0 wins, p5 = 2` attractor.

**Exact change / experiment:** `PELLET_SEARCH_RADIUS=12` remains the linear
normalization cap. The BFS now continues the same queue to the nearest
reachable pellet after a radius-12 miss, returning the far direction and true
depth; `min(dist, 13) / 13` is unchanged. Evaluation gained overall and
per-pellet-bucket sentinel rates. The screen used four seed-7 cells at 60k
episodes and one 200-game panel every 500 episodes: v4 bounded/fallback and a
reconstruction of D11 bounded/fallback. The original D11 source was never
committed or staged, so the probe recreated the recorded effective 12-feature
superset rather than claiming byte identity.

The passing v4 screen then advanced to a matched confirmation: bounded and
fallback, each with seeds `{7,1007,2007,3007,4007}`, 20k episodes, four disjoint
200-game panels every 2,000 episodes, `endgameCurriculum=0.90`,
`stepPenalty=-0.02`, `alpha=0.02`, random eval ties, and target sync 2,000.

**Measured result — v4:** the seed-7 screen improved mean greedy wins
27.75% → 39.46%, median pellets left 43.4 → 34.2, and sentinel rates
15.72% overall / 58.13% in bucket 0 → zero, with no observed throughput loss.
The matched five-seed confirmation repeated the result:

| metric | bounded | fallback |
|---|---:|---:|
| pooled mean eval wins | 25.54% | **35.17%** |
| seed mean range | 24.22–27.99% | **33.72–36.79%** |
| minimum worst-panel mean | 22.61% | **32.06%** |
| mean checkpoint p5 | 17.95% | **30.75%** |
| training win rate | 9.65% | **68.69%** |
| overall / bucket-0 sentinel | 15.30% / 57.12% | **0% / 0%** |

All five fallback seeds beat all five bounded seeds. All predeclared gates
passed, including the ≥2-point mean gain, tail improvement, sentinel removal,
and no material seed regression.

**Measured result — D11 rescue:** failed. Bounded/fallback all-checkpoint mean
greedy wins were 1.02%/2.16%. After episode 26k they were 0.015%/0%; the
fallback had zero sentinel observations but 64/65 checkpoints still had
`p5=2`. Training wins rose from 14.54% bounded to 42.35% fallback while greedy
eval stayed collapsed. The probe reproduced the attractor but did not rescue
it.

**Failures, surprises, correction:** the plan treated rescue as conditional on
v4 being neutral, but the user explicitly requested the mechanism test and it
was worth running despite v4's large win. More importantly, the 2026-07-28
entry's claim that the agent collapsed because it "cannot see" the last pellets
was too singular. The baseline really was blind often enough for the fallback
to add 9.63 points, but zeroing that blind state did not rescue the reconstructed
D11 features. Correlated feature weights and linear TD dynamics are a second
cause. Finding #14 remains as the original reasoning; Finding #15 records this
dated correction.

**Decision:** promote the far-direction fallback. Bump
`OBSERVATION_KEY_VERSION` 10→11 and `FEATURE_SCHEMA_VERSION` 5→6. Remove all
D11 reconstruction code after the experiment; do not restore that feature set
unchanged. Keep the sentinel census in the eval CSV as a regression metric.

**Validation and artifacts:** raw cells:
`bench-out/20260729-t7-ab/`; matched confirmations:
`bench-out/20260729-011217-t7-bounded-confirm/` and
`bench-out/20260729-010944-t7-fallback-confirm/`. The far/near/tunnel/no-pellet
observation behavior has regression coverage. Full repository validation is
recorded after the final source cleanup.

**Reusable lesson:** removing a measured blind spot can be a large production
win without explaining every failure first attributed to that blind spot.
Separate “this defect matters” from “this defect is the sole cause.”

### 2026-07-29 — I1 deterministic learning smoke pins the T7 baseline

**Context and falsifiable hypothesis:** T7 established a strong five-seed
baseline, but no CI check would detect a later change that perturbed seeded
training, the observation key, rewards, or evaluation. The hypothesis was that
a fixed single-worker linear run would converge quickly enough to serve as a
repeatable, bounded regression fixture.

**Change / configuration:** added `scripts/learning-smoke.sh` and its assertion
helper. Each invocation runs the promoted configuration twice — linear, two
ghosts, seed 7, 2,000 episodes, `endgameCurriculum=0.90`,
`stepPenalty=-0.02`, `alpha=0.02`, target sync 2,000 — and evaluates four
disjoint 50-game panels. It compares `evals.csv` byte-for-byte and summaries
after removing elapsed wall time, then checks floors of 60/200 wins, 30% mean
win rate, 18% worst panel, and `pl_p5=0` per panel. CI calls it through
`npm run test:learning-smoke`.

**Validation / measured result:** the calibration produced 67/200 wins, 33.5%
mean evaluation wins, a 20.0% worst panel, and `pl_p5=0` on all panels. The
second run matched evaluation and summary outputs exactly. The full unit suite,
typecheck, lint, and build remained green after integration.

**Decision:** I1 is complete. These are intentionally conservative regression
floors, not a claim that 33.5% is a new long-run target; subsequent tuning must
still use the five-seed/four-panel confirmation protocol.

**Reusable lesson:** a short deterministic run can protect a long-run result if
its configuration, measurements, and acceptance thresholds are all explicit.

### 2026-07-29 — T2 reward/discount sweep improves the promoted linear baseline

**Context and falsifiable hypothesis:** Despite T7 restoring the direction to
far pellets, the terminal reward was still discounted by `gamma=0.99`, late
pellets still risked a -100 death, and their shaped reward topped out at 6×.
The hypothesis was that a longer linear discount horizon and a less negative
endgame trade-off would improve greedy clears without changing the observation
or model.

**Exact change / experiment:** added first-class `winBonus`, `deathPenalty`,
and `pelletEscalationMax` bench arguments, with the cap now an environment and
reward-preset parameter. `scripts/t2-reward-sweep.sh` screened all 36 cells:
`gamma={0.99,0.997,0.999}`, `winBonus={1000,2500,5000}`,
`deathPenalty={-100,-50}`, and cap `{6,10}`. Each used seed 7, 2,000 episodes,
the restored linear/T7 settings, and four 50-game panels. The screen winner
was `gamma=0.997`, `winBonus=1000`, `deathPenalty=-50`, cap 10 (36.0% mean
greedy wins versus 33.5% bounded baseline).

**Validation / measured result:** a matched confirmation ran the five
established seeds, 2,000 episodes each, and four 200-game panels. Baseline
mean was 33.25% (30.75–37.0% by seed; 29.5% minimum worst panel). The candidate
mean was **37.17%** (37.0–37.87%; **32.5%** minimum worst panel). Every
candidate seed beat its corresponding baseline. Training win rate declined
slightly (26.80% → 26.17%), so it was not used as the promotion metric; greedy
evaluation and panel robustness improved.

**Failure / surprise:** the first screen completed all training cells but its
report writer exited because an `awk` process-substitution output had no final
newline under `set -e`. The raw artifacts were intact; a one-cell aggregation
smoke exposed the issue, and the final screen was rerun after adding the
newline. This is a harness failure, not an experiment result.

**Decision:** promote linear `gamma=0.997`, shared `deathPenalty=-50`, and
`pelletEscalationMax=10`; retain `winBonus=1000`. Update GUI, bench, and
environment defaults together. T1, gated n-step returns, is next; it must add
its own first-class CLI knob as part of I2.

The I1 smoke was rerun against the promoted defaults and stayed reproducible,
now recording 72/200 wins (36.0% mean) with the same 20.0% worst panel and
`pl_p5=0` guard.

**Reusable lesson:** a larger training-win count can coexist with a worse
greedy policy, and vice versa. Promote only against the metric the user sees:
held-out greedy evaluation, with the weakest panel visible.

### 2026-07-29 — T1 n-step returns regress at the promoted baseline

**Context and falsifiable hypothesis:** Terminal wins remain sparse even after
T2, so a short n-step backup might propagate endgame reward faster than the
one-step update without changing observations or rewards. The hypothesis was
that at least one of n=3, 5, or 10 would exceed the n=1 baseline at equal
training compute and four held-out panels.

**Exact change / experiment:** added a shared terminal-flushing n-step buffer
to tabular and linear Q-learning, exposed `nStep` in the bench, and added
`scripts/t1-nstep-sweep.sh`. The screen fixed the promoted linear/T2 settings,
seed 7, 2,000 episodes, and four 50-game panels while varying only
`nStep={1,3,5,10}`. Unit tests cover discounted terminal returns, suffix
flushing, delayed updates, and the default one-step path.

**Validation / measured result:** n=1 produced 36.0% mean greedy wins and a
20.0% worst panel. n=3 reached 31.5% and 22.0%; n=10 reached 29.5% and 20.0%;
n=5 collapsed to 0.0% with mean `pl_p5=223.3`. None improved mean wins or the
pellet tail, so none met the confirmation gate. Artifacts:
`bench-out/20260729-201510-t1-nstep-screen`.

**Decision:** retain `nStep=1` as the default and do not run a five-seed
confirmation. T1 is complete as a negative result; proceed to T3
potential-based shaping. The existing linear `lambda` remains L2
regularization, not an eligibility-trace setting.

**Reusable lesson:** n-step backups are not automatically helpful in an
off-policy linear TD system. Screen the credit-assignment horizon independently
before coupling it with reward or representation changes.

### 2026-07-29 — T3 potential-based pellet-progress shaping is neutral or worse

**Context and falsifiable hypothesis:** T1 left the one-step learner unchanged,
but endgame credit could still benefit from a dense reward that preserves the
underlying objective. The hypothesis was that a terminal-zeroed potential over
pellet progress would improve held-out greedy clears without altering the
optimal policy.

**Exact change / experiment:** added optional
`γΦ(s') − Φ(s)` to the environment, where
`Φ(s)=-scale·pelletsLeft/totalPellets`; terminal Φ is zero. The default scale
is zero, `shapingGamma` is explicit, and a unit test verifies discounted
telescoping across distinct completed toy routes. The T3 screen fixed the
promoted linear/T2 baseline, seed 7, 2,000 episodes, and four 50-game panels,
then varied only scale `{0,25,100,250}` at γ=0.997.

**Validation / measured result:** scale 0 yielded 36.0% mean greedy wins and a
20.0% worst panel. Scale 25 tied it exactly; scale 100 lowered mean to 33.0%
(though its weakest panel was 30.0%); scale 250 lowered mean to 32.5%. Training
wins rose modestly with scale (27.0% → 28.45%) but did not predict greedy
quality. Artifacts: `bench-out/20260729-202137-t3-potential-shaping-screen`.

**Decision:** retain `potentialShapingScale=0`; no candidate earns five-seed
confirmation. T3 is complete as a negative result. Move to T5 coarse Pac-Man
position, which targets the remaining observation aliasing directly.

**Reusable lesson:** policy invariance does not guarantee an optimization gain.
The shaping term can be mathematically safe while still changing the learning
dynamics unfavorably in finite-budget linear TD.

### 2026-07-29 — T5 coarse Pac-Man regions improve tail distance but not policy quality

**Context and falsifiable hypothesis:** the tabular key still aliases local
states in different maze areas. The hypothesis was that a 3×3 Pac-Man region
would reduce that aliasing enough to improve greedy evaluation at a practical
state-table cost.

**Exact change / experiment:** added `pacRegionGrid` to the environment and
bench. Grid 1 emits the baseline region 0; grid 3 packs a row-major 3×3 region
into the v12 tabular key. The screen ran two-ghost tabular training from scratch
for 20,000 episodes, seed 7, four 50-game panels, and otherwise identical
curriculum settings.

**Validation / measured result:** grid 3 cut mean held-out `pl_p5` from 128.375
to 88.825 and produced one training win, versus none for grid 1. It produced
zero greedy wins in every panel, exactly like grid 1, while populated Q states
grew 32,008 → 54,981 (+72%). Artifact:
`bench-out/20260729-225926-t5-pac-region-screen`.

**Decision:** retain `pacRegionGrid=1`; no candidate met the greedy-policy
promotion gate, so no five-seed confirmation is warranted. T5 is a negative
result with a useful diagnostic signal. The remaining roadmap option is T6:
full-grid DQN/CNN research, which needs an explicit architecture choice before
implementation.

**Reusable lesson:** reducing a diagnostic tail is not enough if the learned
greedy policy never converts it into wins. Include representation capacity and
the cost of state-space growth in the promotion decision.

### 2026-07-29 — Next strategy: isolate full-grid CNN Double DQN research

**Context:** T1 n-step returns, T3 potential shaping, and T5 coarse tabular
position were implemented and screened after the T2/T7 linear promotion. None
improved greedy policy quality enough to replace the 37.17% five-seed linear
baseline.

**Decision:** begin T6 as a separate full-grid CNN Double-DQN track, retaining
the linear agent and deterministic smoke as the production control. The first
implementation is a six-plane fixed-board encoder and a small two-convolution
network with replay, legal-action masking, Huber loss, and a target network;
the shared browser/headless agent is required before learning experiments.

**Predeclared gate:** seed-7 curves at 2k/10k/50k episodes on four held-out
panels must exceed 37.17% mean greedy wins while preserving a 32.5% worst-panel
floor before five-seed confirmation. This is a capacity experiment, so longer
compute must be reported alongside throughput and memory rather than assumed
to be comparable to the 2k-episode linear convergence budget.

### 2026-07-30 — T6 runtime decision: shared pure-JavaScript TensorFlow.js

**Context and hypothesis:** T6 needs one trainable CNN implementation for both
the Vite browser application and the Node headless benchmark. The hypothesis is
that the pure-JS TensorFlow.js package provides that shared surface without a
native binary installation path.

**Decision / validation:** added `@tensorflow/tfjs` v4.22.0 and a small runtime
wrapper that waits for backend initialization. Its unit test confirms a backend
is selected and a tensor operation executes under the existing Node test
runner. The browser build is the companion compatibility check.

**Trade-off:** `tfjs-node` can accelerate offline Node work but cannot be the
shared Vite runtime and adds platform-specific TensorFlow binaries. Use the
portable package first; record backend, steps/sec, and tensor memory in every
T6 run. Escalate to a separate optional acceleration path only if measured
headless throughput blocks the predeclared experiment gates.

### 2026-07-30 — T6 CNN Double-DQN foundation is isolated and testable

**Context and falsifiable hypothesis:** compact observations, reward changes,
and n-step backups did not improve the promoted linear policy. The hypothesis
for this first T6 slice is narrower: a full-board CNN agent can be represented
and updated deterministically in the chosen shared runtime before any expensive
environment experiment is attempted.

**Exact implementation:** added a 28×31 six-plane encoder (walls, pellets,
power pellets, Pac-Man, dangerous ghosts, edible ghosts), a fixed-capacity
copying replay buffer, legal-masked Double-DQN bootstrap helper, and a
16/32-channel 3×3 CNN with a 128-unit dense head, Huber loss, Adam, and a
target network. The production linear trainer is unchanged.

**Validation:** tests verify padding/plane placement, deterministic replay
sampling, legal-action masking with online selection plus target evaluation,
and that a repeated terminal batch lowers real CNN Huber loss. The Node CPU
backend completed the loss test but was much slower than ordinary unit tests,
which confirms the need for the predeclared throughput gate.

**Decision:** do not yet run a learning curve or change defaults. Build the
headless CNN runner next, with explicit backend, steps/sec, and tensor-memory
metrics; only then execute the 2k/10k/50k four-panel gate.

### 2026-07-30 — T6 headless runner exposes CPU-throughput blocker

**Context and falsifiable hypothesis:** the CNN primitives needed an
environment-integrated runner before a learning curve could be trusted. The
hypothesis was that the pure-JS runtime could at least execute the same
environment/agent/replay path and report whether its throughput supports the
predeclared curve.

**Exact implementation:** added `scripts/cnn-bench.ts` and `npm run bench:cnn`.
It trains only the isolated CNN agent, writes four-panel-compatible `evals.csv`,
and records backend, environment steps/sec, update count/rate, loss, and tensor
memory in `summary.json`. It supports zero-eval throughput smoke runs so runner
validation does not accidentally become a policy experiment.

**Measured result:** the no-update smoke was correct at 1,169.7 environment
steps/sec. Enabling exactly one batch-1 gradient update reduced end-to-end
throughput to **1.1 environment steps/sec** on the Node CPU backend. Artifacts:
`bench-out/cnn-runner-smoke` and `bench-out/cnn-runner-update-smoke`.

**Decision:** the runner is complete, but CPU is not viable for a 2k/10k/50k
curve. Do not claim a policy result or switch defaults. The next T6 decision is
to measure a portable accelerated backend (WASM or browser WebGL) against this
same runner contract; do not add a native-only path unless that comparison is
explicitly approved.

### 2026-07-30 — Portable T6 acceleration gate fails on WASM and WebGL

**Context and hypothesis:** Node CPU measured 1.1 environment steps/sec with a
real CNN update. The next hypothesis was that a portable TensorFlow.js backend
could make the same agent practical without introducing a native-only training
path.

**Exact experiment:** added the TensorFlow.js WASM backend and runner backend
selection before model construction. WASM was run through the identical
one-episode, batch-1 update smoke. On failure, added a query-gated browser
WebGL micro-benchmark (`?cnnWebglBenchmark=1`) that performs the same synthetic
terminal CNN update and reports backend, update rate, loss, and tensor memory.

**Measured result:** WASM failed before a result because its
`Conv2DBackpropFilter` training kernel is not registered. The interactive
browser benchmark selected WebGL successfully but measured **0.15 updates/sec**
with finite loss 0.1250 and 34 tensors, slower than the Node CPU result.

**Decision:** no portable backend supports a practical T6 learning curve in the
current runtime. Keep the 37.17% linear policy unchanged and do not run the
predeclared 2k/10k/50k curves. Any next T6 move needs explicit approval for a
native accelerator or external training workflow; it is not authorized by the
current isolated browser/headless scope.

### 2026-07-30 — T6 acceleration follow-up identifies a benchmark and model-size confound

**Context and falsifiable hypothesis:** the portable gate recorded one WebGL
training update at 0.15 updates/sec. The follow-up hypothesis is that this is a
valid cold-start failure but not enough evidence to establish sustained WebGL
throughput, because TensorFlow.js compiles WebGL shaders lazily and the current
network has a disproportionately large dense head.

**Investigation:** reviewed the benchmark timing boundary and model shapes. It
starts timing before the first update and stops after that update, so shader
compilation, initial weight upload, GPU readback, and optimization are all
amortized over one sample. The two same-padded convolutions preserve the
31×28 grid; flattening 32 channels produces 27,776 inputs to a 128-unit dense
layer. That layer has 3,555,456 parameters including bias, versus only 5,520
parameters in both convolutions and the four-action output combined. Online and
target models total 7,122,984 parameters before Adam optimizer state.

**Measured result:** no new performance number was produced. The WASM result
remains conclusive for this implementation because its registered kernel set
lacks `Conv2DBackpropFilter`. The existing WebGL result remains valid only as
cold, batch-1 latency; warmed multi-update throughput is still unknown.

**Decision:** keep linear in production and keep the policy curves paused.
Before introducing a native or external workflow, run a corrected portable
diagnostic with disposable warm-up, repeated timed updates, realistic batches,
and kernel profiling, and screen strided convolution or pooling before the
dense head. If that still misses the declared curve budget, the preferred
recovery is an optional native TensorFlow.js training entry point, followed by
external Python/GPU training only if native TensorFlow.js is operationally
unsuitable.

**Reusable lesson:** a one-iteration GPU benchmark measures initialization plus
work, not steady-state throughput. Always report cold latency and warmed
throughput separately, and inspect parameter concentration before concluding
that the backend is the sole bottleneck.

### 2026-07-30 — Corrected T6 benchmark recovers WebGL throughput; readback is now the limit

**Context and falsifiable hypothesis:** the 0.15 updates/sec WebGL result timed
one cold batch-1 update on a 7.12M-parameter online/target pair. The hypothesis
was that spatial downsampling, on-device target/loss construction, and warmed
multi-batch timing would materially improve portable throughput without
changing the six-plane observation or promoting the CNN prematurely.

**Exact implementation:** both 3×3 convolutions now use stride 2, reducing the
flattened representation from 31×28×32 (27,776 values) to 8×7×32 (1,792).
Each model has 235,540 parameters rather than 3,561,492. `trainBatch()` packs
states into preallocated `Float32Array` buffers, builds legal-masked Double-DQN
targets as tensors, and applies Huber loss only to the selected actions. It
removes three full `tensor.array()` readbacks and retains one scalar loss
readback. The development benchmark now runs one first update, two disposable
warm-ups, one `tf.profile()` update, and 30 timed updates at batches 1, 16, and
64. It reports updates/sec, samples/sec, per-kernel timing, readback time, tensor
memory, and renderer identity. An explicit WebGPU backend option runs the same
complete update. `App.tsx` gates the entire panel import behind
`import.meta.env.DEV`, so lazy benchmark code is not emitted in production.

**Validation and artifacts:** the focused CNN/runtime tests, lint, typecheck,
and production build passed. The build emitted only `index-DIUaXvDp.js` and its
CSS—no benchmark or TensorFlow.js chunk. The fresh-browser benchmark ran at
`http://127.0.0.1:5173/?cnnWebglBenchmark=1` on Chrome/ANGLE reporting
`NVIDIA GeForce RTX 4080 Laptop GPU`, not SwiftShader.

| Batch | First update | Warm updates/s | Warm samples/s | Profile kernels | Scalar readback |
|---:|---:|---:|---:|---:|---:|
| 1 | 6,263.3 ms | 8.32 | 8.3 | 10.5 ms | 119.6 ms |
| 16 | 3,116.6 ms | 8.34 | 133.4 | 22.9 ms | 108.2 ms |
| 64 | 4,270.2 ms | 8.31 | 531.9 | 11.9 ms | 106.6 ms |

A repeat after shader caching held 8.34–8.38 updates/sec and showed first-update
latency near 114–120 ms, confirming why a fresh page/backend is required for
the cold number. WebGPU backend initialization failed before the update because
the current Electron Chrome returned a null GPU adapter; therefore its gradient
compatibility remains unmeasured rather than failed.

**Failures, regressions, and surprises:** after the three large readbacks were
removed, the remaining scalar `loss.data()` synchronization dominated wall
time by roughly an order of magnitude over profiled kernels. Updates/sec stayed
nearly flat by batch while samples/sec scaled 64×. The WebGPU experiment could
not reach the intended kernel smoke on this browser. `npm install` also
reported the repository's existing audit state (nine vulnerabilities); no
automatic audit fix was applied because that would be unrelated and potentially
breaking.

**Decision:** the old 0.15 updates/sec result is superseded and WebGL is no
longer categorically blocked. Do not add native TensorFlow.js yet and do not
promote the CNN. Next measure the complete browser environment/inference/update
wall clock with batch 64, then run the smallest learning gate only if that
budget is practical. Keep linear in production until the CNN exceeds 37.17%
mean wins and the 32.5% worst-panel floor. If portable end-to-end training
misses its gate, add optional offline `tfjs-node`; reserve native GPU or an
external Python learner for a further measured need.

**Reusable lesson:** once large readbacks are removed, even a scalar metric can
serialize GPU work and dominate a JavaScript training loop. Always report both
updates/sec and samples/sec, and treat shader caches as process-global when
interpreting “cold” latency.

### 2026-07-31 — Development-toolchain audit remediation

**Context and falsifiable hypothesis:** npm audit reported nine findings (one
critical) in the Vite/Vitest development stack. The hypothesis was that a
coordinated toolchain upgrade plus compatible transitive pins would clear the
report without changing application behavior.

**Exact implementation:** upgraded Vite to 8.2.0, Vitest to 4.1.10, Vite Node
to 6.0.0, the React Vite plugin to 6.0.5, ESLint to 10.8.0, TypeScript-ESLint
to 8.65.0, and the hooks plugin to 7.1.1. Overrides pin `js-yaml@4.3.0` and
patched brace-expansion versions; Vite 8's Node 20.19+ requirement is declared.

**Validation:** full and production-only audits report zero findings. Lint,
all tests, typecheck, build, and the profiled CNN smoke passed.

**Decision:** retain the explicit versions and overrides until upstream ranges
make the pins unnecessary; this changes tooling security, not training defaults.

### 2026-08-11 — End-to-end browser smoke closes the portable T6 gate

**Context and falsifiable hypothesis:** warmed WebGL updates reached roughly
8.3 updates/sec and 532 batch-64 samples/sec, but that isolated benchmark did
not include the operations performed on every environment step. The hypothesis
was that the complete browser loop—encoding, inference, environment, replay,
and periodic updates—would remain fast enough to justify the seed-7
2k-episode/four-panel gate.

**Exact implementation and configuration:** added a development-only
`?cnnTrainerSmoke=1` panel backed by a fixed-budget seed-7 trainer. It uses the
real classic two-ghost environment and CNN replay path, defaults to 256 steps,
batch 64, `trainEvery=128`, and a 64-transition smoke warm-up, and cannot run
unbounded 1,000-step episodes. Timers separately record both state encodes,
action selection, environment/legal-action work, replay insertion, and batch
updates. The first in-loop update uses `tf.profile()` and reports individual
kernels plus the scalar loss readback; warm action probes additionally split
forward/upload from Q-value readback. The production trainer remains unchanged.

**Validation and measured result:** the browser comparison used seed 7 and
three completed untrained episodes (177 steps, one real batch-64 update).
WebGL completed in 24.6s (**7.2 steps/sec**): action selection averaged
127.42ms and consumed 91.9% of measured time; the update took 1,987.2ms. Its
118k-step projection was an optimistic **4.7-hour** 2k floor. A fresh Chrome
process launched with `scripts/open-webgpu-chrome.sh` and the documented
Vulkan/unsafe-WebGPU flags exposed a usable WebGPU adapter and completed the
same gradient path. It took 137.4s (**1.3 steps/sec**): action selection
averaged 764.99ms and consumed 98.6%; the update took 1,946.3ms, yielding a
**25.6-hour** floor. The smoke's 59-step episodes are much shorter than a
learned policy's, so neither projection is a completion-time forecast. Lint
and typecheck passed after the instrumentation change. The final bounded
in-app WebGL pass exercised the complete report over 128 steps and one update:
100.0s wall, 749.84ms inference/step (96.0%), 0.049ms encoding, 0.039ms
environment/legal work, and 0.013ms replay insertion. Its profiled update
reported 52.2ms of kernels, 998.4ms scalar-loss readback, 3,997.7ms total wall,
and finite loss 3.26539. Full validation is recorded in the task handoff.

**Failures, regressions, and surprises:** the first flagged-Chrome click raced
a Vite process that had exhausted the host file-watcher limit. Restarting Vite
with polling made the rerun deterministic; that failure occurred before
TensorFlow initialization and is not a WebGPU result. WebGPU availability was
fixed by the launch flags, but availability did not translate into throughput.
The post-loop forward/readback probes are much faster than the in-loop action
wall time because deferred GPU work and changing training state move the queue
synchronization boundary; use the in-loop number for gate projections and the
split only as a diagnostic lower bound.

**Decision:** reject the portable-browser wall-clock gate. Do not run the 2k
quality curve; therefore do not proceed to 10k, 50k, or five-seed confirmation.
Keep the 37.17%/32.5% linear baseline in production. Any further T6 work needs
an explicit native TensorFlow.js or external GPU-training decision with a
versioned browser inference/export contract.

**Reusable lesson:** an attractive batch-update rate can be irrelevant when
the model synchronizes once per environment step. Profile the complete cadence
before extrapolating a learning curve, and treat enabling a GPU backend and
making that backend fast as separate hypotheses.

### 2026-08-11 — Registry refresh exposed two new transitive advisories

**Context and hypothesis:** the July toolchain remediation recorded a clean
audit, but the final live-registry check for this task reported new high-level
findings in `nanoid@3.3.16` (through PostCSS/Vite) and `undici@7.28.0` (through
JSDOM). Both patched releases remain inside their parents' declared semver
ranges, so narrow overrides should clear the audit without a framework update.

**Exact change and validation:** pinned `nanoid@3.3.17` and `undici@7.29.0` in
the existing override block and regenerated the lockfile. `npm ls` resolves
both patched versions and `npm install` reports zero vulnerabilities. The full
lint/test/typecheck/build/audit matrix was rerun after installation.

**Decision and lesson:** retain the pins until the parent lockfile naturally
resolves patched versions. A prior zero-audit result is time-bound evidence;
query the live registry again at release/task handoff instead of assuming the
old report remains current.

### 2026-08-13 — Correct the CNN smoke inference warm-up

**Context and falsifiable hypothesis:** the smoke intended to warm greedy CNN
inference before timing, but used `act()` with the default `epsilon=0.3`. For
seed 7 the first RNG draw is about 0.0117, so the call selected a random action
without invoking `predict()`. The hypothesis is that calling the inference-only
profiling path makes warm-up unconditional and keeps shader compilation and the
initial tensor upload outside the timed loop.

**Exact change and validation:** replaced the exploratory `act()` warm-up with
`warmCnnInference()`, a small wrapper over `profileAct()`. Added a regression
test that verifies the wrapper always invokes the inference path. The browser
measurements have not yet been repeated, so the previously recorded absolute
throughput and gate projections remain historical observations, not corrected
runtime evidence.

**Decision and reusable lesson:** require benchmark warm-ups to call the exact
operation being warmed without policy-level branching. Re-run WebGL/WebGPU
before making a final portable-runtime decision from the absolute timings.

### 2026-11-27 — The learner's weights keep changing after its decisions stabilize

**Question and hypothesis.** The reported plateau could come from the default
algorithm, a measurement side effect, or a policy that quickly exhausts its
available choices. If longer training materially improved the linear decision
rule, its later checkpoint should choose better routes on full-board games.
Changing only evaluation frequency should preserve the entire training trace.

**Investigation.** Traced the browser controller and overnight runner at
`bb95ed6`. Compared the tabular default and the promoted linear agent,
full-board and curriculum starts, two checkpoint intervals, and frozen
2k/10k linear policies. Replayed failed games from their seeds, branching
over every legal final action. The exact configurations, panel counts,
control weights and artifact paths are in the 2026-11-27 entry in
`test_history.md`. The existing 289 tests passed and the deterministic
learning smoke reproduced 72/200 in both runs.

**Results.** At 2k episodes the default bench won 1/200 and changing only
the algorithm to linear yielded 67/200. At 10k, linear won 66/200, with
99.1% action agreement at junctions on the earlier policy's trajectories.
A hand-set pellet and ghost-avoidance rule in the same feature space won
68/200. The median 2k loss left 92 pellets on the board. In 108 of its
133 losses the final decision was already too late for any legal action to
survive one more tick. This supports testing earlier route decisions.
The fixed panel and single training seed limit what this comparison can
establish about a new policy.

**Measurement failures.** Browser/controller evaluation restarted a five-step
training episode at step zero and grew a five-row Q-table to eleven. Six rows
had zero visits. The bench also reuses its training environment for evaluation.
An extra checkpoint changed the very next completed episode and the final
linear weights. Checking the schedule only after 5,000-step bursts also left
the final 10k policy unscored. The GUI resets to full boards while the bench
normally creates artificial endgames on 90% of resets. Full starts produced
zero exploratory training wins and 68 greedy evaluation wins at 2k.

**Other confirmed defects.** The classic observation mask marked down as open
at (13,12) and (14,12), where legal movement excludes the ghost house. The
pellet search uses the same wall-only traversal. On a nine-row vertical-wrap
fixture a ghost one step across the seam was encoded eight tiles away.
A one-weight linear policy file passed validation and retained all nine old
weights. Resetting a hybrid ghost recreated it as classic. The probes and
results are in the audit's `probes.ts` and `probes.json` artifacts.

**Decision and lesson.** Give evaluation its own environment and a read-only
policy path, enforce exact checkpoints, and share the training configuration
and episode-start logic across GUI and bench. Use linear as the proposed
first-run default, with tabular available explicitly. Correct the navigation
graph before testing an action feature that compares Pac-Man's and a ghost's
time to the next exit. Screen it against the corrected baseline, equal step
budgets and fresh evaluation seeds before promotion. This investigation
produced proposals and measurements. No runtime settings were changed.
Measure whether action choices change and where losses become unavoidable
before prescribing another training soak.

## 2026-11-27 — Isolated evaluation, aligned defaults, and corridor exit screen

**Context and hypotheses.** The plateau audit found that evaluation restarted
the live training episode. Two runs with identical seeds and update budgets
should produce identical transitions and final weights when one adds
evaluation. The corridor hypothesis was that a shortest-route arrival
margin at the next junction would improve greedy wins and reduce unavoidable
captures without weakening the worst held-out panel.

**Implementation.** Browser evaluation and the bench now create separate
full-board environments and call the agents' read-only greedy action methods.
Only tabular updates allocate rows. Bench checkpoints occur at exact episode
boundaries and the final policy is evaluated once, including on a graceful
stop when evaluation is enabled. The GUI and bare bench share the linear,
classic two-ghost, full-board preset with the shipped −0.1 step penalty.
Parallel merge workers explicitly opt into tabular learning and retain
the 90% curriculum setting. Explicit curricula now apply to the initial
episode too. Telemetry displays exploratory wins alongside the result of a
user-triggered full-board evaluation. Training starts from a fresh seeded board
after watch play, so watch actions cannot enter the training episode.

Pac-Man's traversal rule also governs the wall mask and pellet search.
Ghost offsets, ordering, and heading respect both tunnel axes. Ghost AI
selections survive resets and carry into evaluation. Linear policy loading
validates metadata and finite, correctly shaped weights before changing the
live agent. The experimental corridor variant has a separate save schema
and uses a signed, clipped ETA margin as its tenth feature.

**Validation and surprises.** The mid-episode transition and weight test
failed against the original controller before passing with isolation. The
25-episode bench probe with 90% curriculum produced equal per-episode data
and weights with evaluation disabled and enabled. The latter scored
episodes 10, 20, and 25. Vite's SIGTERM handler initially exited before the
bench could save, which led to a synchronous final checkpoint in the
handler. The verified SIGTERM probe produced one evaluation row matching
the saved policy's training step count. The shipped preset smoke reproduced
68/200 wins and a 26% worst panel with and without an extra checkpoint.
All 296 tests, typecheck, lint, the production build, and the two-worker
Q-table merge smoke passed. Local probes and experiment outputs are in
`bench-out/2026-11-27-corridor-exit/`. The durable tables and exact arguments
are in `test_history.md`.

**Observed corridor results.** At 102,958 steps per policy, seed 7 improved
from 68 to 84 wins in 200 games and reduced unavoidable captures from 105
to 96. On five independent training seeds and four fresh evaluation panels,
the candidate lost every paired win-rate comparison. The baseline won
384/1,000 games and the candidate won 352/1,000. The pooled worst panel went
from 33.6% to 24.0%, while unavoidable captures went from 524 to 518 per
1,000 games. Captures overall increased from 616 to 648 per 1,000 games.

**Decision and reusable lesson.** Keep the baseline as the shipped default
and expose the corridor feature only in opt-in bench runs. Inference from
the reversal between screen and confirmation is that this feature is sensitive
to the evaluation panel. A small reduction in unavoidable final-tick
captures can coexist with more overall captures, so evaluate both rates
alongside full-board wins before changing a default.

## 2026-12-04 — Does longer training change decisions, and when can a loss be reversed?

**Hypothesis.** If the corrected linear learner mainly needs more updates,
500k steps should change junction choices and win more than 102,958 steps.
If captures result from earlier turns, changing a single move several ticks
before capture should rescue more games than changing the last move.

**Experiment and validation.** Used the November working tree on bb95ed6,
the default classic two-ghost full-board linear preset, seeds 7/11/23/47/71,
four budgets and four new paired panels. The exact arguments, counts and
branch protocol are in the December 4 entry in test_history.md. Local
outputs and the input patch are in bench-out/2026-12-04-plateau/.
Verified all 20 budgets and four rows per run. The first replay mistakenly
used the tabular tie default and produced 71 wins instead of 65. Explicit
random ties reproduced each panel's win count and mean length. Unchanged
branch controls reproduced capture, final score and length at every tested
decision. Tested 2,570 alternatives on seed 7's losses.

**Measured result.** Mean greedy wins moved from 34.0% to 33.7% while
cumulative exploratory wins grew from 2 to 369 across the five runs.
Seed 7 changed its weights but agreed on all 12,897 sampled junction
choices. A single move could turn 5/135 captures into wins on the last
tick and 101/135 within eight ticks. A perfect eight-tick warning with
the first surviving alternative rescued 70. These are hindsight counts
on one policy. More alternatives increase the chance of a lucky rescue.

**Inference and decision.** In src/rl/linearQlearning.ts, bias and pellet
distance cancel when comparing actions, and the blocked indicator is zero
on legal moves. Six shared weights rank the remaining cues. Ghost
proximity after Pac-Man moves omits ghost heading and wall-separated
routes. This is consistent with a stable reactive rule. The curve alone
cannot distinguish missing information from the update objective or
limited exploration. Keep defaults unchanged. Test a learned eight-step
capture warning with both the existing and richer inputs before T6.
False alarms, stochastic ghosts and repeated interventions could erase
the apparent advantage. Require a matched whole-game comparison on new
seeds, including a random intervention control.

**Reusable lesson.** Validate replay against the actual evaluator before
interpreting branches. A win found in hindsight identifies a decision
worth studying. It cannot establish that a policy can recognize it.

## 2026-12-05 — Capture predictor data collection started

**Hypothesis.** The existing action features and a richer local view can be
compared on labels for capture within eight moves. Held-out game evaluation
will be needed to determine whether either model improves wins.

**Change and run.** Added scripts/collect-capture-data.ts. It samples every
15th decision, replays the prefix for each legal action, and follows the fixed
linear policy for up to eight steps. Seeded games 11000000–11000019 used the
102958-step policy from bench-out/2026-12-04-plateau/102958/policy-latest.json.
The command and defaults are in the script. Raw output is
bench-out/2026-12-04-plateau/capture-training.json, which is gitignored.
The checkout was dirty at bb95ed6.

**Result and validation.** Typecheck passed. The pilot collected 1,051 action
examples including 86 captures and 490 examples from games the baseline won,
using 221,921 simulator steps including replayed prefixes. No model has been
trained. Replay equivalence and full experiment reproducibility have not yet
been tested. The small pilot is insufficient for model comparison.

**Decision and lesson.** Validate replay labels against the original game,
collect disjoint game seeds for training and validation, then train the two
predictors and evaluate whole games. Sampling complete games supplies both
safe and dangerous decisions, but sparse sampling can miss critical turns.

## 2026-12-05 — Replay controls and separate validation games

**Hypothesis.** Replaying the baseline action and its tie draws should reproduce
its original actions and outcomes for all eight ticks. A mismatch would
invalidate the branch labels.

**Change and configuration.** The collector now checks each sampled baseline
action against its original continuation, including actions, terminal status,
capture, score and pellets left at each tick. Using the same policy and stride
as the pilot, collected training seeds 11000000–11000199 and disjoint
validation seeds 12000000–12000099. Exact commands are the collector invocation
with the policy, output path, first seed, game count and stride 15.

**Observed.** All control replays passed, as did typecheck. Training produced
9,651 examples, 874 captures and 4,662 examples from baseline wins, with
1,938,721 simulator steps. Validation produced 4,754 examples, 384 captures
and 2,391 examples from wins, with 946,395 steps. Files capture-training-v2.json
and capture-validation.json are under bench-out/2026-12-04-plateau/ and are
gitignored. The checkout was dirty at bb95ed6.

**Decision and lesson.** Train and compare the two predictors on these disjoint
games. Control replay validates the unchanged path, while counterfactual
branches remain simulator predictions under the recorded tie stream. The data
uses one baseline policy and sampled decisions, so whole-game validation remains
necessary.

## 2026-12-05 — Predictor comparison preregistration

**Hypothesis.** A 32-hidden-unit nonlinear model given the richer local view
will reduce held-out capture prediction log loss compared with the same model
given the nine baseline features. A non-improvement in mean log loss across
five initializations refutes this screen. Both use the same labels, Adam,
40 epochs, batch size 256, learning rate 0.001, and training examples in a
seeded shuffled order. Evaluate the fixed 0.5 threshold, Brier score and log
loss on the separate 100-game validation set. No threshold tuning occurs in
this screen. Full game evaluation remains necessary regardless of outcome.
Data paths are capture-training-v2.json and capture-validation.json in
bench-out/2026-12-04-plateau. The checkout is dirty at bb95ed6.

**Observed.** Ran OPENBLAS_NUM_THREADS=1 python3
scripts/train-capture-predictor.py against the preregistered training and
validation files, with output bench-out/2026-12-04-plateau/capture-models.json.
NumPy 2.2.6 was used. The basic model's five log losses were 0.1091, 0.1095,
0.1089, 0.1086 and 0.1086, averaging 0.10893. The richer model's were 0.0942,
0.0963, 0.0962, 0.0930 and 0.0957, averaging 0.09510. Mean Brier scores
were 0.02748 and 0.02346. At threshold 0.5 the basic runs each detected
300/384 captures with 63 false positives among 4,370 noncaptures. Rich runs
detected 294–300 captures with 36–41 false positives. The JSON contains all
weights and metrics and is gitignored.

**Interpretation and decision.** The richer input improved prediction on this
held-out game set. Five model initializations do not constitute five trained
baseline policies or independent datasets. The model has seen one underlying
policy and labels from its continuations, so the result does not establish a
win-rate gain or robustness after repeated interventions. Next choose a
threshold on separate development games and compare whole games with baseline
and matched random interventions, accounting for simulator steps.

## 2026-12-05 — Whole-game screen preregistration

**Hypothesis.** The rich predictor with a threshold selected on separate
development games improves greedy wins compared with the baseline on unseen
games. Screen thresholds 0.3, 0.5 and 0.7 on 100 games from seed 13000000,
using the first model initialization. Pick the most wins, breaking ties toward
fewer interventions and then the highest threshold. Compare the frozen
threshold against the unchanged baseline and a random override control on
four 50-game panels starting at 14000000, 15000000, 16000000 and 17000000.
Match the control's intervention probability to the development rate among
eligible decisions. All alternatives must be legal. Each variant receives its
own per-game baseline tie RNG and separate override RNG. Report paired wins
lost, weakest panel, intervention rates and simulator steps. The predictor
training data and its branching cost are shared preprocessing, and a baseline
trained for an equal total simulator budget is an additional comparison still
needed for any promotion decision. These are single-policy screening results.

**Observed.** Development thresholds 0.3, 0.5 and 0.7 yielded respectively
33, 36 and 37 wins out of 100, with 20, 5 and 1 interventions. The selected
threshold was 0.7 and its development intervention rate was 1/31,521 eligible
decisions. On the four held-out panels, baseline, predictor and random control
all won 21/50, 15/50, 15/50 and 27/50, totaling 78/200. The predictor made
three overrides, the random control two, and neither lost any baseline win.
Their game steps were 64,667, 64,669 and 64,688 respectively. A further
baseline trained for 2,988,074 steps, equal to the initial 102,958 training
steps plus the 1,938,721 training-data and 946,395 validation-data simulator
steps, also won 21/15/15/27 on the same per-game tie stream. This budget excludes
model optimization and the common development and test evaluation costs.
Outputs and model are in bench-out/2026-12-04-plateau/, which is gitignored.

**Failures and interpretation.** The first test invocation accidentally used
the random control rate as the predictor threshold. It was interrupted and all
panel files were overwritten by the corrected invocation. No result from that
attempt is used. This screen shows no gain for the selected predictor. It
intervened too infrequently to establish whether safer choices could help.
Training features contain no action-specific information in the extra local
patch, and the sparse sampled data plus baseline rollouts may limit alternative
ranking. This is an inference, not a demonstrated cause. The random control
matches the development intervention probability in expectation, not the
exact count. The test uses a single baseline policy and model initialization.
Do not promote the predictor. Investigate action-conditioned spatial inputs
and selection of interventions on development games before another held-out
comparison. No defaults changed.

## 2026-12-05 — Action-centered predictor experiment preregistration

**Hypothesis.** Action-centered local walls, power pellets, direction and ghost
offsets improve whole-game wins compared with the baseline across five trained
policies. Equal or lower total paired wins on the frozen test panels refutes
the screen. Use baseline training seeds 7, 11, 23, 47 and 71 at 102,958 steps.
For each, collect 100 training games starting at 21000000 and 30 validation
games starting at 22000000, stride 15 and horizon 8. Train a 32-unit model
for 40 epochs with seed 1, using the existing trainer. On 50 development games
starting at 23000000 screen thresholds 0.1, 0.3 and 0.5, choose wins per
policy, ties to fewer overrides and then higher threshold. Freeze each threshold
and development override probability. Compare baseline, predictor and random
control on four 50-game panels starting at 24000000, 25000000, 26000000 and
27000000. Same game seeds pair all policies and variants. Report each panel,
previous wins lost, overrides and simulator cost. These panels and development
games are disjoint from model data. Treat this as a screen, not promotion.
The checkout is based on 3805eb7 and is dirty with experiment code.

**Observed.** All five development selections chose 0.5, each winning 17/50
with 12–13 overrides. On the four held-out panels, baseline wins for seeds
7/23 were 20/24/19/18 and predictor wins were 23/24/17/17. For seeds
11/47/71 baseline wins were 20/24/20/18 and predictor wins were 22/23/18/17.
Thus baseline totaled 408/1,000 and predictor 402/1,000, with 28 paired
baseline wins lost. Random control totaled 378/1,000, losing 53 baseline wins.
Predictor interventions were 57/61/57/61/61 and random interventions were
43/50/43/50/50 by seed. The random control matches the development rate in
expectation. These are 200 shared game seeds per policy, not 1,000 independent
games. Several policies generated identical trajectories and trained models.
The weakest pooled panel had 90/250 baseline and 85/250 predictor wins.

Data collection required 1,237,649 simulator steps for each of seeds 7/23 and
1,218,767 for each of 11/47/71, in addition to 102,958 policy training steps
per seed. Each training set had 4,811–4,857 examples and each validation set
1,337 examples. Validation log loss for the first model initialization was
0.1247–0.1251 for basic inputs and 0.1078–0.1115 for spatial inputs. Raw
per-game outputs, datasets, models and collection logs are in the gitignored
bench-out/2026-12-05-action-spatial/ directory. The script defaults and
preregistered seeds reproduce the experiment. Predictor training also ran four
additional initialization seeds which were not used for threshold selection.

**Decision and lesson.** The hypothesis was not supported in this screen.
The new model intervened more frequently, but its improved offline prediction
did not improve whole-game wins. Do not promote it or change defaults. Study
paired losses and distribution shift caused by interventions before testing a
new model. A first full test run timed out in the unrelated TensorFlow CNN test
while lint and typecheck ran concurrently. A subsequent standalone test run
passed all 297 tests. Lint and typecheck passed. The prior predictor model format
is not accepted by the revised evaluator, which expects spatial model weights.

## 2026-12-05 — Intervention loss replay preregistration

**Question and hypothesis.** Are interventions causally responsible for the
paired losses, and do post-intervention states differ from baseline training
states? For each of the 28 paired baseline-win/predictor-loss outcomes from
the action-centered screen, reproduce the original result, then suppress only
the first intervention and continue using the predictor. Compare the outcome.
For distribution diagnostics, compare nearest training feature distances for
chosen actions before and after the first intervention. Use the same per-policy
training dataset and evaluate distances on standardized nonconstant features.
These distances are descriptive, sensitive to feature scaling and sampling,
and do not establish a causal mechanism. Count duplicated game trajectories
and report results for each policy as well as unique trajectories. The working
tree is based on 3805eb7 with the uncommitted action-centered experiment.

**Correction to the previous entry.** The five rows' lost baseline wins sum
to 26, not 28. The preregistration above repeated the incorrect total. The
per-policy table in test_history.md was correct. These 26 paired outcomes
involve only six unique game seeds across the five policies.

**Replay observations.** All 26 original predictor runs reproduced their
recorded outcome, step count, pellets, capture status, interventions and
eligible decisions. Every loss was a capture. Capture occurred on the first
intervention in 23 outcomes and on the following move in three. Suppressing
only the first override while keeping subsequent predictor decisions enabled
recovered 21 wins, with per-policy counts 3/5/3/5/5 for seeds 7/11/23/47/71.
This is a paired counterfactual under the simulator's seeded dynamics, not
proof of generalization across independent games.

In 23 of 26 losses the predictor assigned its selected alternative a capture
probability of at least 0.5. The median predicted risk was 0.805. The rule
requires the baseline choice to exceed 0.5 but permits an alternative that
also exceeds 0.5 if it is relatively lower. These are model scores, not
calibrated probabilities established for these states.

**Distribution diagnostic.** Using standardized nonconstant spatial features,
the nearest training-example distance had median 0.358 across 520 sampled
pre-intervention states and 0.470 across the 26 intervention decisions. There
were only three post-intervention decision states before capture, with median
0.615. This metric mixes differing actions, sampling frequencies, correlated
policies and game phases. It cannot demonstrate a distribution shift or identify
its cause. Immediate captures leave too little post-intervention data for a
meaningful comparison.

**Decision and validation.** The replay suggests examining a rule that avoids
switching to an alternative the model itself rates dangerous, alongside direct
one-step collision labels. Test these hypotheses on fresh development and test
games before deployment. No policy or defaults were changed. Replay traces,
controls and replay-analysis.json are under the gitignored
bench-out/2026-12-05-action-spatial/ directory. Re-run the analysis with
OPENBLAS_NUM_THREADS=1 python3 scripts/analyze-intervention-replays.py followed
by that directory path. Typecheck and lint passed. Trace mode was checked
against all 26 original outcomes.

## 2026-12-05 — Strict safety and immediate capture preregistration

**Hypothesis.** A rule that only switches to an action predicted below a
separate safety threshold will improve paired whole-game wins across five
baseline policies. Adding a one-step capture prediction filter may further
reduce previously won games lost. Equal or lower pooled wins than baseline
refutes improvement in this screen. Existing spatial 8-step models are frozen.
Train separate one-step spatial models on the same training and validation game
seeds as the prior experiment, 100 and 30 games per policy, stride 15. Label a
capture in the first branch step. Use the existing 32-unit network, 40 epochs,
seed 1, and report class counts and held-out performance.

Screen 8-step danger thresholds 0.3 and 0.5 and safety thresholds 0.1 and 0.3,
with and without requiring one-step risk below 0.1. Use 100 fresh development
games starting at 28000000 per policy. Select independently per policy by
wins, then fewer interventions, then stable enumeration order. Freeze settings
and match random override probability to the chosen development intervention
rate. Evaluate 50 games in each panel starting 29000000, 30000000, 31000000,
and 32000000. Share game seeds for paired comparisons, report per-panel wins,
baseline wins lost and interventions. The baseline policies are the earlier
five at 102,958 steps. No model or default will be promoted without clear,
replicated whole-game improvement. Checkout based on 3805eb7 with uncommitted
experiment and replay changes. NumPy 2.2.6, Node 24.16.0, single-threaded BLAS.

**Observed.** Each immediate model saw 338–339 positive examples among
4,811–4,857 training examples. Validation had 111 positives among 1,337
examples per policy. At the fixed 0.5 diagnostic threshold, the first model
initialization detected 100–101 of 111 captures, missed 10–11 and produced
8–10 false positives among 1,226 noncaptures. This is separate from the 0.1
filter threshold used during games.

Development selected strict danger 0.5 and alternative safety 0.1 for every
policy. Seeds 7/23 made zero overrides on development games, the other three
made four each. Combined and strict were tied on every screened configuration,
and stable enumeration chose strict. On the four frozen test panels baseline
won 24/21/16/16 for seeds 7/23 and 24/21/17/16 for seeds 11/47/71. Strict
and combined won 24/21/16/16 for 7/23 and 22/21/17/16 for 11/47/71. Random
control won 24/21/16/16 for 7/23 and 23/20/17/16 for 11/47/71. Across the
1,000 paired outcomes baseline won 388, strict and combined 382 each, and
random 382. Strict lost six baseline wins, with 38 interventions total. Combined
had the same wins and counts. Random also lost six baseline wins, with 18
interventions. All three variants had an 80/250 weakest pooled panel. Shared
game seeds and repeated trajectories mean the outcomes are dependent.

**Decision and limitations.** No improvement was observed and the immediate
filter produced no measured difference in this screen. Strict thresholds
intervened rarely, so absence of benefit does not prove the immediate predictor
is useless in other regimes. Retain the baseline defaults. The one-step labels
were regenerated using the same seeded games as the earlier spatial data, at
approximately 1.22–1.24 million additional simulator steps per policy. Game
evaluation and model optimization add costs. The baseline did not receive a
matched additional training budget, and these numbers are not an equal-compute
comparison. Raw model, selected parameters, datasets, development and test
outputs are under gitignored bench-out/2026-12-05-strict/. Each five-policy
collection and test used parallel processes and OPENBLAS_NUM_THREADS=1 for
training. A standalone test run passed all 297 tests, and lint and typecheck
passed. A future experiment should use a fresh development set, target more
informative alternatives or direct simulator lookahead, and include an
equal-budget baseline before considering promotion.

## 2026-12-05 — Short lookahead pilot preregistration

**Hypothesis.** At decisions with model risk at least 0.3, eight-step
lookahead improves full-game wins over the frozen baseline on held-out seeds.
Measure two modes: the actual future environment RNG as a hindsight upper
bound, and three alternate RNG continuations obtained by advancing the
replayed environment RNG by 1, 17 and 53 draws. Roll out each legal action,
then follow the baseline policy with an independently seeded tie RNG. Select
the action with the most surviving branches, then most pellets eaten, with
baseline action winning exact ties. Compare complete games, previously won
games lost, environment calls including prefix replay and wall time. Starting
screen: policy seed 7, 50 games 33000000–33000049. Use the existing 102958-step
policy and spatial model seed 7. The checkout is dirty on 3805eb7. This pilot
is an explicitly small initial gate, not a claim about generalization. If it
shows a gain, expand to five policies and unseen panels, compare equal-budget
training and distill labels. If it fails, report the result and determine if a
different test is justified. Prefix replay costs are included, and the
hindsight mode has access to future randomness unavailable to a real policy.

**Pilot observation.** Baseline, exact-environment-RNG and sampled modes won
11/50, 11/50 and 12/50 respectively. None lost a baseline win. They used
14,637, 50,886 and 123,544 environment step calls, with 0, 3 and 6 overrides.
Elapsed times were 0.829, 2.056 and 3.193 seconds under concurrent execution.
The exact mode knows the environment RNG but uses an independent rollout tie
RNG, so it is a hindsight diagnostic rather than a true upper bound. The one
extra sampled win justifies a larger screen; it is not evidence of a durable
improvement. Freeze settings and test five existing policies on four fresh
panels of 50 games each, seeds starting 34000000, 35000000, 36000000 and
37000000, with paired baseline and sampled modes. Include replay step costs.

**Expanded sampled screen preregistered above — observed.** Baseline won
72/200 for seeds 7/23 and 70/200 for 11/47/71. Sampled lookahead won 74/200
and 76/200 respectively, without losing a baseline win. Panel counts and raw
step costs are saved in bench-out/2026-12-05-lookahead/. These are shared
game seeds and repeated behavior, so the aggregate 354 to 376 is correlated.
Baseline play used approximately 62k environment steps per policy, and
lookahead used 347k–406k including prefix replays. Because the screen improved,
compare training each baseline for 102,958 plus the extra lookahead steps,
and train a student on lookahead decisions from disjoint games. Freeze the
student before evaluating it on the existing screen panels. Model and data
collection simulator costs will be reported separately.

**Student protocol.** For each of the five policies, collect teacher decisions
on 100 games starting at 38000000, and validation decisions on 30 games
starting at 39000000. Each legal action is labeled 1 if selected by the
sampled-lookahead teacher and 0 otherwise. Fit the existing 32-unit action
scorer for 40 epochs, seed 1. At the same risk trigger, the student selects the
highest scoring legal action with baseline tie preference. Freeze the model,
then evaluate baseline, teacher and student on four fresh 50-game panels
starting 40000000, 41000000, 42000000, 43000000. No threshold tuning against
these test games. Record teacher collection and runtime simulator costs.

**Expanded and student observations.** On the initial four fresh panels,
seeds 7/23 had baseline wins 21/16/20/15 and sampled wins 22/17/20/15.
Seeds 11/47/71 had baseline wins 20/17/19/14 and sampled wins 22/19/19/16.
Across paired outcomes this was 354/1,000 versus 376/1,000, with zero
previous wins lost. Per-policy sampled evaluation costs were 346,749 or
405,763 environment steps, including prefix replay, compared with 61,982 or
61,965 baseline steps. The equal-budget training comparison trained to 387,725
steps for seeds 7/23 and 446,756 for 11/47/71, then used the same per-game tie
RNG for evaluation. Its wins by seed were 72, 72, 58, 58 and 72 (332/1,000).
The budget matches the extra runtime steps over 200 games in this first screen,
not the cost of building the risk model, CPU time or a lifetime deployment.

On the separate student test panels, baseline won 24/15/22/18 for seeds 7/23
and 24/17/21/16 for 11/47/71. Teacher lookahead won 25/17/27/19 and
25/20/26/17, respectively. Student won 21/15/22/16 and 22/17/23/16.
Pooled paired wins were 392 baseline, 440 teacher and 382 student. Teacher
lost five baseline wins and student lost 35. Each uses the same 200 games per
policy, and several policies produce identical trajectories. The pooled worst
panel was 81/250 for baseline, 89/250 for teacher and 80/250 for student.
The equal-budget trained policies won 79/79/65/71/79 (373 pooled) on these
panels, using budgets calculated from the earlier screen. Equal-budget training
on these panels is an approximate comparison because actual final-screen
lookahead calls differ and risk-model training costs are excluded.

Student training/validation contained 220/78 or 265/94 action examples per
policy. Generating them required 233,546 or 284,365 simulator steps per policy,
including full game play and replay prefixes. The teacher required 417,425 or
502,606 steps per 200 final-screen games, while baseline play required 65,991
or 66,311. The student required 63,173 or 66,328 runtime steps. These are step
counts, not matched wall time. Separate risk model training and data collection
are extra costs for teacher and student. Raw run JSON, models, step counts,
per-game results and logs are in gitignored bench-out/2026-12-05-lookahead/.

**Interpretation and decision.** Sampled lookahead is promising across these
panels but costs many more simulator calls and has not been tested in the GUI.
The student failed to reproduce the teacher gain. The small, imbalanced action
set and distribution shift are possible explanations, not demonstrated causes.
The lookahead feature is an experimental benchmark, not a tuned setting of the
existing trainer. Keep shipped defaults unchanged pending independent seeds,
full compute accounting, and a usable implementation. No learned model was
promoted. Actual environment RNG continuation was used only in the hindsight
pilot, not the sampled test. Replay prefix observations were subsequently checked
for ten pilot games, reproducing their previously recorded outcomes and costs.
An unrestricted test run had two unrelated timeout failures under heavy host
load. Re-running with two workers passed all 297 tests. Typecheck and lint
passed. The simulator snapshot check covers observable state and pellet count,
not a direct comparison of every private field.

## 2026-12-05 — Research on game-learning approaches

**Question and hypothesis.** Which research-backed direction is most likely to
improve held-out wins within this project's compute and browser constraints?
The working hypothesis is that the existing simulator can provide stronger,
cheaper training signals through search and interactive imitation. It would be
weakened by a fresh test showing no benefit from properly sampled search, by
an equal-budget full-board value learner winning consistently, or by failing
to train a student that retains the search gain.

**Evidence.** Rainbow combines value-learning improvements and studies their
contributions on Atari (https://arxiv.org/abs/1710.02298). AlphaZero uses
search and learned networks in deterministic board games
(https://arxiv.org/abs/1712.01815). DAgger aggregates expert labels on
learner-visited states (https://proceedings.mlr.press/v15/ross11a.html).
EfficientZero learns dynamics for image-based planning
(https://arxiv.org/abs/2111.00210). Procgen emphasizes generalization across
game instances (https://proceedings.mlr.press/v119/cobbe20a.html), and the
statistical-precipice paper motivates uncertainty estimates for few runs
(https://proceedings.neurips.cc/paper_files/paper/2021/hash/f514cec81cb148559cf475e7426eed5e-Abstract.html).
These results do not establish relative performance on our simulator.

**Project measurements.** The latest lookahead screen produced 440 versus 392
wins on 1,000 correlated policy-game outcomes, while the student scored 382.
The sample uses 200 game seeds shared across five policies, some of which
behave identically. A 20,000-replicate bootstrap over the 200 paired game
seeds, averaging the five policies and using seed 7, gives a conditional 95%
interval of +1.8 to +8.2 percentage points. This does not account for uncertainty
in selecting or training policies, repeated experiments, or dependence beyond
shared game seeds. It must not be interpreted as a generalization guarantee.
The sampled search advances the replayed environment's existing RNG by fixed
counts. Those continuations are correlated with the actual hidden RNG state;
they are not verified independent samples from the conditional distribution.
The earlier equal-step comparison omitted risk-model training and did not
match wall time. These are limitations of the current evidence.

**Decision.** Prioritize correcting and benchmarking stochastic simulator
branching, then test interactive search-guided learning with a full-board
policy and learner-visited states. Run a direct full-board Double-DQN baseline
as a competing hypothesis under the same total simulator and wall-time budget.
Preserve seeds, separate policy training, development and final tests, report
paired uncertainty and per-policy scores, and measure search and model training
costs. Do not implement a learned world model or full AlphaZero system before
simpler experiments establish a need. Main risk is that search-based gains
vanish when independent ghost futures and total cost are accounted for. If
that happens, prioritize the direct neural learner. This research did not run a
new learning experiment. Source review date 2026-12-05.

## 2026-12-06 — Frozen teacher verification and replication protocol (before runs)

Hypothesis 1: a branch taken mid-episode has exact dynamics through termination,
and independent branch execution leaves every live transition and RNG draw intact.
Use fixed engineering seeds 101–104, heatmap, multiple ghosts and short phase
changes, plus a direct teacher common-future / live-stream test. Any mismatch
blocks outcome interpretation. Copy only mutable episode state; maze topology is shared.

Hypothesis 2: the fixed risk ≥0.3, three-future, eight-move rule improves
classic full-board wins after removing access to the simulator RNG. Compare
frozen linear, legacy prefix replay, exact fork with legacy offsets, independent
fork. Use all five historical 102958-step policies and their spatial risk heads.
Screen on 50 consecutive games at each of 51000000, 52000000, 53000000,
54000000. Reserve 50 each at 61000000–64000000 (million increments) until
all learners and comparisons are frozen. Fit student data only at 55–58
million if applicable. Planner seeds come from a separate schedule, fixed per
game slot and split; the corrected planner receives neither live seed nor live
tie RNG. Replay and legacy fork must agree game by game. Charge actual live,
prefix and branch steps. Gate interactive training on a positive lower endpoint
of a paired 95% percentile bootstrap (20000 draws, seed 7, resample game seeds
with the five outcomes together) and positive point gains in both historical
behavior groups. Repeat on confirmation for promotion. Record weakest panel,
gain/loss, seed-specific outcomes, elapsed time, full and triggered browser
decision p95; require triggered p95 ≤16.7 ms on this machine. Use separate
latency games starting 59000000. No search retuning. Prior panels are development.

**Verification and screen outcome.** Five fork tests passed. Legacy replay
and offset forks agreed on terminal outcomes, action hashes, interventions,
queries and branch steps on all 1000 policy-games. Prefixes cost 1,988,061
additional steps. Corrected search gained 41 and lost zero versus 376 baseline
wins, +4.1 pp [1.8, 6.8] conditional on the five policies. Both behavior groups
improved. Proceed to interactive collection. Historical risk data and policies
remain frozen. A direct headless Chrome launch encountered a sandbox socket
restriction; browser timing remains a separate acceptance criterion.

### DAgger protocol (before labels or student evaluation)
Hypothesis: querying on student trajectories improves frozen search-free wins
over querying on teacher trajectories. Compare the same three rounds of 128
distinct triggered decisions per arm and policy, with game starts at 55, 56 and
57 million. First round shared teacher bootstrap. In later rounds execute either
the teacher or the previous round's local student while labeling every triggered
decision; truncate collection exactly at quota. No queries outside the fixed
danger gate. Log each candidate and its three rollout outcomes, ties, original,
best, and runner-up margin. Use all labels, including zero-margin examples.
Use a 7-neighbor action-value residual relative to the baseline action, inverse
distance weighting, baseline tie preference. Compare local and local plus
full board (full-resolution walls, remaining food, Pac-Man and ghost states)
using identical decisions independently in each arm. Freeze all four at 384
queries. Primary learned candidate is full-board DAgger; report all four on
the screen and untouched confirmation regardless of ranking. Learned promotion
requires the same paired gain, two-group and latency rules as the teacher,
on both splits. Separate inference (no branches) from collection, and log
per-round wall time. No threshold selection.

### Independent Double-DQN feasibility protocol (before throughput or fixture)
Use existing 235540-parameter TF.js agent on CPU, seed 7, bounded 128 simulator
steps, batch 8, update every 16, replay 512. Check a terminal one-move fixture
with two legal actions: use equal positive/negative examples and require the
initially disfavored action to become greedy within 32 updates. Require finite
loss and nonzero updates on complete environment/encoder/replay/optimizer path.
Choose main training caps from this timing, before checking any DQN win rate.

**Feasibility observed / main budget locked before DQN win evaluation.** TF.js
CPU completed 128 steps / 8 updates in 8.423 s; terminal two-choice bandit on
a real board switched from action 3 to rewarded action 2 after one balanced
replay update. This exercises the optimizer, not long-horizon credit assignment.
Compare from-scratch linear and CNN at 512 and 2048 training steps, plus a
separate 45-second training-clock cap (freeze at the last completed transition;
allow one in-flight step). Two independent training seeds 7 and 11. Standard
classic board, two ghosts, full density, no curriculum, max 1000. CNN batch 8,
replay 512, update every 16, target sync every 64 optimizer updates, otherwise
existing agent defaults. Eval disabled during training. Use 200 shared screen
and 200 confirmation games for each frozen point; deterministic greedy CNN;
training and inference times separate. CPU training, WASM frozen inference
if available. Count full danger dataset train+validation, linear parent and
collection for search/student before admitting them at a matched budget.
Also train linear to the exact inclusive training-step totals of corrected
teacher and primary student per policy; no tuning. Report separate per-deployment
game search cost. Measure historical risk collection and head fitting wall cost
by replaying their recipe; identify original timings absent from artifacts.
Only promote the primary student after replicated gain and latency gate, with
comparison against the inclusive-step linear control.

**Confirmation lock.** Both from-scratch CNN seeds completed the fixed-step and
45-s arms; both inclusive linear controls completed for every parent. Risk
recollection reproduced the historical head parameters for each behavior group.
Weights, labels and control policies are recorded in frozen.sha256 before running
61–64 million. Screen DAgger-board reached 390 vs 376 [+1.4 pp, interval
−1.3 to +4.3]; the primary student already misses the screen promotion rule.
Evaluate all prespecified arms anyway. No student, budget, feature weight,
tie rule, danger threshold or seeds changed after the screen.

### 2026-12-06 — Frozen confirmation, compute accounting and decision

**Teacher verification.** The exact fork copies moving actors, scores, mutable
planes, configuration, PRNG, phase and counters. Static maze topology is shared.
A seeded planning fork starts a new ghost stream. Each corrected query draws
three pairs of ghost/tie seeds once and restarts each pair for every legal
candidate. The policy used for the live tie break stays separate. Tests cover
midgame equality through termination, sibling isolation, capture, final-pellet
win, and invariance to perturbing the hidden live RNG. The archived replay
script independently matched the new replay arm's outcome, step count, captures,
pellets, overrides, queries and simulator calls on all 50 seed-7 games at
51000000. Replay and offset forks matched the action hashes, branch counts and
per-game results across both complete splits. The legacy timing includes its
original replay consistency check.

**Evidence.** On the held-out 61–64 million panels, corrected search won
358/1000 paired policy-game outcomes against 313 baseline. It gained 48 and
lost 3, involving 11 distinct game seeds with gains and one with losses.
The paired game-seed interval is +1.8 to +7.6 pp around +4.5 pp. Both behavior
groups improved by 9/200; the worst pooled panel rose from 40 to 70 wins out
of 250. Legacy replay and legacy fork each won 356. Faster copying removed
1,771,728 prefix steps. The independent-futures change alone was +0.2 pp
[−1.3,+1.7] vs the offset fork. Corrected search averaged 325.3 live + 26.2
branch steps per deployed game, compared with 308.5 live for baseline.

**Search-free learning.** Per arm and policy there were exactly 384 distinct
(game, decision-step) queries, 796–800 candidate rows, three futures per
candidate and 139–147 decisions tied for best. The memory-based scorer learned
the rollout value difference from each alternative to the frozen baseline move.
A survival advantage takes precedence over all 24 possible collected pellets.
In the full-board arm a cellwise board mismatch fraction augments squared local
feature distance. DAgger's roll-in used the previous round's local student.
Both representations were fit on the exact same examples within each arm.
Teacher occupancy won 334 and DAgger 337 on confirmation for either input.
Their direction of difference reversed from the screen. Full-board DAgger
gained 34 and lost 10 vs baseline, +2.4 pp [−0.2,+5.3]; its screen interval
also crossed zero. Equal board/local win counts coexist with differing game
lengths. Agreement on endpoints does not imply identical policies.

**Independent learner.** The small-budget Double-DQN learned the terminal
fixture but won zero full boards for each of two training seeds at 512 steps,
2048 steps, or 45 training seconds on each evaluation split. At 2048 steps
the matched linear learner won 121/400 on confirmation; at 45 seconds it won
118/400. The clock allowed 912 and 944 CNN transitions, including one
in-flight step. The result applies to this CPU, replay/update schedule and
short horizon of training. It does not settle long-run CNN performance.
The original CNN bench evaluated panels concurrently on one mutable environment
and epsilon setting. Its evaluation now uses an isolated game and sequential
panels; the study's checkpoint evaluator independently resets for each seed.

**Cost and limitations.** Each corrected teacher embeds 1.322–1.341 million
upstream training steps. Interactive label collection adds 97,257 or 111,774
steps per student. Frozen-head reproduction charged the historical train and
validation collection and all ten model fits. No prior threshold-screen cost
or historical engineering effort is charged; the risk rule was an existing
frozen input. Linear at the teacher's inclusive training budget won 298/1000
vs search's 358; linear at the DAgger budget won 304 vs its 337. Full per-game
live, prefix, branch and time costs are in test_history.md and paired-games.csv.
The 45-s comparison is under shared-host load. The pipeline's summed measured
upstream time exceeded this cap; search is unavailable from scratch at the
512/2048-step checkpoints. Time and simulator steps answer different questions.

Five trained parents yielded two repeated behavior groups. The interval treats
game seed as the sampling unit; it is conditional on these five specific fits,
the planner schedule and the fixed classic maze. Browser latency is unverified.
Headless Chrome hit a sandbox socket restriction, and the connected browser
declined the local-file benchmark URL. Node v24 triggered p95 was 2.68–4.31 ms
for corrected search, 67.43–76.25 ms for replay and 0.96–1.10 ms for the
full-board DAgger student. These timings exclude rendering and cannot close
the prespecified browser gate.

**Decision and reusable lesson.** Retain the linear default. Search replicated
under independent futures; the primary learned policy missed the replicated
win criterion. The low-cost operation to verify on a deployment browser is
corrected search on triggered decisions; all-decision p95 misses that tail.
Preserving counterfactual action scores makes the ties auditable. Whole-game
evaluation exposed a difference that the training query count alone could not.

**Run and audit.** From the repository root, with the Dec 4 plateau parents and
Dec 5 action-spatial artifacts present, use Node 24 and Python with NumPy.
The reproduction driver uses a new output directory and runs jobs serially;
wall-clock checkpoints and timings vary with host contention. The measured
runs parallelized independent policies. All weights/label SHA-256 checks
passed after confirmation. The complete test suite passed 304 tests, and
typecheck, lint and production build passed.

```bash
bash scripts/reproduce-policy-study.sh bench-out/dec06-reproduction
out=bench-out/2026-12-06-policy
sha256sum -c "$out/frozen.sha256"
python3 scripts/experiment-tables.py "$out"
python3 scripts/teacher-browser.py "$out"  # actual headless Chrome on an enabled host
```

For a standalone DQN reproduction, run the smoke and fixture commands in the
driver, then `bash scripts/policy-controls.sh "$out" 7 cnn` on a new output
path. Run `node_modules/.bin/vite-node scripts/control-eval.ts cnn
"$out/cnn-7-2048" confirm` to play the frozen checkpoint greedily.
The measured directory contains per-game JSON and CSV, labels with per-future
outcomes, float32 CNN checkpoints, model hashes, Node timings and an offline
browser benchmark. The compact study archive contains these results, the
inputs needed by the reproduction driver, and the source working tree used.

## 2026-12-06 — Browser timing correction and disagreement study preregistration

The previously outstanding measurement now exists in the shared checkout.
The browser-7-corrected and browser-11-corrected JSONs in the frozen study
directory identify Linux HeadlessChrome 158. Triggered p95 is 1.1/1.2 ms on
52/64 decisions, max 2.3/2.8 ms. This passes the 16.7 ms decision-time gate
on that host. Rendering and other devices remain outside this measurement.

Hypothesis: a second search-free residual fitted to terminal wins at disagreements
improves the frozen full-board DAgger student. Run representatives 7 and 11,
equal weighted, no duplication of the other three parents. On student
trajectories starting at 71000000, query the fixed teacher at 256 gated
decisions per fit. At every disagreement evaluate all legal first moves with
eight independent paired ghost/tie streams, finishing each branch with the
same unmodified student. Separate live, planner and terminal-rollout streams.
Save every paired outcome. Fit the existing full-board seven-neighbor residual
on those disagreements, treating the frozen student move as the reference and
terminal win count as the value. Apply this residual at the same gate; ties
retain the frozen student. No tuning. Freeze before fresh screen 72–75 million
and confirmation 76–79 million (50 seeds per million). Compare both students,
linear and corrected search in complete games. Require lower endpoint of
paired game-seed bootstrap (20000 draws, seed 7) above zero versus both linear
and frozen student in both splits before considering promotion. Failure ends
this intervention. Measure collection and branch costs separately.

**Observed and decision.** The updated student lost 7.0 pp on screen and 9.75 pp
on confirmation versus the frozen student. On confirmation its overrides gained
8 and lost 47 policy-game wins. Reject the correction. Across 64 development
disagreements the teacher won more sampled continuations at 27 states, tied at
20 and won fewer at 17. Eight futures per candidate are a noisy estimate of the
terminal value. The correction was fitted exclusively on disagreements but
queried throughout the danger gate; inference could override at states far
from its training neighbors. This is a possible contributor, not a causal
finding. Preserve the linear training default; the corrected search is the
browser-qualified optional player candidate. No application UI changes in this
experiment. Both frozen label hashes verified. From the repo root reproduce with:

```bash
out=bench-out/disagreement-reproduction
for phase in collect screen confirm; do
  for policy in 7 11; do
    node_modules/.bin/vite-node scripts/disagreement-study.ts "$phase" "$policy" "$out"
  done
done
python3 scripts/disagreement-results.py "$out"
```

## 2026-12-06 — Frozen corrected lookahead in the normal browser watch path

**Hypothesis and scope.** The seed-7 frozen corrected teacher can be offered
as an inference-only watch player without crossing the active learner's
weight ownership or changing its training defaults. Falsifiable gates:
action-for-action parity through termination, nonzero search interventions,
no live RNG consumption, an exclusive live-step owner across watch/training/
human transitions, and a production build independent of benchmark artifacts.
The earlier 358/1000 vs 313/1000 confirmation and standalone Chrome latency
decision remain the basis for selecting this player; no new training or
win-rate promotion was attempted.

**Implementation.** Extracted the existing capture encoder and corrected
decision into `src/rl/captureFeatures.ts` and `src/rl/lookahead.ts`; the
headless teacher calls the same corrected decision. Preserved 0.3 danger
gate, three shared sampled ghost/tie futures, eight steps, survival-first
ranking (25× survival + pellets), baseline-first exact ties and random greedy
rollout ties. Forks use a planner-owned RNG; the UI initializes the planner
from browser crypto independently of the live game seed. The separate
`FrozenLookaheadPlayer` only calls greedy inference; the active agent is not
loaded, replaced, trained, or saved by selecting it.

The packaged `src/rl/frozenLookahead.json` contains the nine weights,
feature version/maze/ghost metadata, 121×32 spatial input matrix and the
matching biases/output parameters, training seed and SHA-256 provenance.
The exact sources from teacher-panel.ts were verified against frozen.sha256:
`bench-out/2026-12-04-plateau/102958/policy-latest.json`
(4a9891355b2deb71018ecf7e4c82ee994278016e4d7c2aacd71707223aca20db)
and `bench-out/2026-12-05-action-spatial/model-7.json`
(f14264c0fa8e3d31d9d6ef7ce9468fb4eebfc2f25b648a74e7935c46accf0873),
runs.spatial[0].parameters. Training-only hyperparameters are not bundled;
the existing linear defaults satisfy the loader contract but are not used
by greedy inference.

**Lifecycle and compatibility.** Configuration → Environment → Mode now
offers AI watch · current agent, AI watch · 8-move lookahead and Human.
Changing mode stops training; Training/Space starts the active learner and
Pause resumes the selected watch mode. The watch timer is cleaned up and
guards against a running trainer or stale callback. Human keys also respect
training ownership (a pre-existing overlap). Trainer replacement/unmount
stops its loop. Lookahead starts a fresh board when selected or resumed,
automatically resets after termination, and pauses with required settings
listed when incompatible. The validated dynamics are pinned independently
of future trainer defaults (classic full board, two classic ghosts, one
player, default movement/release/phase/capture/power/timeout settings).
Rewards, region key and classic-irrelevant heatmap parameters need not be
matched: these do not enter the gate or Q ranking. No automatic changes to
training settings. Q-value overlay is explicitly labeled active learner;
the frozen-player identity is visible in configuration and the environment
panel. Linear remains the default training algorithm.

**Validation.** App component tests exercise actual watch callback, mode
selection, reset, training start/pause, a training frame, stale callback,
human arrow ownership, switching back to the identical learner instance
and checking weights before/after watch, and incompatible ghost count with
restoration. Frozen-player test compares every selected action with headless
reference for seeds 61000000–61000011, live ties seed XOR 0xE0A1, planner
stream seed 876215 (confirmation schedule). Original pre-extraction archived
action hashes, trigger counts, changes, lengths and pellet counts match;
17 triggers, one action change, two wins, 12 complete games. At every step
compare the next RNG value on copies and compare transition results against
an untouched fork. 308/308 tests in 31 files; typecheck, lint, build and
git diff --check pass. An isolated source copy with dependencies and scripts
but no bench-out also builds (299 kB JS, 110 kB gzip).

**Latency and limitations.** New `scripts/frozen-player-latency.ts` measures
the browser-facing player's full decision in Node v24.16.0, using five warmup
and 50 measured games on the historical timing schedule. 15,776 decisions,
52 triggers, four changes, triggered p95 2.132 ms, max 3.376 ms; observation,
legal mask, gate and search included, live step/render excluded. Artifact:
`bench-out/2026-12-06-policy/browser-player-node-integration.json`. The
normal app records bounded User Timing `lookahead-triggered` measures for
browser inspection. Integrated real-browser check blocked: local Chrome
headless crashpad socket setsockopt returned Operation not permitted;
Vite preview bind 127.0.0.1:4173 returned listen EPERM. No new integrated
Chrome p95 or visual rendering claim. Historical standalone HeadlessChrome
158 seed-7/11 p95 1.1/1.2 ms (52/64 triggers) remains the only actual browser
measurement; it excludes rendering and passed the 16.7 ms gate.

**Decision and lesson.** Implemented optional frozen watch player with
validated dynamics, unchanged default trainer and separate policy ownership.
Browser UI rendering and integrated latency remain outstanding on an
enabled host; inspect performance.getEntriesByName('lookahead-triggered')
after watching several complete games. Retire disagreement-trained variant;
no further DAgger or DQN runs needed for this integration. Archived
trajectory hashes protect against a shared-code refactor making both
reference and production agree on the same wrong behavior.

## 2026-12-06 — Three custom tuning slots and exploration reset

**Hypothesis:** saving the editable Tuning-tab parameters separately from
learned policy state permits repeatable tuning changes without losing weights,
and resetting epsilon to the configured starting value (rather than its
decayed live value) makes a new training session predictable.

**Change:** three independent browser-local slots under Configuration →
Tuning, each with Save/Overwrite and Load. Slots store reward configuration,
alpha, gamma, starting epsilon, epsilon decay, and heatmap rates; they do not
store weights, algorithm selection, maze, or runtime settings. Loading pauses
training, applies the saved tuning, and preserves weights. Corrupt storage
is ignored; failed persistence is reported as session-only. The starting
epsilon is tracked separately from the live learner's decaying epsilon,
updated upon explicit edits or loading a slot, initialized to the algorithm
default (linear 0.3, tabular 0.5), and restored by Reset and Reset Q. Algorithm
changes restore their respective starting defaults. No training defaults
changed.

**Validation:** added App regression tests for three slots, independent
overwrite, reload persistence, saving the starting rather than decayed
epsilon, and Reset restoring custom/default epsilon without changing
weights. Initial lint flagged callback declaration ordering; moving the
handler after its stable render callback resolved it. Full suite 310 tests
in 31 files passed; typecheck, lint, production build and git diff --check
passed. Real-browser visual verification was not performed. No learning
experiment or win-rate claim.

**Decision / lesson:** keep slots scoped to tunable parameters, not policy
snapshots. Distinguish an exploration schedule's initial parameter from
its mutable runtime state.

### 2026-12-06 — Optional native TensorFlow headless CNN backend

**Hypothesis:** native CUDA may increase CNN throughput at identical replay,
batch and update settings; it need not alter the browser or linear learner.
Added a Node-only adapter in scripts/tensor-backend.ts and explicit
native-gpu/native-cpu selections in scripts/cnn-bench.ts. Optional native
packages are loaded only on request, checked for a shared TensorFlow engine,
correct device/package, and a matrix multiplication smoke before model
construction. Node 23+ is rejected for native 4.22; no CPU fallback on a
GPU request. Existing default CPU and WASM paths remain unchanged.
Summary and console record the requested backend separately from the
registered backend. README documents installation and invocation.

**Validation:** user terminal confirmed Node 22.23.5, RTX 3090 with 21799 MB
available and successful native matrix multiplication (TF32 enabled).
Node 24 previously failed on removed util.isNullOrUndefined. Agent sandbox
with Node 22 loads the native package and shares the learner engine, but
CUDA_ERROR_NO_DEVICE (/dev/nvidia0 absent) correctly aborts. Duplicate
TFJS kernel registration warnings precede the device check under vite-node.
CPU smoke: 32 steps, batch 16, update every 16, warmup 16, two updates,
23.5 steps/sec (bench-out/native-adapter-cpu-smoke/summary.json).
This tiny smoke is not a throughput comparison. Native CPU package not
installed or tested. Typecheck, lint, build, full 310-test suite passed.
No native CNN learning or CUDA throughput measurement yet.

**Decision / lesson:** expose native acceleration as opt-in research tooling,
not a new learning default. Verify a real GPU rather than trusting the
generic tensorflow backend label. Compare matched training budgets on
the user's GPU-enabled terminal before choosing a faster research runtime.

### 2026-12-08 — Native CUDA training confirmed on user host

The completed user-host GPU benchmark at bench-out/gpu-7-clock/summary.json
confirms native TensorFlow CNN training, not just matrix multiplication.
Seed 7, 45.013 seconds, batch 16, replay 50000, target sync 2000, curriculum
0.9, warmup/update interval 16: 27344 steps, 1709 updates, 607.47 steps/s,
37.97 updates/s, 668 completed episodes, zero training wins, no evaluation.
The earlier seed-7 CPU reproduction (bench-out/dec06-reproduction/cnn-7-clock/
summary.json) recorded 2448 steps, 153 updates, 54.33 steps/s in 45.055 s.
Observed throughput ratio 11.18x, but the CPU used batch 8, replay 512,
target sync 64, curriculum 0 and warmup 8. Therefore this is not a matched
hardware-only comparison. No policy quality improvement established.
Decision: GPU runtime viable for further CNN research; keep linear default.
Next: matched CPU/CUDA throughput and independent full-board evaluation.

### 2026-12-08 — Million-step native GPU CNN gate failed

Hypothesis: sufficient CUDA training experience would produce a useful
full-board CNN policy. Inspected completed user-host seed-7 run
bench-out/gpu-7-1m/summary.json, evals.csv and online.f32.
Configuration: 1M steps, batch/warmup/update interval 16, replay 50000,
target sync 2000, gamma .997, learning rate .001, curriculum .9.
Training took 1847.279 s (541.34 steps/s), total including evaluation
1905.418 s; 62500 updates, 12728 completed episodes, zero training wins.
Greedy evaluation: zero wins across four panels of 100 full-board games.
Mean score 112.06; best remaining-pellet count 184. Final loss 5.9671.
No new code or tuning promotion. GPU throughput is validated, but policy
quality failed. Do not blindly extend the same configuration; investigate
reward scale, action distribution, replay/target dynamics, and curriculum
effects using short diagnostic runs before another long training budget.
Linear remains the default and corrected lookahead remains the optional
frozen watch player. A single seed does not rule out all CNN architectures.

### 2026-12-08 — CNN checkpoint diagnostic and actual tensor update fixture

Hypothesis: the failed million-step model may have a broken update path or
a curriculum-specific policy collapse. Added read-only scripts/cnn-diagnose.ts
and an actual tensor update regression to src/rl/cnnDqn.test.ts. Loaded the
235540 finite checkpoint parameters into the same model on CPU; 12 new seeds
5000000..5000011 each for initialized, trained and random legal policies,
full and depleted boards. Raw per-game traces (aggregate episode metrics),
Q ranges, rewards, action counts and visitation heatmaps:
bench-out/gpu-7-1m/diagnostic-cpu.json. No checkpoint modifications.
Full board trained: 5.5 pellets/game, 95.39% reversals/revisits, 11 aggregate
visited tiles; initial 8 pellets, 94.64% reversals, random 16.67 pellets,
41.18% reversals. Depleted trained 20.92 pellets/game, 43.57% reversals;
initial/random both zero pellets. All groups zero wins.
Full-board trained legal Q range 180.64..215.91, mean 196.49 despite
negative observed mean reward -2.1785; depleted range 22.96..1041.77.
This is consistent with optimistic bootstrapping but not a proof of divergence.
Source audit: encoder omits last action (reward depends on it), ghost headings,
release/phase timing and edible countdown; partial observability is verified,
causal impact not yet isolated. Target sync interval counts updates, not
environment steps (2000 updates = 32000 steps at interval 16).
Actual tensor fixture predicted loss 5.5, observed 5.5, online chosen bias
1 -> 1.00100005, target unchanged until sync, sync passed. Same fixture
included in diagnostic CLI for backend parity on user host. CPU only here
because /dev/nvidia0 absent. 311 tests, typecheck, lint and build passed.
Decision: no architecture change or default promotion. First isolate curriculum
using identical full-board vs .9 training budgets and track intermediate
progress; separately evaluate prior-action representation and reward scale.
Historical replay/gradient statistics were not saved and cannot be recovered.

### 2026-12-08 — Native GPU checkpoint diagnostic parity

Hypothesis: native CUDA numerical behavior could explain the CNN collapse.
Compared user-host diagnostic-native-gpu.json to diagnostic-cpu.json in
bench-out/gpu-7-1m using the same checkpoint and 72 evaluation games per
backend. Fixture output identical (loss 5.5, online update, isolated target,
subsequent sync). Every recorded non-Q/gap field matched across all six
policy/board groups, including episode outcomes, action counts and visitation
heatmaps. Maximum absolute difference among aggregate Q statistics was
2.861e-5; aggregate gap statistics 1.221e-4. No behavioral discrepancy found.
Limitation: checkpoint inference and one controlled update are not parity
of complete training trajectories or replay handling. Decision: proceed to
matched curriculum screen, no backend or architecture change. Lesson: isolate
backend correctness from training-distribution effects before changing models.

### 2026-12-08 — CNN curriculum screen (native GPU)

Hypothesis: 90% depleted-board starts produce a training distribution poorly
matched to full-board play. User-host fresh seed-7 runs, 100000 steps each,
6250 updates, batch/warmup/trainEvery 16, replay 50000, target sync 2000,
gamma .997, learning rate .001, initial epsilon .3, decay .9995, floor .05.
Only configured treatment: curriculum .9 versus 0. Four existing evaluation
panels, 50 games each. Artifacts bench-out/cnn-curriculum-{0.9,0}/summary.json
and evals.csv. Mean score 234.00 versus 674.61 (+188.3%), improvements on all
four panels; best remaining pellets 254 versus 165. Both 0/200 eval wins
and zero training wins. Training throughput 165.81 versus 529.22 steps/s;
reason for runtime discrepancy unknown. Episode-based exploration decayed
further with curriculum (.10740 versus .16921); shared RNG stream also means
training game seeds differ after curriculum draws. These are limitations on
causal attribution. No weights saved in either run, so reversal diagnostics
unavailable. Decision: set isolated CNN bench curriculum default to 0 based
on higher eval score, not a claim of improved win rate; linear GUI/headless
and environment defaults unchanged. Confirm on additional seeds with saved
weights and intermediate budgets before a longer run. Lesson: match the
training distribution to deployment and distinguish score from actual wins.

### 2026-12-08 — Independent seed-11 curriculum replication

Hypothesis: zero curriculum score gain reproduces on another training seed
and is accompanied by better full-board navigation. Same 100k-step GPU
configuration as seed 7 except seed 11, saveWeights=1. Both 6250 updates,
zero train wins and 0/200 eval wins. Mean score .9: 237.09; zero: 1322.17.
All four panels improved again. Combined seed-7/11 mean 235.54 vs 998.39.
Saved checkpoints in bench-out/cnn-curriculum-seed11-{0.9,0}/online.f32.
Ran CPU checkpoint diagnostics on both (same 12 development seeds per
policy/board); tensor update fixture passed both. Full-board trained
pellets/game 26 vs 89.42, reversal 41.44% vs 13.15%, revisits 47.65% vs
19.39%, aggregate tiles 26 vs 113. Depleted-board pellets/game 8.33 vs 0;
zero curriculum did not learn to generalize to this distinct start state.
End exploration .08912 vs .15341, shared RNG caveat remains. Training rates
321.91 vs 599.45 steps/s, cause not isolated. Decision: retain zero CNN
curriculum default; next evaluate fresh full-board models at intermediate
step budgets; no architecture or production linear changes. Lesson: score
and behavior gains can replicate without a single win; qualify on win rate.

### 2026-12-08 — Full-board CNN learning curve through 1M steps

Hypothesis: with curriculum removed, additional training may improve full-board
win rate. User-host native GPU, fresh seed-11 initializations at 250k and 1M
steps, same configuration as 100k zero-curriculum baseline (batch/warmup/interval
16, gamma .997, LR .001, replay 50k, target sync 2000 updates, epsilon .3/.9995/.05).
Four existing 50-game panels; checkpoints saved under
bench-out/cnn-full-seed11-{250000,1000000}. Mean eval scores across budgets
100k/250k/1M: 1322.17/1027.33/1881.97. All zero training and eval wins.
Best remaining pellets 178/190/146; both newly trained models reached epsilon
floor. Training rates 570/564 steps/s. CPU checkpoint diagnostics on same 12
full and 12 depleted seeds per policy: full trained pellets/game 89.42/81.25/132.67,
reversals 13.15/1.20/5.28%, revisits 19.39/1.50/5.87%. Q mean rose
20.66/68.63/408.20; this alone does not establish overestimation because true
long-horizon returns were not measured. Depleted-board performance remained
poor (0/1.92/0 pellets/game). Both tensor update fixtures passed. No evidence
of return to initial full-board reversal collapse, but zero wins after 10x
training budget and substantial score variability. Decision: retain existing
CNN default; prioritize controlled target/reward/observation diagnostics rather
than further scaling training duration. No architecture changes. Lesson:
longer training improves score here but has not met the actual win-rate gate.

### 2026-12-08 — Greedy-return calibration and capture counterfactuals

Hypothesis: longer full-board training produces miscalibrated values around
capture rather than simply insufficient experience; fatal actions may have
better legal alternatives. Read-only CPU diagnostic scripts/cnn-calibrate.ts
loaded the three seed-11 full-board checkpoints (100k/250k/1M), epsilon zero,
classic two ghosts, 1000-step cap, matched new seeds 6000000–6000023.
Backward recursion uses actual step rewards and gamma .997, including terminal
reward; greedy legal action with first-index ties matches CNN act(). Each fatal
state was forked for every legal action with exact RNG and three common sampled
replacement RNG streams, followed by greedy continuation through four moves.
Exact forks reproduced the chosen immediate capture in all 72 cases.

All 72 episodes ended in capture, no timeouts or wins. Initial chosen Q means
18.37/44.19/250.83 versus realized greedy returns 983.07/865.36/1316.59.
Fatal action Q means 21.23/57.53/470.64 versus terminal reward
-40.70/-41.27/-41.16. Terminal bias +61.92/+98.80/+511.79; bias 20+ moves
before termination remains negative. Thus global inflation is not established;
large conditional near-capture errors are. Immediate exact alternatives survived
24/24/19 deaths, four-move greedy exact alternatives 2/18/8, better sampled
four-move survival counts 2/17/7. Exact RNG branches are retrospective only;
three sampled futures and greedy continuations do not establish optimal
survival. Conditioning on realized deaths introduces selection bias, and
realized greedy returns are not ground truth Q*. The six-plane CNN omits
ghost heading, identity, timers, and previous action while the simulator
uses these for transitions/rewards; this is a plausible but unproven cause.

Artifacts: calibration-cpu.json alongside each checkpoint, with full traces,
calibration buckets and per-action counterfactuals. Typecheck and lint passed.
Decision: no production or training default changes. First screen gamma .99
versus .997 at equal 250k steps, seeds 7 and 11, same other hyperparameters,
evaluate on common full-board panels plus calibration and capture metrics.
A shorter effective horizon (~100 versus ~333 moves) is a targeted test, not
a proven improvement; if ineffective, investigate observation aliasing and
terminal-transition sampling separately. Lesson: distinguish calibration
conditional on capture from aggregate Q magnitude and score.

### 2026-12-08 — Gamma screen execution preparation and GPU blocker

Hypothesis unchanged: shortening the CNN discount horizon from .997 to .99
may improve near-capture value calibration and full-board outcomes.
Added scripts/cnn-gamma-screen.sh to launch four fresh matched 250k-step
runs (seeds 7/11 × gamma .997/.99), 16-step training interval, batch/warmup
16, replay 50k, LR .001, target sync 2000, epsilon .3/.9995/.05, no
curriculum, classic two ghosts, four 50-game evaluation panels. Saves
weights/logs and automatically runs the 24-game calibration per checkpoint.
Output directories are preflighted to avoid overwrites.

Native GPU unavailable in agent execution context: nvidia-smi cannot
communicate with driver, /dev/nvidia0 absent, Node 22 native addon
reports CUDA_ERROR_NO_DEVICE and isUsingGpuDevice=false. User-host terminal
access tool also failed. No full learning run started; no default changes.
CPU end-to-end smoke (32 steps per cell, one game per standard eval panel,
24 calibration games per cell) completed all four cells with two updates
each and all calibration artifacts. Shell syntax passed. Artifacts:
bench-out/gamma-smoke-1796766335. This smoke validates plumbing only,
not learning. Next execute on GPU-enabled user host with Node 22:
bash scripts/cnn-gamma-screen.sh

### 2026-12-09 — Matched CNN gamma screen result

User-host native GPU completed all four seed 7/11 × .997/.99 cells,
250k steps and 15625 updates each, unchanged runner configuration.
800 standard evaluation games and 96 CPU calibration games completed.
Mean score .997 -> .99: seed 7 1261.75 -> 2088.49, seed 11
1270.49 -> 1630.23; pooled 1266.12 -> 1859.36 (+46.85%).
All eight paired panel means improved; all cells zero wins in training
and evaluation. Mean terminal conditional Q-G: 120.47/124.99 at .997
versus 103.51/93.03 at .99 (seed 7/11). All 96 calibration games captured.
Four-move exact alternatives 10/0 -> 12/5; sampled better alternatives
7/1 -> 11/2. Initial Q remained materially below realized return.
Discount-specific returns are not directly comparable at nonterminal
states; terminal reward comparison is discount-independent. Final epsilon
varied with episode count despite matched decay configuration. Fresh
seed-11 .997 repeat differs from prior 250k score 1027.33, indicating
run variability; two seeds are not sufficient for a strong generalization
claim. Artifacts bench-out/2026-12-08-cnn-gamma.

Decision: adopt .99 as experimental CNN default in shared CNN_DQN_DEFAULTS
(score improvement on both seeds), not the production linear learner.
No CNN promotion: zero full-board wins. Next isolate observation aliasing
with matched baseline versus heading/timer/previous-action features or
first quantify aliasing on saved traces; avoid another blind long run.

### 2026-12-09 — Natural CNN observation alias audit

Hypothesis: distinct reachable simulator states with identical six-plane CNN
observations have different action outcomes, making the current representation
insufficient for predicting dynamics. Added read-only scripts/cnn-alias-audit.ts.
CPU inference of seed 7/11 gamma .99 250k checkpoints; 24 new seeds each
(7000000–7000023), greedy policy, classic two ghosts. Group by SHA-256 of
encoded tensor bytes, first representative and first later visit differing
in a tracked non-step hidden field per group. Compare every legal action
with eight shared planner-owned RNG seeds, initial reward/next observation/
capture and four-move capture using greedy continuation. No training.

Seed 7/11 visits 3575/3455, unique 2045/2062, repeated 1530/1393.
Pairs 66/33; next-observation divergence 37/23; immediate reward 0/5;
immediate capture 0/4; four-move capture 0/6; sampled four-move risk gap
>=.5 in 0/3; greedy-action capture divergence 0/3. All six capture-divergent
pairs from one game (7000011), heading and identity/position and step
differed together. Example steps 178/188, up action 0/8 vs 8/8 four-move
captures; step 176/190 another reversed 8/8 vs 0/8. These are sampled
counterfactuals, not independent population estimates. Heading difference
34/15, identity-indexed position difference 59/27 (includes hidden ghost
positions, not exclusively identity swaps), timers 2/0, previous action 0/1.
First-pair selection is not exhaustive, phase timer untracked, no causal
separation of fields, no frequency estimate from clustered pairs.
Artifacts alias-audit-cpu.json in both gamma .99 directories.
Typecheck and lint passed. Initial run interrupted to add cache and fix
typed output/previous-action metadata; final run completed both cells.

Decision: sufficient evidence to test an opt-in expanded encoder, prioritize
identity-conditioned ghost heading/location, with previous action and timers
as separate ablation if needed. Use .99 matched 250k baseline and preserve
six-plane checkpoint compatibility; no architecture/default change today.
Lesson: identical tensors can hide consequential dynamics; quantify outcome
ambiguity before adding channels, and distinguish clustered examples from
population risk.

### 2026-12-09 — CNN heading default and optional ghost identity

Hypothesis: shared headings provide a useful motion cue while leaving the
policy invariant to ghost identity. Per-ID observations may improve play
further in the classic two-ghost task. The natural alias audit found
ambiguous capture outcomes but did not isolate heading from identity.

Added three selectable CNN layouts. Legacy retains the original six planes.
Heading, the default, adds four shared one-hot direction planes so overlapping
ghosts can show both headings. Heading-identity adds occupancy and four
direction planes for each of IDs 0 and 1. Inactive ghosts remain masked.
The benchmark saves the layout in checkpoint summaries, and readers use
legacy when the metadata is absent. The gamma reproduction script explicitly
uses legacy. The production app still uses its linear policy.

CPU training/evaluation/calibration smoke passed for all layouts with two
updates each. A copied historical seed-7 checkpoint reproduced its original
calibration JSON byte-for-byte. Typecheck, lint, production build and all
312 tests passed. GPU device access was unavailable in the agent context.
Learning and throughput comparisons remain open. Parameter counts differ
slightly by layout because of the input channels in the first convolution;
a matched-budget study measures the complete representation change.

### 2026-12-09 — Expanded CNN observations regress at 250k steps

Hypothesis: explicit ghost heading improves full-board play at fixed compute,
with identity potentially adding value. Four fresh user-host native GPU runs
used heading and heading-identity at seeds 7 and 11. Both layouts used gamma
.99, 250k steps, 15625 updates per cell, full-board training and shared held-out
evaluation panels. Compare against the saved matching .99 legacy cells.
Verified summaries, weights and all four new CPU calibration replays.

All layouts had 0/400 evaluation wins. Pooled score was 1859.36 legacy,
528.12 heading, and 668.04 heading-identity. Both expanded layouts scored below
legacy on both training seeds. Identity increased score relative to heading
on seed 11 and reduced it on seed 7. Calibration showed 96/96 captures in the
expanded models and different failure modes. Seed 7 heading died after about
67 moves with low revisits. Seed 7 heading-identity lasted about 206 moves
with 66% revisits, and seed 11 heading had 60% reversals. A longer episode
or better terminal value calibration can coexist with poorer pellet coverage.

The legacy control is historical, and the experiment compares the complete
encoder changes, including differing first-layer widths and initial weights.
Episode-based epsilon schedules also yielded different final epsilon. Two
training seeds limit generalization. Decision: retain legacy as the measured
CNN control and keep the GUI heading baseline and identity option available
for experiments. No promotion or longer runs for the expanded encoders on
this evidence. Any follow-up should use fresh controls and log early learning
and reversal rates before another long training comparison.

### 2026-12-09 — CNN reward preset screen setup

Hypothesis: the default reward can favor behavior that scores without
clearing the board. The screen tests all four existing GUI presets and two
single-change CNN candidates. Less-ghost-bonus sets the ghost combo base to
zero to test whether ghost chasing competes with pellet coverage.
Capture-penalty-120 changes the default −50 capture penalty to −120 to test
whether a stronger terminal signal improves capture avoidance.

The CNN bench now accepts and records training presets and evaluates each
policy with the same default scoring. The runner uses fresh six-plane CNNs,
gamma .99, 100k steps, 6250 updates at the specified cadence, seeds 7 and 11,
the classic full board with two ghosts, and 200 greedy evals per checkpoint.
Policy-dependent episode counts can change epsilon trajectories even with
matched decay settings. Rank using wins and remaining pellets, with
capture, timeout and reversal diagnostics. Reserve a fresh panel and
additional training seeds for confirmation of a candidate before promotion.

The six-preset CPU smoke completed all 12 cells with 16 steps and one
update each. The staged CPU quick run completed seven jobs through
confirmation. Its result file is bench-out/cnn-rewards-quick.umpcrb/result.json.
The Node 22 GPU smoke was attempted and stopped on CUDA_ERROR_NO_DEVICE
with /dev/nvidia0 absent. No GPU learning results from the new sweep exist.

The staged runner screens 24 configurations, advances three candidates
with the default into a longer stage, then gives the strongest candidate
and the default fresh confirmation seeds. Runtime is at least 30 minutes
in GPU smoke mode or eight hours in overnight mode when runs succeed.
Extra matched pairs are recorded separately when fixed stages finish before
the minimum. See README for commands and budgets.

The overnight reward sweep now accepts PAC_CNN_WORKERS=2. Two independent
child processes can share one GPU, with a barrier before every stage ranking
and between extra matched pairs. The eight-hour minimum is preserved.
The parallel CPU quick run completed seven jobs across all three stages
with overlapping starts (bench-out/cnn-rewards-quick.mSvz6y).
GPU speedup remains unverified.

The host-side two-job RTX 3090 smoke passed. Both jobs reached 25k steps
and 1,562 updates each. Combined throughput was about 875 steps/s from
first native startup log to last summary write, versus about 641 steps/s
in the earlier single-job progress log. The comparison is approximate.
Use two workers for the next overnight sweep if the GPU is available.
Long-run memory headroom and throughput remain unmeasured at this budget.

### 2026-12-09 — Overnight reward sweep improves coverage without a clear

The two-worker RTX 3090 sweep completed all stages and 35 additional pairs
in 480.75 minutes. The 24-arm screen and four-arm shortlist both selected
ghost-hunting. All 136 run summaries matched step and update budgets and
accounted for every evaluation outcome. Total 23.8M training steps and
22,400 evaluation games, with zero clears. Results are in
bench-out/cnn-rewards-overnight.99Imwy.

At 1M steps on held-out training seeds 37/43/53 and a fresh common game
panel, ghost-hunting reduced mean pellets left from 161.70 to 116.37 and
reversal rate from 10.79% to 3.84%. It beat the default on pellets for all
three training seeds. The 100k extra pairs confirmed the direction on
average with 24 wins, one tie, and 10 losses by mean pellets across seed
pairs. These are coverage comparisons. All 1,200 one-million-step
evaluation games ended in capture. The preset changed multiple reward
terms and the result does not identify which term caused the gain.

Decision: use ghost-hunting as the reference for a CNN capture diagnostic.
Keep it as a research preset and require full-board wins before promotion.

### 2026-12-09 — Interaction-aware CNN sweep

Replaced one-factor-at-a-time screening for the next experiment with an
opt-in 256-row, two-level fractional factorial. It estimates 17 main
effects and 136 two-factor contrasts without aliasing those terms with one
another. Higher-order aliasing remains. Both default and ghost-hunting run
as controls. The 32k screen uses two seeds and common evaluation, then
nominates the best observed row and a joint additive-plus-pairwise
proposal for a fresh 500k shortlist. The top candidate faces ghost-hunting
at 1M on fresh seeds and panels. Per-step survival and step penalty combine
into one factor. Observation layout, curriculum and warm-up stay fixed.
The sparsely triggered win bonus and intermediate factor levels are
deferred. Effects can change with training budget.

A synthetic fixture recovered known main and interaction effects and the
joint optimum. The two-worker factorial-quick CPU run completed ten screen,
four shortlist and two confirmation jobs (bench-out/cnn-rewards-factorial-quick.DW9Z0a).
Lint and diff checks passed. The full GPU sweep has not run here because
the agent context lacks the CUDA device.

### 2026-12-09 — Focused 50k factorial screen

The first factorial pass now crosses pellet reward, ghost-eating reward,
pellet escalation, discount and learning rate. The overnight result made
ghost-hunting the strongest coverage control and pointed to escalation as
the strongest isolated reward change. Hold the other reward terms at
ghost-hunting for factorial rows and include both original controls.
Compare 32 combinations plus the controls on two seeds at 50k steps rather
than screening 256 combinations at 32k. Retain the independent 500k
shortlist and 1M confirmation at the original three seeds per arm.
This spends 3.4M training steps on the screen and 15.4M total. If the
model picks the observed winner, the observed runner-up fills the other
shortlist slot. The fine-tuning pass can then center on the measured
interactions and candidate rather than preselecting more factors.

The design check recovered known interaction and joint optimum values
across all 32 rows. The full GPU experiment remains pending.
The reduced two-worker CPU flow completed all 16 jobs and wrote the
rankings and final result (bench-out/cnn-rewards-factorial-quick.Cv5o9Z).
Syntax, lint and diff checks passed.

### 2026-12-10 — Factorial confirmation and the last move before capture

The focused GPU sweep described as pending above completed in 308.19 minutes
(`bench-out/cnn-rewards-factorial.NioQMV`). Its hypothesis was that screening
reward interactions would identify a joint setting that improved held-out
coverage. Factor-007 beat ghost-hunting at 50k and 500k, then left 17.21 more
pellets at 1M on fresh seeds and panels. Seed 43 accounted for 89% of the
regression. Neither arm cleared a board in 600 confirmation games. The
largest pairwise contrasts at 50k involved ghost reward and gamma, and
pellet reward and learning rate. The former changed the direction of the
discount effect, while the latter changed the size of the learning-rate gain.
These are screen-budget effects. The shortlist reversal is evidence against
using this short-run ranking to promote a reward setting. The evaluation
cannot separate the effects of training length and the new seeds.

We tested whether captures were commonly triggered by earlier choices with
no short safe continuation. We replayed the three ghost-hunting 1M checkpoints
from each run, with five games from each original confirmation panel. The
recorded-state simulator tested all legal first moves and searched alternatives
to four ticks. All 120 captures had a safe immediate move and a four-tick
continuation. All 840 earlier chosen moves in the final eight-tick windows
also allowed a four-tick continuation. The nearest active, non-edible ghost
was within two Manhattan tiles in every final decision. Capture locations
clustered within checkpoints, but differed across checkpoints. Total replay
cost was 33,985 simulator steps and 11.26 seconds. See `test_history.md` for
the seed and location tables and `bench-out/2026-12-10-cnn-capture/replays.json`
for the exact decisions, weights hashes and alternatives.

The replay supports testing an immediate collision target before adding
corridor features. It shows what was possible with the recorded simulator
state. A short legal escape does not imply the CNN would follow it or
finish the board. The transferable lesson is to check whether a legal
alternative exists at the point of failure before spending training budget
on a hypothesized long-horizon cause.

### 2026-12-10 — One-step collision examples fail the matched screen

The replay finding led to a testable hypothesis. Adding terminal examples for
unchosen legal moves that collide immediately should improve wins or lower
pellets left by at least five on average, with gains on at least two of three
fresh training seeds and no net loss of wins. The benchmark-only candidate
probed exact-state forks within two Manhattan tiles of an out-of-box ghost.
Both arms were trained from scratch for 25,000 live steps using the ghost-hunting
reward and legacy observation. Both learned at the same cadence, with 1,531
updates per seed. Only the candidate used probe outcomes, and evaluation
used the same greedy policy in both arms.

Native CPU training worked with the installed TensorFlow.js GPU package after
verifying that it used CPU kernels. CUDA was unavailable. The native preflight
produced 35 additional capture transitions in 2,048 live steps. The first
screen launch was stopped after discovering an initial-epsilon mismatch with
the reference runner. The corrected launch matched epsilon .3 in both arms.
No results from the interrupted launch were analyzed. The run plan, launcher,
backend settings and code hashes are under `bench-out/2026-12-10-cnn-capture`.
Typecheck, changed-script lint, the production build and all 313 tests passed.

Observed: the screen finished in 193 seconds. Across 180 games per arm, both
had zero clears and 180 captures. Control and candidate left 226.93 and 234.04
pellets, respectively. The candidate improved one seed and regressed on two
despite receiving 3,522 additional examples from 6,597 simulator probes.
Mean episode length fell from 97.79 to 95.66 ticks. See `test_history.md`
for per-seed results, simulator steps and timing.

Interpretation and decision: the extra terminal samples did not improve
coverage or survival at this budget. The replay diagnosis still shows that
the immediate move was avoidable. It does not show that the six-plane
encoder makes the safe move distinguishable, or that ordinary replay will
give the added labels enough influence. Stop this candidate at the screen
and leave defaults unchanged. An actionable local failure can justify a
targeted test without guaranteeing that the learner can represent the fix.

### 2026-12-12 — Natural-endgame CNN experiment prepared

The December reward runs ranked policies on pellet coverage at a single
training checkpoint. Both factorial finalists went 0/600, and the strongest
overnight ghost-hunting game still had 57 pellets left. Those measurements
say little about whether the CNN can finish a board after reaching the final
pellets. The earlier 90% curriculum used artificially thinned boards from
spawn and measured full-board transfer only. Its regression does not measure
finishing skill on natural states.

Hypothesis: a 20% chance of starting a training episode at a real late-game
position will raise held-out 10-pellet clear rate by at least five percentage
points over the trailing five checkpoints, with a gain on at least two of
three seeds and no pooled full-board win-rate regression. The candidate uses
a separate RNG for selecting starts, split equally between states with 30 and
10 pellets left. The other episodes start from the full board. The matched
control uses full-board starts throughout. Both train the same six-plane
ghost-hunting CNN from scratch with the same live-step and update budget.
Teacher moves reconstruct the starting state and are excluded from replay.
Reward settings, exploration schedule and greedy evaluation match across arms.

The frozen lookahead player generates the first live 30- or 10-pellet state
in each accepted seed. The benchmark reconstructs each position from its
seed and legal action prefix, preserving ghost state, elapsed time, power
timers and pellet layout. Separate nonoverlapping seed ranges supply the
training and evaluation cases. The screen has 40 cases in each of its four
groups. Its teacher finished 38/40 of the held-out 10-pellet panel and
34/40 of the 30-pellet panel. These are teacher-reachable positions, so report
full-board reach at 30 and 10 and full-board clears independently. The
fixture generation checks produced both banks before CNN training.

Screen seeds 89/97/139 each get 250k steps per arm, evaluated every 25k on
the same within-stage panels. Fresh full-board panels start at 55M and 56M,
with 30 games each. Every checkpoint writes per-game scores, outcomes and
remaining pellets. The report averages across games, then rolls the metrics
over trailing five checkpoints. Repeated panels control matchup difficulty
and are not independent new draws. The primary comparison uses the final
five checkpoints. Remaining pellets and clear rate from 30 are secondary.
Both arms report training, fixture generation, prefix replay and evaluation
costs separately.

Only a passing screen advances to 500k steps on seeds 149/151/157, with
50k-step evaluations and disjoint fixture and full-board panels. Keep
defaults until the endgame effect holds and full-board clear rate improves
in aggregate and on at least two confirmation seeds. The long runs are
prepared and have not been launched.

Run from the repo root with Node 22 and the native GPU backend available:

```sh
nvm use 22 && node scripts/cnn-endgame-experiment.mjs screen bench-out/cnn-endgame-screen
```

If the screen report has `passesEndgameGate: true`, run confirmation:

```sh
node scripts/cnn-endgame-experiment.mjs confirm bench-out/cnn-endgame-confirm bench-out/cnn-endgame-screen
```

On the RTX 3090 with two concurrent jobs, allow approximately 35–45 minutes
for the screen and 65–80 minutes for confirmation.

The runner saves the exact jobs, environment, source hashes and seeds in
`plan.json`; it saves checkpoint and rolling results in `report.json` and
per-arm logs and weights in each cell. The native CPU smoke completed both
320-step arms in 20.55 seconds, each with 10 checkpoints and six rolling
windows. All 313 tests, typecheck and changed-script lint passed. Smoke output
is in `bench-out/2026-12-12-cnn-endgame-ready` and full fixture checks are in
`bench-out/2026-12-12-cnn-endgame-fixture-check`. These output directories
are gitignored. The smoke establishes runner and metric behavior only.
A paired control smoke with periodic evaluations disabled produced byte-identical
final weights and full-board CSV. The checkpoint instrumentation preserved the
training trajectory for that seed.

### 2026-12-12 — Endgame launcher fails fast on unsupported Node

The first GPU launch used Node 24.16.0. The control log confirmed the native
TensorFlow.js adapter rejected that runtime before training. Fixture generation
had already run, leaving an output directory without a report. The subsequent
confirmation therefore stopped when it tried to open the missing report.

The launcher now checks the Node version before creating output for a native
job. It also explains how to proceed when a screen report is missing, the
screen failed its gate, or the output path already exists. The failed run's
files were preserved. Validation reproduced the Node 24 rejection, missing
report and existing-directory cases. Stop early on prerequisites that can be
checked before building a fixture bank.

### Natural-endgame GPU screen misses the confirmation gate

The Node 22 run completed in 40m 53s. The late-start arm recorded
10-pellet clears on all three training seeds, but its trailing-five
clear-rate gain was 3.17 points against a five-point requirement. Seed 97
accounted for 16 of the 19 clears and declined from 7/40 at the 150k
checkpoint to 1/40 at 250k. Both arms failed to reach 30 pellets from
full boards across all ten checkpoints. See the seed table in
`test_history.md` and `bench-out/cnn-endgame-screen-node22/report.json`.

The observed result suggests that adding endgame experience helps the CNN
finish some reachable positions, but leaves both finishing and natural
endgame access weak. Twenty percent of episode starts used 37% of actual
training steps, so the treatment already supplied substantial late-game
experience at this budget. Keep the gate and defaults. The distinct
failure modes are now measurable, and the rolling average avoids promoting
a single checkpoint such as the 150k seed-97 peak.

### CNN endgame test with successful teacher finishes

The natural-endgame screen improved held-out finishing on all three seeds,
but only 14 of 1,709 training episodes that started in the endgame cleared
the board. The next test asks whether the CNN needs more successful
finishing experience. Hypothesis: adding successful teacher finishes raises
held-out 10-pellet clears by at least five percentage points on the trailing
five checkpoints, improves at least two of three seeds, and preserves the
pooled full-board clear rate. Falling short of that gate stops the screen.

Both arms use the previous 20% natural late-start curriculum, with equal
sampling of 10- and 30-pellet groups. The control plays every start on its
own. In the teacher arm, half of eligible late starts follow a verified
successful continuation. The learner receives ordinary simulator transitions
through replay. Teacher actions count toward the same training budget.
Only training fixtures carry continuations. Neither arm uses the teacher
during evaluation. The curriculum dosage is matched by start probability.
Track the realized number of late-start steps, demonstration steps and
teacher clears because the lengths of those episodes can differ.

The screen uses fresh seeds 163/167/173, 250k steps per arm, checkpoints
every 25k, fixture bank starting at 61M, and fresh full-board panels at
63M/64M. Use the same trailing-five aggregation and outcome accounting
as before. The fixture preflight generated 33 successful continuations
for 30-pellet training states and 40 for 10-pellet training states.
The teacher cleared 32/40 and 39/40 of the separate evaluation starts.
The full screen is prepared. Estimated duration is 40–50 minutes on the
RTX 3090 with two concurrent jobs. The runner writes its plan and source
fingerprints before training.

```sh
nvm use 22 && node scripts/cnn-endgame-experiment.mjs demo-screen bench-out/cnn-endgame-demo-screen
```

The native CPU smoke completed in 18.57 seconds with ten checkpoints per
arm. The teacher arm replayed six successful finishes over 434 steps.
The control played all of its episodes itself. Typecheck, changed-script
lint, diff checks and all 313 tests passed. The full fixture and smoke
artifacts are in `bench-out/cnn-endgame-demo-fixtures` and
`bench-out/cnn-endgame-demo-smoke-validated` (gitignored).

### Teacher-finish screen passes and overnight confirmation is ready

The completed demonstration screen cleared 17/600 control and 116/600
teacher-trained 10-pellet evaluations in the trailing-five window, a
16.5-point gain. All three seed pairs improved. The 30-pellet panel moved
from 0/600 to 12/600. Neither arm reached 30 pellets from a full board.
The screen took 38m 50s. The results show better finishing on the panel
with the teacher absent and leave full-board transfer unproven.

The overnight confirmation keeps the training intervention fixed and uses
six independent training seed pairs (179/181/191/193/197/199), 1M live
steps per arm/seed, and 20 checkpoints at 50k intervals. The fixture
bank begins at 65M and the new full-board panels at 67M and 68M use 50
games each. Compare the trailing-five window at 500k descriptively
and use the trailing five checkpoints at 1M for the gate. Require a
five-point mean 10-pellet gain, gains on at least four seeds and no
pooled full-board clear-rate regression. Promotion additionally requires
a net full-board clear-rate gain and gains on at least four seeds.
This tests persistence as well as replication. A gain only at 500k
will not pass the planned 1M gate.

The confirmation launcher accepted the actual passing teacher screen,
rejected the incompatible earlier screen, and preserved occupied output
paths. The independent full-size fixture bank was generated for preflight.
The GPU confirmation itself is ready. Based on the screen's training and
evaluation timings, allow approximately 4.5–5.5 hours on the RTX 3090.

```sh
nvm use 22 && node scripts/cnn-endgame-experiment.mjs demo-confirm bench-out/cnn-endgame-demo-confirm-overnight bench-out/cnn-endgame-demo-screen
```

### 2026-12-13 — CNN transfer diagnosis preregistered

The demonstration overnight report passed the endgame gate and failed the
promotion gate. Test whether the 1M checkpoints lose the finishing gain as
the handoff moves earlier. The no-training test uses the first 40 distinct
teacher-cleared games at seeds starting at 69M. Both arms take over the
same exact states at 150, 100, 60, 30 and 10 pellets. Measure eventual
clears, arrival at the next threshold, pellets left and simulator steps.
Compare the 12 final checkpoints by paired training seed. Conditioning on
teacher-cleared games makes this a solvable-position diagnostic. It does
not estimate full-board win rate. Estimated time is 2–5 minutes on WASM.

Before seeing the result, use the following decision rule. If the learner
converts 30-pellet states but rarely gets from 60 to 30, test one extra
60-pellet teacher handoff group at the same total late-start probability.
If conversion is already weak at 30, target that transition before
expanding the curriculum. Do not claim transfer from this diagnostic.

### 2026-12-13 — Endgame gain confirmed; 30-to-10 practice prepared

The overnight run took 5h 5m 28s. The 10-pellet clear-rate gap grew from
+6.92 points at 500k to +8.92 at 1M. Five of six seed pairs improved in
the final trailing window. The 30-pellet clear rate rose from zero to
3.42%. Full-board mean pellets at 1M improved from 169.88 to 156.73,
while no game reached 30 pellets in 12,000 full-board evaluations per
arm across all checkpoints. The endgame gate passed and the promotion
gate failed. Preserve defaults and the distinction between coverage
and full-board conversion.

The frozen-checkpoint handoff ran in 55.53 seconds. It used the same 40
teacher-solvable held-out games per checkpoint. The teacher-trained
checkpoints won 31/240 from 10, 6/240 from 30 and zero from 60, 100 or
150. From 30, they reached 10 only 67/240 times versus 74/240 for
controls. From 60, they reached 30 in 10/240 cases versus 9/240.
The teacher-finish intervention leaves the route to the last 10
pellets weak on these handoffs. Raw outcomes are in
`bench-out/cnn-endgame-demo-confirm-overnight/handoff.json`. The
diagnostic used 255,518 CNN evaluation steps, 32,204 live teacher steps
and 2,395 lookahead branch steps.

The next matched screen tests giving the CNN successful 30-to-10 routes
and then handing it control at 10. Both arms keep the 20% late-start
mix and existing full teacher finishes on half of eligible starts.
On eligible 30-pellet episodes that would otherwise be self-play, the
candidate follows the teacher only until the board reaches 10 pellets.
All actions consume the matched budget and enter ordinary replay.
No evaluation uses the teacher. The fresh seeds are 211/223/227, with
500k steps per arm, evaluations every 50k, a fixture bank at 71M and
full-board panels at 73M and 74M. The prespecified claim is at least a
five-point improvement in reaching 10 from 30 over the last five
checkpoints, with gains on at least two seeds and no pooled decline
in 30-pellet, 10-pellet or full-board clears. Estimated GPU runtime
is 70–85 minutes.

```sh
nvm use 22 && node scripts/cnn-endgame-experiment.mjs bridge-screen bench-out/cnn-endgame-bridge-screen
```

The CPU smoke completed in 15.08 seconds. The candidate replayed two
30-to-10 routes (98 steps) and handed both to the learner. The control
had no route handoffs. The full fixture preflight found 34 eligible
30-to-10 routes in its 40 training positions and verified that the
evaluation groups carry no teacher routes.

### 2026-12-13 — Full-board capture diagnostic preregistered

The 30-to-10 screen missed its gate. Before spending another training
budget, test whether immediate captures are the limiting issue when the
confirmed teacher-finish CNN plays from spawn. Replay 40 fresh full-board
seeds starting at 75M with each of the six saved 1M teacher-arm checkpoints.
Compare greedy play to the same model with an exact-state one-tick oracle.
Only replace a move when it would capture and another legal move survives.
Select the best surviving move under the unchanged CNN. Count actual moves,
probe steps, captures, timeouts, wins, and reach at 100, 60, 30 and 10.
This uses simulator RNG state and is a causal diagnostic of these
interventions. It does not measure the performance of a deployable predictor.

If the oracle produces board clears or makes reaching 30 common across
seeds, prioritize learning collision avoidance on states the CNN visits
from spawn. If it mainly turns captures into timeouts and 30-pellet reach
stays rare, target full-board routing. Estimated runtime is 2–5 minutes
on WASM. The test uses no retraining.

### 30-to-10 screen fails; full-board demonstrations prepared

The 500k screen finished in 1h 17m 59s. The candidate completed 640
training handoffs, but unassisted 30-to-10 reach fell from 33.00% to
20.83% and clears from 30 fell from 8/600 to 1/600 in the final trailing
window. The 10-pellet clear rate rose only from 14.33% to 14.83%.
All three seeds regressed on reach. Full-board mean pellets left
rose from 168.30 to 199.61 with zero clears or 30-pellet reaches in
2,400 evaluations per arm across the run. Retire this variant and keep
the confirmed endgame curriculum as the experimental baseline.

The paired one-tick oracle took 39.38 seconds. In 240 games per arm,
it moved mean pellets left from 151.07 to 80.73 and increased reach
at 60 from 3 to 78 games. It still reached 30 only four times and
cleared no boards. The 9,274 interventions were needed just to test
the frozen policies, so the result does not support deploying the
oracle or expecting a collision predictor to replace full-board
training. Immediate collision avoidance helps coverage. Surviving
longer still leaves substantial routing and finishing work.

The next screen adds complete, successful teacher demonstrations to
5% of full-board starts. Both arms retain the 20% natural late-start
curriculum and the same partial use of successful late-game teacher
finishes. Every demonstration action counts against the training budget
and enters normal replay. Evaluation uses the greedy CNN without teacher
actions. Hold the reward, observation, update cadence and checkpoint
schedule fixed. The change tests whether successful behavior from spawn
supplies useful transitions where the current learner rarely visits.

Use fresh training seeds 229/233/239, 500k steps per arm, evaluations
every 50k, and fresh fixture and full-board seed ranges beginning at
77M and 79M/80M. The falsifiable claim is a five-point absolute gain in
full-board reach at 60 pellets over the final five checkpoints, with
improvements on at least two seeds and no pooled loss of clears from
full boards, 30-pellet states or 10-pellet states. Track reach at 30
and full-board wins separately. Do not promote from coverage alone.
The GPU screen should take roughly 70–85 minutes.

```sh
nvm use 22 && node scripts/cnn-endgame-experiment.mjs full-demo-screen bench-out/cnn-endgame-full-demo-screen
```

The first smoke caught an episode-counter error. After correction,
the native CPU smoke completed in 18.80 seconds, produced ten
checkpoints per arm, and replayed three complete games in 1,423
teacher moves. The full-size fixture preflight found 37 successful
full-game trajectories in the training bank. Typecheck, changed-script
lint, diff checks, and all 313 existing tests passed.

### Full-board demonstration screen interrupted by GPU allocation failure

The seed-229 pair completed all ten checkpoints and 31,219 updates
per arm. Both seed-233 processes failed during TensorFlow's startup
matrix multiply with `CUBLAS_STATUS_ALLOC_FAILED`, before training.
The logs show GPU memory pressure, including allocation failures in
the first pair. Seed 239 did not start. There is no pooled report.

Seed 229's last five checkpoints gave 0/400 full-board reaches at
60 and 0/400 full-board clears in each arm. Control and treatment
left 168.91 and 203.32 pellets on average. Clears starting at 10
fell from 39/200 to 24/200. Clears starting at 30 rose from 0/200
to 4/200. This is a partial result from one seed. Do not run
confirmation or change defaults based on it.

The launcher now supports resuming completed cells under the same
recorded arguments, backend, Node and training-code fingerprints.
The original plan and fixtures are reused. Incomplete logs are
archived and the corresponding jobs restart from their original
seeds. Resume defaults to one worker to reduce GPU memory pressure.
Expect 65–105 minutes for the four remaining jobs on the RTX 3090,
depending on contention. Resume with:

```sh
nvm use 22 && PAC_CNN_WORKERS=1 node scripts/cnn-endgame-experiment.mjs full-demo-screen bench-out/cnn-endgame-full-demo-screen --resume
```

A native CPU interruption smoke preserved the byte-identical finished
checkpoint, archived the interrupted cell, reran only that cell, and
wrote the completed report. The actual GPU run's training-code hashes
matched the saved plan. GPU execution remains on the RTX 3090 host.

### 2026-12-14 — Full-board replay fails; direct teacher supervision prepared

The resumed screen finished all seeds. Full-board reach at 60 and full-board
clears stayed at zero across 2,400 games per arm. The final trailing-five
10-pellet clear rate dropped from 27.00% to 12.33% and regressed on all three
seeds. The 30-pellet gain visible in the first five checkpoints reversed by
500k, with 9/600 treatment clears against 25/600 control. The resumed jobs
took 1h 25m 30s. No confirmation and no default changes. Replay included
505 successful full games, but matching live steps also gave the treatment
fewer late-start transitions. The study cannot separate objective choice
from the change in experience mix.

The next capability screen trains the same six-plane CNN directly on
successful teacher moves using legal-action-masked cross-entropy. The
falsifiable target is at least one unassisted full-board clear in the final
five checkpoints on at least two of three seeds. Track whether clears from
30 and 10 each stay within five points of the frozen DQN reference. Report
the frozen teacher and the six frozen DQN policies on the same applicable
held-out game panels. This compares capabilities with different training
budgets. Held-out agreement with teacher moves helps show whether the CNN
can reproduce teacher choices on teacher-visited states. Full-board play
tests whether that skill survives after the CNN starts making its own moves.

Collect 64 teacher-cleared games starting at seed range 81M and train
seeds 241/251/257 for 2,400 batch-32 updates each. Use eight checkpoints,
one every 300 updates, with 40 full-board games from 83M and 20 held-out
endgame cases per panel from 85M. The experiment uses one GPU process.
Estimate 10–20 minutes on the RTX 3090.

```sh
nvm use 22 && node ./node_modules/vite-node/dist/cli.mjs scripts/cnn-teacher-clone.ts -- screen bench-out/cnn-teacher-clone-screen bench-out/cnn-endgame-demo-confirm-overnight
```

The native CPU smoke collected 649 supervised examples and 43 held-out
teacher decisions, completed eight updates and wrote all eight checkpoints.
Typecheck, lint and 313 existing tests passed. GPU screening is pending.

### Direct teacher supervision reproduces moves but fails closed-loop play

The GPU screen ran in 5m 44s. The six-plane CNN reached 91.8–93.3%
agreement on 463 held-out teacher-visited decisions. Yet every one of
its 960 full-board evaluations ended in capture, and none reached
60 pellets. The same-panel teacher cleared 17/40. The clone's final
rolling clear rates from 30 and 10 were 0% and 5%, below the frozen
DQN reference's 2.5% and 13.33%. The capability and retention gates
both failed. Keep the validated teacher-finish curriculum as the
endgame baseline and make no default changes.

Teacher-state agreement was insufficient to predict game outcomes.
This is consistent with compounded errors on states visited by the
clone. It does not establish whether those states remain recoverable
or which decisions caused the divergence. If the CNN track resumes,
first compare the clone and teacher from exact states at and after
their first disagreement and at capture. Test whether the teacher
can recover before spending another training budget on learner-state
labels. See `test_history.md` and `bench-out/cnn-teacher-clone-screen`.

### Recovery from the supervised clone's own states

Before replaying, fix the question and panel. On 40 fresh full-board
seeds starting at 87M, use each of the three final supervised CNNs.
Compare teacher and clone from the same simulator state just after
the first move where their choices differ, four moves before the
clone's capture, and on the final decision. Omit any nonexistent
or terminal handoffs. The teacher's per-game RNG is advanced by
querying it on the actual clone prefix, while the simulation follows
the clone's moves. Fork the simulator at each handoff and verify
the clone continuation matches the original outcome. The teacher
also plays from spawn on every game seed. Count teacher clears on
all handoffs and on the subset the teacher cleared from spawn.
The hypothesis is that teacher recovery is possible on a material
fraction of early disagreement states and falls closer to capture.
This is a frozen diagnostic, with no training.

The recovery check cleared 26/66 games after a nonfatal first
disagreement, 49/120 with four moves remaining before the clone
capture, and 50/120 from the final pre-capture decision. The original
clones and every matched replay lost. The expected drop in teacher
recovery near capture did not appear in the aggregate. The early
handoff excludes 54 immediately fatal first disagreements, so rates
between handoff times use different case mixes. All teacher branches
survived beyond the respective clone's capture tick. The teacher
cleared 21/40 from spawn and 37/63 of the final-decision cases on
seed/checkpoint pairs where it cleared from spawn.

The clone often entered states the teacher could still solve. That
supports collecting teacher labels on clone-visited states while
the decision is still actionable. It does not show that the CNN
can learn those corrections or that a policy trained on them will
clear full boards. The WASM replay completed in 5.13 seconds, and
script typecheck, lint and diff checks passed. No training or
default changes were made.

### Learner-visited teacher corrections prepared

The teacher rescued 50/120 final decisions after taking over live
simulator states that the supervised clone had visited. Test whether
the clone can learn these corrections instead of supplying more
teacher-only routes. Start both arms from byte-identical final
checkpoints on seeds 241/251/257. Both use legal-action-masked
cross-entropy, 2,400 batch-32 updates and a checkpoint every 300
updates. Control continues training on the original 64 successful
teacher games only.

At the start of each round, the candidate plays 32 fresh seeded games
under its current greedy policy. The teacher labels disagreements on
those actual states, without selecting the rollout action. A simulator
fork verifies that the proposed teacher move avoids immediate capture.
A candidate batch uses 16 teacher-state labels, eight corrections
from the final four moves of captures, and eight other corrections
sampled every fourth move. Empty buckets fall back to teacher-state
labels. The control and candidate use the same teacher-label RNG
stream. Correction rollouts are isolated in seed range 95M and are
never used for evaluation. The runner records rollout and probe steps,
label counts, and which samples actually filled the batches.

Evaluate every checkpoint unassisted on 40 full-board seeds at 91M
and on held-out natural 30- and 10-pellet starts from 93M. Use the last
five checkpoints per seed in the comparison. The hypothesis is a net
gain in full-board clears with gains on at least two of three pairs.
For either endgame panel, a pooled decline versus continued imitation,
the starting clones or the frozen endgame DQN fails the screen. Report
reach at 60 and 30 as diagnostics. Estimated elapsed time is 10–20
minutes on the RTX 3090 with one GPU process.

```sh
nvm use 22 && node ./node_modules/vite-node/dist/cli.mjs scripts/cnn-teacher-clone.ts -- correction-screen bench-out/cnn-teacher-correction-screen bench-out/cnn-endgame-demo-confirm-overnight bench-out/cnn-teacher-clone-screen
```

The native CPU smoke took 9.67 seconds. Both arms took eight updates,
using 256 labels each. The candidate used 64 near-capture, 64 strided
corrections, and 128 teacher-state labels. The control used 256
teacher-state labels. The report included the matched control,
starting clone and frozen DQN guardrails. Script typecheck, lint,
diff checks and 313 existing tests passed. The full GPU screen has
yet to run.

### Learner-state corrections improve 10-pellet clears but fail the screen

The direct correction screen completed in 10m 44s and failed both gates.
Neither arm cleared or reached 60 pellets from spawn across 960
evaluations per arm. Corrections increased survival from 24.95 to
33.39 ticks and increased mean pellets left from 269.32 to 273.20
over the final window. Clears from 10 improved from 9% to 12% against
continued imitation and exceeded both frozen references. Clears from
30 improved from 1/300 to 2/300 against the weak matched control, but
stayed below starting clones (1.67%) and frozen DQN (3.33%). Preserve
defaults. See `test_history.md` for counts, simulator steps and artifacts.

The teacher recovery result showed that the teacher could finish from
states the clone encountered. Training on a single verified safe action
at those states did not reproduce that recovery. The run tested one
supervised objective and mixture. It provides no evidence that adding
more updates to the same objective would close the gap.

### Successful teacher recovery sequences prepared

The near-capture action screen failed to transfer recovery to full-board
play. This screen asks whether actions after the first correction help.
Start from the same three original clone checkpoints (241/251/257).
Both arms take 2,400 masked cross-entropy updates in batches of 32, with
a checkpoint every 300 updates. They refresh learner-visited states on
32 full-board rollouts per round and play those rollouts without the
teacher.

On a captured rollout, when the teacher disagreed with the final clone
move and its alternative survived, fork from that exact decision and
continue the teacher up to a clear, capture or timeout. The first
teacher action is already simulated and its planner RNG has been advanced
by queries along the same clone path. Keep supervision from the recovery
branch only if it clears. Each batch has 16 teacher-played labels and
eight safe near-capture labels in both arms. The remaining eight slots
are the first actions of successful recoveries in the control and
subsampled follow-up actions (every fourth move) in the candidate.
If the successful recovery bucket is empty, use strided learner-state
labels, then teacher-played labels. The runner counts attempted and
successful recoveries, live and forked simulator steps, and every batch
label source.

Use fresh full-board seeds beginning at 97M, held-out natural endgame
starts from 99M, and a separate collection range beginning at 101M.
Compare the last five checkpoints. Passing requires a pooled full-board
clear gain over the first-action control and gains on at least two
seed pairs. Neither the 30-pellet nor the 10-pellet pooled clear rate
may fall below control, starting clones or frozen DQN. The hypothesis
is that the recovery continuation improves full-board clears while
retaining endgame skill. Estimated GPU runtime is 15–25 minutes on
the RTX 3090 with one process.

```sh
nvm use 22 && node ./node_modules/vite-node/dist/cli.mjs scripts/cnn-teacher-clone.ts -- recovery-screen bench-out/cnn-teacher-recovery-sequence-screen bench-out/cnn-endgame-demo-confirm-overnight bench-out/cnn-teacher-clone-screen
```

The native CPU smoke finished in 10.61 seconds. Both arms completed
eight updates. The control used 32 successful recovery first-move
labels and the treatment used 48 follow-up labels. The remaining
recovery slots used the planned fallback. Both retained 64 direct
near-capture and 128 teacher-state labels. Script typecheck, lint,
diff checks and all 313 existing tests passed. GPU screen pending.

### 2026-12-15 — Recovery sequences improve endgame clears

The screen took 55m 44s, above the 15–25 minute estimate. Recovery
continuations passed endgame retention. Clears from 30 rose from 1.00%
to 7.67%, and clears from 10 rose from 5.00% to 15.67% against the
first-action control. Both panels improved on all three training seeds.
The candidate also beat the starting clones and the frozen DQN on
those same panels. Full-board coverage improved from 267.48 to 249.55
pellets left, but every full-board game still ended in capture.
Neither arm reached 60 pellets in 960 games, so the full-board gate
and combined screen gate failed. Keep defaults. The next estimate
for this workload should use the measured runtime.

The result supports teacher follow-up moves over first actions alone
for finishing on held-out endgame starts. The experiment does not
establish that those sequences are enough to connect the opening to
the endgame. Preserve endgame clears and full-board arrival as
separate outcomes. Counts, per-seed results, and artifact locations
are recorded in `test_history.md`.

## 2026-12-15 — Frozen CNN teacher takeover length

The recovery-sequence screen preserved late-board gains and still
cleared zero full boards. Test whether intervening for 16 moves at an
imminent capture yields more full-board clears than immediately handing
control back after one move. Unassisted CNN and teacher-through-finish
runs bracket the comparison. Each arm uses the same final recovery-sequence
weights and full-board seeds. The trigger uses a simulator fork, and the
short takeovers can repeat when the CNN next proposes a fatal move.

The four-game pilot per training seed finished in 2.90 seconds of
reported wall time on WASM. All three intervention arms matched the first
handoff tick against the unassisted capture tick on all 12 boards.
Unassisted CNN, one-move, 16-move, and teacher-through-finish cleared
0, 0, 1, and 3 boards respectively. A bounded rescue can clear a board,
but the single observed win is insufficient for a training decision.
Run the scripted comparison on 40 new boards per checkpoint and look
for a clear gain over one-move interventions on at least two seeds.
If continued teacher control clears boards and the short bursts fail,
test an earlier handoff or longer recovery before choosing new labels.
Any later training candidate must retain rolling clears from both 10
and 30 pellets. This diagnostic changes no weights or defaults.

## 2026-12-15 — Distinguish exploratory deaths, greedy clears and CNN failure

**Question.** Does the reported plateau represent a learner that cannot
finish? Compare the current linear control with recent CNNs under identical
full-board rules. Count clears, captures and timeouts. Training deaths and
score alone cannot establish the quality of a greedy policy.

**Audit and corrections.** The GUI evaluation seed only controlled ties.
Games always started from 1000, inside the training seed range. Evaluation
now starts at the requested base (default 1M) and both production paths
reset ties per game with seed XOR 0xE0A1. Historical numbers use different
tie streams. The bench now recognizes a capture on tick 1,000. A separate
audit of the PRNG showed that the seed-7 accumulator lost a low bit at
draw 4,917,760. Wrapping to 32 bits per draw retains the intended sequence.
This threshold is too late to explain the opening plateau. The app shows
captures and timeouts separately, clears stale evaluation results when
settings change and reports the previous watch result after board reset.

**Evidence and decision.** With 250k steps the linear control won only
16 of 3,538 exploratory games and cleared 362 of 1,000 held-out games.
The recovery CNNs lost 120/120 from spawn. The two paths have different
failure modes. Keep greedy full-board evaluation primary and retain the
CNN as research. See `bench-out/route-study/final/seed7-control/`,
`bench-out/route-study/recovery.json`, and the PRNG, bench metrics and
training controller regression tests.

## 2026-12-15 — Predict interception from the maze before ranking actions

**Hypothesis.** The linear learner compares local ghost offsets and the first
step toward a pellet. It cannot distinguish two otherwise similar exits
when one leads into an interception farther along a corridor. Filtering
actions by available escape distance should reduce captures and increase
full-board wins. The same filter must be used for exploration, TD bootstrap,
greedy evaluation and current-agent watch.

**Experiment.** Use cached BFS arrival distances from active threats,
excluding the immediate reverse when appropriate. Trace player paths
without reversing in open corridors. Stop at a power pellet, the last
pellet, the depth cap or a possible interception. Keep all first moves
tied for the greatest depth. No live random stream or future state is read.
The distance model approximates ghost movement and ignores future releases
and later power expiry. Physical moves, captures, reward and time cap stay
unchanged. Default settings and per-depth results are in `test_history.md`.

**Failures and decision.** A ten-step filter initially won 0/100. Disallowing
turnarounds at dead ends blocked necessary visits to (3,23) and (24,23).
Allowing returns there raised clears to 91/100. Using 20 moves throughout
had zero captures but 89 timeouts in 300 games. At 18 during chase and six
during scatter the development run cleared 300/300. The first five-seed
comparison improved from 783 to 1,979 clears in 2,000 paired outcomes,
but the unbounded seed-7 2,000-episode smoke then failed at 0/200 twice.
Artifacts are under `bench-out/route-study/` in `phase-*.json`, `confirm/`
and `smoke/`. A filter that improves survival can exclude required routes.
A short training success also says little about later checkpoints.

## 2026-12-15 — Bound the TD update and test the policy with each component removed

**Hypothesis.** Large prediction errors late in long games can reverse the
learned preference for pellets. The failed checkpoint's pellet-direction
weight was −38.15 despite a recent training score over 9,000. Bound the TD
residual at ±100 before multiplying by α and features. At α=.02 this caps
the change in the pellet-direction weight at two per update. Test whether
the collapse recurs at regular checkpoints, with the same rewards and
discount. This is a stability test, not a causal attribution to one step.

**Evidence.** The three α=.02 seeds scored at least 37/40 at all ten
checkpoints through 2,500 episodes. Lower α did not improve the screen.
At 2,000 episodes the deterministic seed-7 smoke scored 198/200. A fresh
seed stayed at 48–49/50 through 5,000 episodes. At 250k steps the bounded
variant gave up 13 clears versus the unbounded guard across five training
seeds, mostly timeouts on seed 71. Adopt the bounded update for stability.
Raise the smoke floor to 180/200 at both 1,000 and 2,000 episodes plus
80% worst final panel. See `bench-out/route-study/stability/` and
`bench-out/route-study/final/{smoke,long}`.

**Attribution.** The shipped seed-7 policy cleared 995/1,000 on a fresh
panel. Applying the filter only at inference to the original learner
already cleared 989. Removing it from the shipped policy gave zero clears.
On 200 other games across five training seeds the two filtered strategies
were essentially tied (990 vs 989 per 1,000). Weights initialized
to zero with random ties and the filter scored 0/200. The filter accounts
for most of the gain, while learned pellet routing still matters. The
frozen CNN with this filter had 116 timeouts and four captures across
120 games. It still needs a routing signal. The two remaining seed-7
captures had no escape on the last tick in exact retrospective replays.
Investigate earlier decisions and endgame progress as separate problems.

**Delivery and validation.** Use the guarded linear preset in the GUI
and bench on supported settings. Preserve historical files as unguarded
and retain the independent frozen teacher. The seeded 250k-step GUI
controller matched the bench weights exactly. The app test loaded
`policies/linear-route-seed7.json` and observed a full clear in current-agent
watch. All 323 tests, both TypeScript checks, lint, production build,
diff checks and the deterministic learning smoke passed. The build still
reports the large optional CNN chunk. See `scripts/route-study.ts` and
`bench-out/route-study/final/{check.json,ablation.json,failures.jsonl,parity.log}`.
The UI test uses jsdom. No browser rendering speed or CUDA result is implied.

## 2026-12-15 — Failure forensics: unlucky futures, an over-cautious guard and endgame loops

**Hypothesis.** The five remaining seed-7 failures on panel 151000000 fall
into two groups: captures (181, 342) and timeouts (016, 721, 938). Each
group has its own root cause, and the causes show in the decision traces.
Exact replays of the future random stream may be used here, for diagnosis
only.

**Method.** `scripts/failure-forensics.ts` replays each game and records the
following:

- repeated states;
- how often the guard removed the move toward the nearest pellet;
- the oracle survival horizon for each decision (exact future);
- single-move deviations that still clear;
- 20 replays from shortly before the failure, using independent futures.

Artifacts are in `bench-out/forensics/phase1/{report.md,summary.json,*.trace.json}`.

**Result.**

- **Captures.**
  - Game 181 had a point of no return at step 355; capture followed at 359.
  - Game 342 had a point of no return at 412; capture followed at 416.
  - Every independent-future replay from shortly before cleared: 20/20 for both.
  - The last move that would have saved each game was usually one the guard had removed.
  - So the captures were unlucky ghost draws met by a guard that ignores ghost heading and targeting. They were not a structural trap.
- **Timeouts.**
  - The three games revisited 107, 120 and 111 states.
  - Out of every 1,000 decisions, the guard removed the move toward the nearest pellet 326, 326 and 319 times.
  - Independent replays cleared only 2, 2 and 4 of 20.
  - These games loop when the guard blocks the only path to a pellet. Chance alone does not explain them.
- **Weights.** The learned danger weights are small or have the wrong sign. The policy relies on the guard for survival.

**Decision.** Treat survival and endgame progress as separate problems
(Phases 2–3).

**Lesson.** Replay from before the failure with independent futures. That
separates bad luck from bad policy. An exact replay alone cannot.

## 2026-12-15 — Planner study: survival search helps only as a rescue, and stall routing fixes timeouts

**Hypothesis.** Fixing the guard's two failure modes improves clears without
retraining:

- its pessimism, by checking candidate moves against sampled ghost futures;
- its endgame loops, by routing to a reachable pellet after a stall.

**Change.** `src/env/survivalPlanner.ts` adds three planners to the original `escape` guard:

- `verified`: survival search over sampled futures. Each decision uses a
  `plannerFork` whose random stream is seeded from a hash of visible state.
  It never reads the game's own stream.
- `endgame`: once 40 ticks pass without a pellet, take the shortest
  ghost-aware path to the nearest safe pellet.
- `verified-endgame`: both.

Verified search has three modes:

| Mode | Behavior |
|---|---|
| override | replaces the guard |
| restrict | filters the guard's moves |
| rescue | runs only when the guard is under threat, or a ghost is within the radius |

All runs used the seed-7 policy on the untouched panel 152000000, 1,000 games
each. Artifacts are in `bench-out/planner/fresh152/*/merged.json`.

**Result.**

| Planner | Clears / 1,000 | Captures | Timeouts | Note |
|---|---|---|---|---|
| escape | 995 | 2 | 3 | |
| override | 714 | 286 | 0 | rejected |
| restrict | 995 | 2 | 3 | no change |
| rescue | 996 | 1 | 3 | |
| endgame | 999 | 1 | 0 | |
| rescue + endgame | 999 | 1 | 0 | |

- Overriding the guard with two samples is far too optimistic.
- A search radius of six saved one capture that the guard alone missed, so
  radius 6 became the default.

**Decision.** Run a controlled multi-seed comparison (next entry) before
changing defaults. A single policy on one panel cannot separate a planner
effect from that policy's quirks.

**Lesson.** A few samples per move underestimate risk. Use sampled search
to rescue moves, not to replace a conservative filter.

## 2026-12-15 — Controlled arms: train with endgame routing, play with verified rescue

**Hypothesis.** The planner gains persist across training seeds and
untouched game panels, without increasing captures. Planner choice during
training may also change the learned weights.

**Configuration.**

- Production recipe: `algorithm=linear trainingSteps=250000 evalEvery=0 snapshotEvery=0`, tdClip 100.
- Training seeds 31, 43, 59, 71 and 89.
- Arms, by training planner:
  - A: `escape`
  - B: `verified`
  - C: `endgame`
  - D: `verified-endgame`
- Each arm was evaluated with its own planner on 1,000 games per panel.
- Arm E was added afterwards: C's weights, played with `verified-endgame`.
- Paired statistics come from a game-seed cluster bootstrap (4,000
  resamples), because all training seeds share the evaluation games.

Scripts are `scripts/planner-arms.sh`, `scripts/planner-panel.sh` and
`scripts/planner-arms-report.ts`. Artifacts are in
`bench-out/planner/arms/{report,report-confirm159,report-confirm171}.md`.
Raw tables are in `test_history.md`.

**Result.** Clears out of 5,000:

| Arm | Development panel 153M | Confirmation 159M | Confirmation 171M |
|---|---|---|---|
| A | 4,909 | 4,926 | 4,917 |
| C | 4,972 | 4,971 | 4,966 |
| D | 4,982 | 4,983 | — |
| E | 4,990 | 4,992 | 4,985 |

- **C vs A:** about one point more clears on every panel. The 95% intervals exclude zero, and timeouts fell from 47–67 to 5–6.
- **B:** verified search during training did not beat A (−0.3 points, interval includes zero). It cost 23× the training time (716 s vs 31 s per 250k steps).
- **D vs C:** not significant on either panel where D ran.
- **E vs C:** better on all three panels.
  - Paired wins/losses: 18/0, 21/0 and 19/0.
  - Captures fell from 23–28 to 3–9.
  - On 171M the interval was [+.0014, +.0070].
- **Caveat.** E was designed after seeing panel 159000000. Panel 171000000 was the untouched confirmation for E.

**Further checks.**

- **Stability.** C trained for 5,000 episodes with seed 107. It held 48–50/50 on panel 154000000 at all ten checkpoints.
- **Browser latency.** Measured in Chromium with the guard and greedy action per decision:

  | Planner | p50 | p95 | p99 | Max |
  |---|---|---|---|---|
  | escape | 0 ms | 0.1 ms | 0.1 ms | 0.9 ms |
  | endgame | 0 ms | 0.1 ms | 0.1 ms | 1.8 ms |
  | verified-endgame | 0 ms | 0.7 ms | 1.8 ms | 16.7 ms |

  Node on an idle machine, verified-endgame: p95 1.35 ms, p99 5.7 ms, max 17.8 ms.

**Failures and surprises.**

- **Contended latency.** With 20–30 eval processes in parallel, measured verified latency inflated to p95 8–18 ms and p99 above 20 ms. Report contended and uncontended timings separately.
- **Weak seeds.** Training seed 71 is weak under A: 948–955/1,000, mostly timeouts. Endgame routing repaired it. Seed 89 is weak under C and E: 983–994, mostly captures. Its danger weights are slightly different.
- **Shared outcomes.** Several training seeds converge to identical outcomes on every game.
- **Shortfall.** No arm reached 99.9%. E is 99.70–99.84%.

**Decision.**

- Defaults set in `DEFAULT_TRAINING_PRESET`, which feeds both the GUI and the bench: `routePlanner: 'endgame'` and `playPlanner: 'verified-endgame'`.
- The new play-only planner field is `playPlanner`.
  - Training and the Bellman target keep using `routePlanner`.
  - Saved policies without `playPlanner` play with their training planner, so old files behave unchanged.
- Bundled `policies/linear-endgame-seed31.json` holds arm C seed-31 weights with `playPlanner: 'verified-endgame'`. Results:

  | Panel | Clears / 1,000 | Note |
  |---|---|---|
  | 153M | 999 | development |
  | 159M | 1,000 | |
  | 171M | 998 | |
  | 152M | 999 | |
  | 172M | 995 | new, 1 capture and 4 timeouts |

- A seed-7 policy retrained under `endgame` was not better: 992 on 152M, 993 on 171M. It was not bundled.
- `linear-route-seed7.json` stays as the escape-only baseline. With `verified-endgame` it scored 995 on 172M; with escape, 992.
- Regression tests cover:
  - `playPlanner` persistence, validation and reset;
  - train vs play action selection;
  - planners recorded in the bundled policy files.

**Lesson.**

- Spend planner compute at play time, where it changes outcomes. Training with it changed the weights little and cost 23× the time.
- When an arm is designed after seeing a panel, confirm it on a new one.

## 2026-12-15 — Plan for planner-independent learning

**Context.** The best agent is still a learned ranking over moves the
planner allows. Without the planner the weights clear 0/1,000. The earlier
CNN failures share three causes:

- rewards and labels say which move is good but not why;
- capture is a rare, delayed event the network must infer from raw planes;
- imitation targets come from teacher states rather than the learner's
  own states (covariate shift).

With the guard, the recovery CNN still timed out in 116 of 120 games.

**Plan.** `ML_INDEPENDENCE_PLAN.md` describes the path to removing the planner:

1. Add action-conditioned escape-depth features.
2. Add collision-risk and pellet-routing auxiliary heads.
3. Train a small multi-task network (≤50k parameters).
4. Distil from arm E's planner, then run DAgger with 16-move teacher sequences.
5. Remove planner help gradually, levels G3 → G0, each with a gate and a stop rule.

The document includes the RTX 3090 commands. No CNN training was launched
in this phase.

**Lesson.** Report results with the planner disabled alongside every
planner-assisted result. Otherwise planner gains look like learning gains.

## 2026-12-15 — Gate 1: escape-route features let linear Q survive without the guard

**Context.** `ML_INDEPENDENCE_PLAN.md` §1 proposes giving the linear learner the
guard's information as per-action inputs instead of as a hard filter. Gate 1
asks whether that alone lets linear Q clear games with no planner at play (G0).

**Hypothesis.** With the five §1 features, linear Q trained and played with no
guard clears at least 362/1,000 games on every training seed. It also beats a
control trained identically without the features, paired on the same games.
The hypothesis fails if any seed falls below 362, or if the paired interval
includes zero.

**Change.**

- `EscapeRoutes.actionFeatures` (`src/env/escapeRoutes.ts`) returns five
  values in [0, 1] for each move; wall moves get zeros:
  1. escape depth / horizon, the same BFS depth the guard filters on;
  2. whether the move is tied for the best depth among legal moves (the
     guard's own keep/remove decision);
  3. escape breadth: tiles reachable at exactly the horizon on a ghost-aware
     BFS, /8, capped at 1;
  4. time until the first ghost can reach the move's tile, /18;
  5. ghost-aware BFS distance to the nearest pellet or power pellet through
     that move, /40, or 1 when none is reachable.
- The `escapeFeatures` environment flag attaches them to the observation.
  They are observation-only: a test checks that dynamics and the RNG stream
  are unchanged with the flag on.
- `LinearQLearningAgent` takes `escapeFeatures` as its sixth constructor
  argument. Saved policies record `escapeFeatures: true` with feature schema
  8, or 9 when combined with the corridor-exit feature. `load` refuses a file
  whose flag differs from the agent's. Old schema-6 files still load into the
  default agent unchanged.
- `scripts/overnight-bench.ts` accepts `escapeFeatures=0|1` (linear only).
  `scripts/planner-eval.ts` turns the flag on when the policy file has it.
  `scripts/paired-arms-report.ts` is a generic paired report for any arms
  evaluated on the same games.
- Defaults are unchanged; the GUI does not expose the flag.

The implementation differs from the plan's wording in two places:

- The threat time and pellet distance use `EscapeRoutes`' own cached ghost
  distance fields, with the guard's ghost filter. They do not call
  `survivalPlanner.ts`.
- Breadth counts the frontier at exactly the horizon, not every tile at
  depth ≥ horizon, so that it stays bounded.

**Configuration.**

- Training: `algorithm=linear routeGuard=0 escapeFeatures=0|1 trainingSteps=250000 evalEvery=0 snapshotEvery=0`.
- Training seeds 31, 43, 59, 71 and 89; everything else at the bench defaults.
- Control `f0` is the identical recipe without the features. It is trained
  without the guard, unlike the guard-trained weights behind the plan's
  "0/1,000".
- Evaluation: frozen greedy play, 1,000 games per training seed, with
  `scripts/planner-panel.sh`.
  - G0 on panel 153000000, a development panel already used by the planner
    arms.
  - G0 on panel 174000000, opened for the first time here.
  - With the `escape` guard and with `verified-endgame` on panel 153000000,
    to see what the features do when the guard is back.
- Paired statistics: game-seed cluster bootstrap, 4,000 resamples.

**Validation.**

- New tests cover:
  - feature values and tie bits against `getRouteActions('escape')`;
  - pellet blocking by an approaching ghost;
  - unchanged dynamics and RNG with the flag on;
  - feature count, schema version and refusal of mismatched files.
- Typecheck and lint pass.
- The full vitest suite passed 338/340. The two failures are CNN and
  frozen-player tests that hit their 5 s timeout while other projects'
  benchmarks were loading the machine (load average about 60). Both pass
  with a longer timeout.

Artifacts are in `bench-out/indep/gate1/`: training runs `f{0,1}-<seed>`;
evaluations `eval`, `eval174`, `eval-escape` and `eval-ve`; reports
`report-*.md`. Raw tables are in `test_history.md`.

**Result.** Clears out of 5,000 (5 seeds × 1,000 games):

| Play | Panel | Control | Escape features | Paired Δ clear rate [95% CI] |
|---|---|---:|---:|---|
| G0, no planner | 153M | 1,750 | 4,503 | +.5506 [.5196, .5812] |
| G0, no planner | 174M (unopened) | 1,725 | 4,464 | +.5478 [.5174, .5784] |
| escape guard | 153M | 4,952 | 4,706 | −.0492 [−.0584, −.0406] |
| verified-endgame | 153M | 4,995 | 4,980 | −.0030 [−.0056, −.0004] |

- **Gate 1 passes.** At G0 every features seed cleared 827–951 of 1,000,
  against the 362 target, on both panels. Paired against the control:
  2,917 wins and 164 losses on 153M; 2,916 and 177 on 174M.
- **Survival improved, not just pellet routing.** At G0, captures fell from
  3,250 to 493 per 5,000, and mean pellets left from 67 to 6.4.
- **The depth term carries the signal.** Its weight is +123 to +158 on every
  seed. The other four new weights are small, and their signs disagree
  between seeds or go against intuition:
  - tie-for-best: −11 to −43;
  - threat time: −2 to −31.
- **Base weights shifted.** The "ghost within 2 tiles" penalty shrank from
  about −210 to about −36 to −66. The "ghost within 1 tile" penalty grew to
  between −800 and −1,010.
- **Cost.** Training took 24 s per 250k steps instead of 8 s, because the
  features are computed on every observation. Measured G0 decision latency,
  with about 20 processes running, rose from p50/p95 20/50 µs to 80/180 µs.
  The p99 reached 7.2 ms on 174M. That is still far inside a 16.7 ms frame,
  but it has not been measured on an idle machine or in a browser.

**Failures and surprises.**

- **The bar was easier than written.** The plan's "beat 0/1,000" compared
  against guard-trained weights stripped of their guard. Unguarded training
  without the features already clears 35% at G0. The meaningful result is the
  +55-point paired gain over that matched control, not the step from zero.
- **Identical control seeds.** Four of five control seeds produced the same
  outcome on every game (350/650/0 on 153M); seed 71 differed by a few games.
  The features arm varies more between seeds: 851–951.
- **Unguarded weights do well with the guard.** The control played with the
  escape guard cleared 4,952 on 153M. Arm A from the planner study, trained
  with the guard and played with it on the same panel, cleared 4,909.
- **The features hurt guarded play.** With the escape guard, the features arm
  lost 4.9 points to the control (289 losses, 43 wins).
  - Timeouts rose from 43 to 275, almost all from seeds 43, 71 and 89
    (84–93 each).
  - In those timeouts the median game ended with 8 pellets left, and the
    median longest gap between pellets was about 400–430 steps: endgame
    stalls.
  - The likely cause: the guard removes moves the features rate highly, and
    the remaining moves have no pellet pull strong enough to break the loop.
  - With `verified-endgame`, which adds endgame stall routing and the rescue,
    the gap shrinks to 0.3 points (5 wins, 20 losses). Timeouts were 13 vs 1
    and captures 7 vs 4. Stall routing repairs most of the loops, but not
    all of them.
- **The control also does well with the full planner.** Played with
  `verified-endgame`, the control cleared 4,995 on 153M. Arm E, the
  production recipe, cleared 4,990 on the same games. Paired against E: 10
  wins, 5 losses, Δ +.0010 [−.0014, +.0032], not significant
  (`report-ve-vs-E.md`). Training without the guard is therefore at least
  not worse for guarded play. 153M is a development panel, so this needs
  confirmation before it changes anything.
- **Still far from independent.** 9.9% of G0 games still end in capture. The
  plan's promotion bar for G0 is 99.5% clears.

**Decision.**

- Gate 1 passes on the first attempt, with no hyperparameter search, so the
  stopping rule does not come into play.
- Keep `escapeFeatures` off by default. The production metric is guarded
  play, and there the features are worse. The AGENTS.md rule to promote
  better configurations therefore does not apply.
- Next on CPU:
  - train the features with endgame routing (the arm C recipe plus
    `escapeFeatures=1`) and check guarded play;
  - add the §2/§3 auxiliary targets, using these five values as inputs;
  - confirm on an unopened panel whether guard-free training plus
    `verified-endgame` matches arm E.
- Keep reporting every result at G0 as well as guarded.

**Lesson.**

- Compare a planner-free result with a control that was also trained without
  the planner. A model trained with a crutch and then tested without it
  understates what the plain learner can do.
- A feature that imitates the guard can make the guard redundant at play
  time and also conflict with it. Test both settings before promoting.

## 2026-12-15 — Guard-free training confirmed non-inferior to arm E on an unopened panel

**Context.** In the Gate 1 run, the no-feature control was trained without
the escape guard. Played with `verified-endgame`, it cleared 4,995 of 5,000
on 153M, against 4,990 for arm E, the production recipe. 153M is a
development panel, so that result could not change anything.

**Hypothesis (set before the run).** On the never-opened panel 175M, the
guard-free control with `verified-endgame` is non-inferior to arm E: the
lower bound of the paired 95% CI for the clear-rate difference is above
−0.005. A stricter claim, "matches", needs the whole CI within ±0.005.

**Configuration.**

- Weights: guard-free `bench-out/indep/gate1/f0-<seed>`; arm E uses
  `bench-out/planner/arms/C-<seed>`.
- Seeds 31, 43, 59, 71 and 89, 1,000 games each.
- `scripts/planner-panel.sh … verified-endgame 175000000 1000 2`.
- Paired with `scripts/paired-arms-report.ts`: game-seed cluster bootstrap.

**Result.**

- Guard-free cleared 4,978/5,000 (15 captures, 7 timeouts).
- Arm E cleared 4,969 (21 captures, 10 timeouts).
- Paired Δ +.0018 [−.0020, +.0056]; 22 wins, 13 losses.
- **Non-inferiority passes. Equivalence is not shown,** because the upper
  bound is 0.0056: guard-free could be slightly better.
- The whole edge is arm E's seed 89 (988 vs 996), already flagged as weak
  under endgame routing. On seeds 31, 43 and 59 the arms cleared 996 each;
  on seed 71 they cleared 993 and 994.

**Failures and surprises.**

- **The first launch failed silently.** In a background shell, `node`
  resolved to `/usr/bin/node` v12. `vite-node` failed to parse, and the
  driver's `wait` still exited 0. No games ran, and the panel was not
  opened. The rerun set Node 22 explicitly. The only check that catches
  this is counting the `merged.json` files.
- **Little independence between training seeds.** Within each arm, three or
  four seeds fail exactly the same four games. Under `verified-endgame`, the
  planner settles most outcomes, so "5 seeds" overstates how many distinct
  policies were tested. The game-seed bootstrap accounts for the shared
  games but not for the weights being alike.

**Decision.**

- Treat guard-free training as an established base: it does not cost
  production-level guarded play. The planner-independence tracks can train
  without the guard and lose nothing at play time.
- Leave all defaults alone. The difference is not significant, so the
  AGENTS.md promotion rule ("better learning") does not apply. Arm E's
  weights also win far more games during training (1,952 vs 74 wins).
  That matters for the GUI's live trainer, which this evaluation does not
  measure.
- Panels 174M and 175M are now used. Open new ones from 176M onward.

**Lesson.**

- When a background launcher uses `&`/`wait`, check its output files, not
  its exit code.
- Under a strong play-time planner, seed-level agreement between arms is
  partly the planner's doing. To judge the weights, also report G0.

## 2026-12-15 — Evaluation launchers fail loudly and pin Node 22

**Context.** The first 175M launch exited 0 with no games played. A
background shell resolved `node` to `/usr/bin/node` v12, every shard died
parsing `vite-node`, and `scripts/planner-panel.sh` used a bare `wait`,
which discards the children's exit codes. Only a manual count of
`merged.json` files caught it.

**Hypothesis.** If the launchers check every child's status and validate
the merge, a wrong Node, a missing policy or a short merge will exit
nonzero before anyone reads the results.

**Change.**

- `scripts/lib/node22.sh`, sourced by the launchers:
  - if `node` is not major 22, it prepends the newest `$NVM_DIR` v22 build;
  - if there is none, it aborts.
- `.nvmrc` pins 22. CI stays on Node 20, the `engines` floor.
- `scripts/planner-panel.sh`:
  - waits on each shard PID and sends shard stderr to the shard log;
  - on failure, prints the log tail and refuses to merge;
  - requires every shard file;
  - checks that `merged.json` holds exactly the games SEED_BASE …
    SEED_BASE+GAMES−1.
  - It also deletes old `shard-*.json` and `merged.json` in OUT_DIR first,
    so a rerun with fewer shards cannot merge stale files.
- `scripts/planner-arms.sh`: the training and evaluation waits now fail the
  script when any job fails.

**Validation** (scratchpad runs, development panel 153M, 10 games):

| Case | Exit code | Behaviour |
|---|---:|---|
| Only Node 12, no nvm | 1 | aborts with the Node version |
| Node 12 first on PATH, nvm present | 0 | switches to v22.23.5; 10/10 games merged |
| Missing policy file | 1 | both shard log tails printed; no merge |
| Merge checker given 11 games, or a shifted base | 1 | |
| `planner-arms.sh` with a training failure | 1 | |

**Decision.** Use the guarded launchers for every evaluation. A launcher's
exit code now means something.

**Lesson.** A bare `wait` returns 0 however its background jobs ended. Wait on each PID, and
check the artifact as well as the exit code.

## 2026-12-16 — Sweep launchers fail loudly and pin Node 22

**Change.** `run-sweep.sh`, `hyperparam-sweep.sh` and `algorithm-compare.sh`
now source `scripts/lib/node22.sh`. A run counts as failed if it exits
nonzero or writes no `summary.json`, and each script exits 1 if any run
failed. Previously `run-sweep.sh` counted failures but exited 0, and the
other two used `wait … || true`. `run-sweep.sh` deletes a run's old
`summary.json` before launching it.

**Old bugs found while testing.**

- `hyperparam-sweep.sh` died silently partway through the results table
  whenever a worker had zero wins. Under `pipefail`,
  `grep "won" | wc -l` fails. Fixed with `grep -c … || true`.
- `run-sweep.sh -j N` died before its summary. The polling loops ended in
  `(( … )) && sleep`, which returns 1 when the test is false and trips
  `set -e`. Fixed with `if … then sleep; fi`.

**Validation.**

- Passed:
  - With only Node 12 available, all three scripts exit 1.
  - With Node 12 first on PATH, they switch to Node 22.
  - Failing workers (`durationMin=abc`) make `hyperparam-sweep.sh` and
    `algorithm-compare.sh` exit 1. Short successful runs exit 0.
  - A sequential `run-sweep` copy with one failing run reports 3/4 and
    exits 1.
- After the polling-loop fix, a short `run-sweep -j 4` copy exits 0 with
  4/4 succeeded; with one failing run it reports 3/4 and exits 1.

**Lesson.** Under `set -e`, a loop or function whose last command is
`test && action` returns failure whenever the test is false.

## 2026-12-16 — CI and package engines move to Node 22.12+

**Context.** The launchers now require Node 22 (`scripts/lib/node22.sh`,
`.nvmrc`). CI still pinned Node 20, and `package.json` engines allowed
`>=20.19.0`. So CI tested a Node the launchers refuse, and the declared
floor didn't match the Node the evaluations ran on. Hypothesis: CI passes
unchanged on Node 22, so the three can share one version source.

**Change (`2801ea5`).**

- `.github/workflows/ci.yml`: setup-node reads `node-version-file: .nvmrc`
  in place of `node-version: 20`.
- `package.json` engines and the lockfile root entry: `>=20.19.0` became
  `>=22.12.0`.
- README's setup line: Node 22.12+.
- The floor is 22.12, not a bare 22. Vite, vite-node and vitest declare
  `^20.19.0 || ^22.12.0 || >=24.0.0`, so `>=22` would accept 22.0–22.11,
  which the build tools reject.

**Validation.**

- The workflow YAML parses.
- Both JSON files parse, and a dry-run `npm install` on Node 22.23.5
  accepts the new floor.
- Locally, the full suite and learning-smoke already pass on Node 22
  (`5b13777`).
- CI run 49805447048 on `2801ea5` is the first CI run on Node 22. It was
  still running when this entry was written; its result goes in a later
  correction if it fails. (Run 49805023590 on `16489d0` was cancelled by
  the workflow's concurrency group when `2801ea5` was pushed, not by a
  failure.)

**Decision.** `.nvmrc` is the single source for the Node version. CI and
the launchers read it, and engines states the matching floor.

**Lesson.** When a script pins a runtime, check every other place that
names one: CI, engines and the README. Otherwise CI keeps passing on a
version nobody runs.

## 2026-12-17 — Earlier escape decisions and benchmark integrity

**Question.** If last-tick reactions are sufficient, most captures by the
Gate 1 feature learner should have an immediately surviving legal move.
If strict escape filtering is harmless, previously winning games should
rarely become timeouts.

**Method.** At `b79c74f`, Node 22.23.5, added the offline diagnostic
`scripts/review-escape-replay.ts`. Replayed 493 captures on 153M and all
5,000 outcomes on 174M from `bench-out/indep/gate1`. Tested one-action
substitutions on exact forks during the last 16 moves, then resumed the
frozen learner. Compared archived 153M filtered and unfiltered outcomes.
Separately ran bundled seed 31 on 153M with all legal moves. The December
17 entry in `test_history.md` records the commands and tables. Summaries
are in `bench-out/review-20261217/{eval-*,eval174-*,bundled-none/}`.

**Results and surprises.** All 5,493 selected replays matched. On 174M
only 99/533 captures admitted a last-tick alternative, while an earlier
maximum-depth substitution survived through the original capture in
495/533. The 153M counts were 70/493 and 463/493. Yet 4,426/4,464 clears
on 174M included a disagreement. On 153M the simple filter turned 250
prior clears into timeouts. Bundled seed 31 lost 1,000/1,000 by step 15
without assistance. The archived assisted run cleared 999 on those games.

**Independent checks.** The `planner-arms.sh` wait helper returned success
after a child exited 7 before PID enumeration (subshell with a 0.1 s delay).
A one-row reference and a two-row candidate in `paired-arms-report.ts`
produced a zero paired difference despite 100% versus 50% aggregate rates.
See `bench-out/review-20261217/{ref,extra,malformed.md}`. These are synthetic
failure cases. The reviewed archived game ranges were complete.
All 340 unit tests passed. Both TypeScript checks and lint on the diagnostic
passed.

**Decision and lesson.** Preserve the existing production recipe. No tuning
winner was selected. Prioritize benchmark checks and matched CPU controls,
then learn when accepting a shorter escape route helps progress. Treat
hindsight survival as a window for studying credit assignment. Counting it
as a recovered board would overstate the evidence. Report escape search
used for features separately from intervention counts. See
[the review](ML_REVIEW_2026-12-17.md) and `ROADMAP.md`.

## 2026-12-17 — Benchmark launchers and reports refuse malformed evidence (phase 1)

**Context and hypothesis.** The review's phase 1 requires benchmark
failures to stop a run before any new training sweep. Hypothesis: these
checks change no valid archived result. They also reject each failure the
review reproduced. A Gate 1 report rebuilt with them should match its
archived text exactly.

**Change.** On branch `feat/benchmark-integrity`, from `b79c74f`:
- `src/bench/integrity.ts` holds the shared checks. Game seeds must be
  integers in [0, 2^32−1], because `SeededRng` uses `seed >>> 0`. Rows must
  be non-empty, with no duplicates and only known outcomes. Arms must play
  the same set of games. Training seeds must be unique. Shards must share
  policy, planner, survival and stall settings. A reused bench run must have
  `reason: completed` and the requested steps, seed, algorithm and planner.
- `paired-arms-report.ts` pairs games by seed, not by row index. It
  rejects missing or extra games, and rejects an arm that uses one
  checkpoint for two training seeds. It adds a table of the paired
  difference with each training seed left out.
- `planner-merge.ts` refuses mixed shard settings and overlapping game
  sets. It now records `survival` and `stallSteps`, which it used to drop.
- `planner-eval.ts` validates game seeds.
- `scripts/lib/jobs.sh` records each PID at launch, waits on every job, and
  names each failed job with the tail of its log. `planner-arms.sh` uses it.
  It reuses an existing run only if `scripts/check-run.ts` accepts it, checks
  every run after training, and exits 1 on any failure.

**Validation.** `src/bench/integrity.test.ts` has 17 tests:
- a one-game reference against a two-game candidate;
- equal-length panels offset by one game seed;
- duplicate and out-of-range game seeds, and unknown outcomes;
- mixed survival and stall settings across shards;
- SIGINT, stale and missing summaries;
- duplicate training seeds;
- a `jobs.sh` child that exits 7 before the wait starts.

Full suite: 357 tests pass, plus both typechecks and lint. Rebuilt reports
are in the session scratchpad and are not archived. `report-153M`,
`report-eval174` and `report-175M-ve-vs-E` match the archived text exactly
up to the new leave-one-out table.

Real artifacts:
- Merging the 175M E-31 shards again gives the archived counts.
- Merge rejects a copy of shard 1 with survival samples changed to 8, and
  rejects shard 0 passed twice (500 duplicate games).
- The report rejects the review's ref/extra fixture, duplicate training
  seed 31, and one checkpoint reused for seeds 31 and 43.
- `check-run.ts` accepts all 20 archived `bench-out/planner/arms` runs. It
  rejects a SIGINT copy and arm C asked for as arm A.
- `planner-arms.sh` given a partial run exits 1 before starting any
  training.

**Result.** For guard-free training against arm E on 175M, the
leave-one-out Δ ranges over +.0022, +.0022, +.0022, +.0020 and +.0003.
Dropping seed 89 removes most of the +.0018 pooled difference. That fits the
earlier "no reliable difference" reading. One training seed carries most of
a small positive point estimate.

**Failures and surprises.** The first training-seed check reported NaN
both as invalid and as a duplicate, because `indexOf(NaN)` is −1. The `src/`
tsconfig does not load Node types, so the shell test needs a reference
directive.

**Decision.** Phase 1 steps 1, 3 and 4 are in place. Still to do: the
per-run manifest (revision and dirty hash, runtime, maze fingerprint,
schema, checkpoint hash) and matched CPU controls (phase 2). No other
launcher still uses `jobs -p`. No new sweep should start until the
manifest exists.

**Lesson.** Pair results by game identity rather than row position. Check
an archived run's own summary before reusing it, rather than trusting that
a file exists. Rebuild every archived report with each new check. Any diff
would mean either the check is wrong or the archive was.

## 2026-12-18 — Run manifests (phase 1 step 2)

**Context and hypothesis.** Yesterday's checks catch broken result sets,
not results from the wrong run. A replaced policy file, a shard evaluated
with other settings, a retrain after evaluation, or another code revision
all leave rows that look valid. Hypothesis: a manifest per run that hashes
code, environment and checkpoint lets every launcher, merge and report
detect these cases. Archived panels still rebuild unchanged.

**Change.**
- `src/bench/manifest.ts` (pure) defines `pac-learn/run-manifest@1`:
  - code revision, dirty flag, and a hash of the diff plus untracked files;
  - Node version, platform and architecture;
  - maze id and a hash of the environment parameters and maze definition;
  - feature schema version;
  - configuration;
  - training seed, or game range with a hash of its seeds;
  - checkpoint path and SHA-256;
  - for training runs, status and steps.
- The module also checks a manifest's structure, field-by-field agreement
  (with declared exceptions), and a training run against its policy file.
- `scripts/lib/provenance.ts` collects these fields with git and Node APIs.
- `overnight-bench.ts` deletes any old `manifest.json` at start, hashes the
  policy text each time it writes the file, and writes the manifest at
  finish, for completed and interrupted runs alike. A crash leaves no
  manifest. Summary and manifest now share one `runConfig()`.
- Each `planner-eval.ts` shard embeds an evaluation manifest: planner,
  survival and stall settings, tie rule, game range, and the hash of the
  loaded policy.
- `planner-merge.ts` refuses shards that differ in anything except games,
  and refuses a mix of shards with and without manifests. It writes the
  combined game range.
- `check-run.ts` (and so `planner-arms.sh`) reuses a run only if the
  manifest is complete, has the requested steps and seed, and its
  checkpoint hash matches the policy file on disk. Runs from before
  manifests are not reused.
- `paired-arms-report.ts` requires, within an arm, identical manifests
  apart from the checkpoint. Across arms it requires the same environment.
  The evaluated checkpoint must equal the one in the training manifest.
  A new Provenance table lists each arm's revision, diff hash, Node,
  environment, schema, and how many checkpoints match training. Archived
  runs show as unknown.

**Validation.** `src/bench/manifest.test.ts` adds 10 tests. Full suite:
367 tests pass, plus typecheck, lint and learning smoke (200/200).
A small real pipeline in the session scratchpad (not archived):
- two 4,000-step training runs (seeds 31 and 43);
- each evaluated with `escape` and `endgame`: 40 games on 975M, 2 shards;
- report shows provenance for every arm and 2/2 checkpoints matching
  training.

Each tampered case was rejected:
1. Policy file replaced after training.
2. Training manifest naming another checkpoint (retrain after
   evaluation).
3. A shard with stall 60 instead of 40.
4. A shard with another environment and an identical summary.
5. A shard without a manifest.
6. One seed of an arm evaluated at another revision.
7. Arms on different environments.

A real SIGINT at 230,000 steps wrote a manifest with reason SIGINT;
`check-run` rejected it. The archived 175M report rebuilds identically,
with provenance unknown. `check-run` now refuses the 20 archived
`planner/arms` runs because they have no manifest.

**Result.** Phase 1 has all four steps in place. The training and
evaluation environment fingerprints differ (`d89296…` vs `0ef00d…`)
because training sets reward and step parameters. Reports compare only
evaluation manifests, which do match.

**Failures and surprises.** A 250,000-step linear run finished in under
15 s, so the first interruption test signalled a process that had
already exited. `kill` failed and the test proved nothing until it was
rerun with a longer budget. A backgrounded command in the agent shell lost
its environment and ran the system Node 12. The script-file rerun avoids
both.

**Decision.** New training and evaluation must use the manifest-writing
scripts. Reusing an archived run means retraining it. Next is phase 2,
matched CPU controls, before any new sweep.

**Lesson.** Bind each evaluation to a checkpoint hash. Asking only whether
a policy file exists cannot tell a stale checkpoint from a fresh one.

## 2026-12-18 — Range-check saved tuning slots; planner-panel rejects bad counts

**Context.** A review of PR #62 found two input-validation gaps. Hypothesis:
both can be closed at the input boundary without changing any learning
behaviour.

1. `readTuningSlots` checked only that values were finite. A stale or
   hand-edited browser-storage slot could load `gamma > 1` or a negative
   `alpha`. Unknown keys in `reward` were also spread into env params.
2. `scripts/planner-panel.sh` with `SHARDS=0` divided by zero after it had
   already deleted the old shard files. With `GAMES=0` it started no shards
   and merged an empty file list.

**Change.**

- `src/tuningSlots.ts` rebuilds each slot from known keys only. It uses the
  Configuration panel's bounds: alpha, gamma and epsilon in [0, 1],
  epsilonDecay in [0.9, 1], heatmap learning rate in [0.001, 1] and heatmap
  decay in [0.9, 1]. Reward values must be finite numbers. A slot that fails
  any check loads as empty, which is the same as before for invalid slots.
- `scripts/planner-panel.sh` requires `SEED_BASE` to be a non-negative
  integer and `GAMES` and `SHARDS` to be positive integers. It checks them
  before touching `OUT_DIR` and exits 2 when one fails.

**Validation.** The new `src/tuningSlots.test.ts` covers out-of-range,
non-numeric and extra-key slots. The full suite passes (349 tests), and
typecheck and lint are clean. The script exits 2 for `SHARDS=0`, `GAMES=0`
and `SEED_BASE=-1`.

**Refuted concern.** The review also flagged that `supportsRouteGuard` does
not check `illegalMoveMode`, though `incompatibleLookahead` does. This is not
a bug. The guard only narrows the legal action set, so an illegal move never
reaches the env while it is active, and `illegalMoveMode` has no effect.
Nothing was changed.

**Decision.** Validate persisted UI state against the same bounds the UI
enforces. Validate launcher arguments before any destructive step.

**Lesson.** A finite-number check on persisted state is not a schema check.
Rebuild the object from known keys, or whatever storage holds flows straight
into params.

## 2026-12-20 — Adopt archived arm runs into manifests by replay (phase 1 follow-up)

**Context.** Phase 1 made `planner-arms.sh` reuse a finished run only when its
`manifest.json` agrees with the request. The 20 archived runs in
`bench-out/planner/arms` (A–D × seeds 31, 43, 59, 71, 89; the E arm is a set of
symlinks to C's runs) predate manifests, so the launcher refused them. Writing
manifests for them blindly would defeat the check. Hypothesis: replaying an
archived evaluation with the current code and checkpoint ties the checkpoint to
the run well enough to vouch for it.

**Change.**

- `scripts/adopt-run.ts RUN_DIR EVAL_DIR [CLEARS=all] [SHARDS=4]` writes a
  manifest marked `adopted` only if all of the following hold:
  1. `summary.json` records a completed run with the expected seed and steps.
  2. The evaluation names this policy file. The policy was written within 2 s
     of its summary and before the evaluation's first shard.
  3. Replaying the evaluation (`planner-eval.ts`, same planner) reproduces
     every row exactly.
- In the manifest, code, runtime and training environment are recorded as
  `unknown`. The `adopted` record holds:
  - the evaluation's path and sha256;
  - the games replayed;
  - the file times;
  - a `limits` sentence.
  An existing manifest is never overwritten.
- `src/bench/manifest.ts` adds `selectReplaySeeds`, `checkReplay` and
  `checkWrittenTogether`, each with tests.
- `paired-arms-report.ts` accepts an evaluation without a manifest next to an
  adopted training run only if its sha256 is the one the adoption replayed. The
  provenance table shows "k/n adopted by replay".

**Validation.**

- All 20 runs were adopted. Each replay reproduced all 1,000 games of its
  evaluation, in about 7 s with 4 shards.
- `paired-arms-report` over A–D with training directories builds, and every arm
  shows 5/5 adopted by replay.
- E with training directories is refused: its verified-endgame evaluation of
  C's checkpoints is not the evaluation C's adoption replayed. E without
  training directories reports as before.
- Negative tests:
  - C-43's policy copied into a C-31 run was refused by the file-time check
    (written 126.5 s after its summary).
  - C-89's policy copied with C-31's file times preserved was refused by replay
    (steps and maxGap differ from game 153000000 onward).
  - Running the adoption again reports nothing to do.
  - `check-run` accepts an adopted run.
- tsc, lint, 379 tests and the learning smoke (reproducible, 200/200) pass.

**Failure and surprise.** The first version replayed every capture and timeout
plus 40 spread clears. It adopted a scratch run that held C-43's checkpoint
under C-31's evaluation. Under the endgame planners, different training seeds
of one arm play almost identically. Of the 25 archived evaluations, 17 could be
impersonated by another archived checkpoint under that partial replay. Even the
full 1,000-game panel does not separate some pairs; these pairs are identical
on every game despite distinct weight hashes:
- A-31 and A-43 (escape);
- B-59 and B-71 (verified);
- C-31 and C-59 (endgame);
- D-89 and C-89 (verified-endgame).

C-31 and C-43 differ in only 2 of 1,000 games. So replay certifies that the
current code reproduces the evaluation. It cannot by itself certify which
checkpoint played. The file-time check carries that, and a copy that preserves
times would defeat it. The manifest's `limits` field says so. The C-31 manifest
from the weaker version was deleted and regenerated.

**Decision.** Use adopted runs as phase 2 anchors and references. Treat their
code, runtime and environment as unknown. Never treat replay agreement as
checkpoint identity.

**Lesson.** A behavioural fingerprint identifies a checkpoint only if the
checkpoints it must tell apart behave differently on it. Measure that against
the real alternatives before relying on it. Here the strong planners erase most
of the differences between weight vectors, so outcomes are weak evidence of
which weights were used. That also matters for phase 2's claim that
training-seed variation is small.

## 2026-12-20 — Separate training and play action sets, including none (phase 2A, part 1)

**Context.** Phase 2 of `ML_REVIEW_2026-12-17.md` compares arms that differ in
what the policy may choose from while training, and evaluates each one both
unfiltered and with verified endgame. The agent had one `routeGuard` switch
that gated both purposes, a training `routePlanner`, and an optional
`playPlanner`. It could not express "train guarded, play unfiltered" or "train
unfiltered, play guarded". Hypothesis: two explicit settings can replace the
switch without changing the behavior of any existing file or bench flag.

**Change.**

- `src/rl/actionSets.ts` adds `ActionSet = 'none' | RoutePlanner` and the
  legacy mapping. With the guard off, both purposes use every legal move. With
  it on, training uses `routePlanner` and play uses `playPlanner ??
  routePlanner`.
- `LinearQLearningAgent` holds `trainActions` and `playActions`. It writes
  them as a pair and no longer writes the legacy fields. On load,
  `loadedActionSets` maps legacy files through the old rules. It rejects
  half a pair, an unknown set, or a pair mixed with legacy fields, and a
  rejected load leaves the agent unchanged.
- `trainingController` adds `effectiveActions`. A filter applies only to the
  linear agent and only where `supportsRouteGuard` holds. `guardedTraining`
  (which selects TD clip 100) now depends on the training set alone.
- `DEFAULT_TRAINING_PRESET` holds `trainActions: 'endgame'` and
  `playActions: 'verified-endgame'`, with unchanged values. The GUI builds its
  agent from them.
- `overnight-bench.ts` accepts `trainActions=` and `playActions=` (`same`
  allowed for play). The legacy flags still work but are refused alongside
  the new ones. A tabular agent with a filter is refused, and so is an
  explicitly requested filter in an unsupported environment. With
  `loadPolicy`, the file's sets apply unless a flag overrides them.
- The summary config records `trainActions` and `playActions`. The legacy keys
  `routeGuard`, `routePlanner` and `playPlanner` are still written, because
  `check-run` and earlier reports read them.

**Validation.**

- Unit tests:
  - five legacy field combinations, plus both bundled policies, load with
    their historical sets;
  - all 25 train × play pairs round-trip with no legacy fields;
  - malformed and mixed files are rejected;
  - each purpose draws candidates from its own set, and `none` means the legal
    moves.
- 378 tests, tsc and lint pass.
- Bench, 20k steps, 50 eval games, compared with the merged master (969dff7).
  Weight hashes:

| Run | Flags | Weights | Greedy wins |
|---|---|---|---:|
| master | `routePlanner=endgame` | 6f5d8284 | 50/50 |
| branch | same legacy flag; new pair endgame/verified-endgame; no flags | 6f5d8284 | 50/50 |
| master | `routeGuard=0` | 57ce3556 | 13/50 |
| branch | `routeGuard=0`; `none/none` | 57ce3556 | 13/50 |
| branch | train endgame, play none | 6f5d8284 | 0/50 |
| branch | train none, play verified-endgame | 57ce3556 | 50/50 |

**Surprise.** The guarded-trained weights win 0 of 50 games without the filter
at play time, and the unguarded weights win all 50 with it. At 20k steps, play
time decides nearly everything. This is one seed and 50 games, a smoke result
and not evidence of the effect's size. It does show why phase 2 must report
every arm under both play sets.

**Limitation.** On load, a legacy flag starts from the nearest legacy form of
the loaded sets. That form cannot express training with a filter and playing
with `none`, so for example `routePlanner=escape` over a policy saved as
endgame/none gives escape/escape. Use the new flags for new pairings.

**Remaining 2A work.** Build the agent and environment from validated schema
metadata before loading weights in the GUI and tools; handle incompatible
mazes; add a GUI-controller versus bench parity test; separate warm starts
from reproducible resumes; and add next-observation reuse with its own
benchmark.

**Lesson.** Replace a switch that gates several behaviors with one explicit
setting per behavior. Keep the old switch as a read-only mapping, and prove
the mapping with weight hashes from the previous code rather than only unit
tests.

## 2026-12-23 — Reachability, transition integrity and policy loading

**Hypothesis.** Every default-size maze passing validation should let Pac reach each collectible. A transition retained across later steps, a planner branch and a rejected load should leave earlier state intact.

**Evidence and changes.** On master `d05797d`, flood-filling the actual Pac movement graph from spawn exposed three inaccessible pellets on #102 and eight on #104. Validation treated the pen as passable. Inserting it had cut passages. I shared pen detection with runtime, included wraps and opened the pen perimeter only where needed. The same default-size probe over seeds 1000–1999 found 181 affected boards before and zero after. All nine shipped boards cleared using the nearest-pellet direction without ghosts. Existing layouts #102 and #104 now require new baselines.

Seven new mechanics tests initially failed, including both tunnel axes, skipped stacked contact, moving observation coordinates and shared fork counters. Another five tests reproduced same-tick respawn capture, destructive import, pending return leakage, malformed linear n-step acceptance and mixed-policy merge. See `src/env/{environment,fork}.test.ts`, `src/mazes/mazes.test.ts` and the three affected learner and merge suites. I kept the documented last-pellet priority and replaced its empty-board test with an actual contested final move.

**Experiment integrity.** A two-step bad-input run accepted an unused ghost option, mislabeled the reward preset and accepted equivalent 32-bit seed panels. See `bench-out/review-20261223/invalid-before/`. The bench now rejects those cases and validates before replacing the manifest and CSVs. Ten invalid CLI probes exited before creating output. A two-worker tabular run, two episodes each, merged to 69 states and reloaded for 100 steps. An initial lint run scanned a nested worktree and reported 257 parser errors. I excluded nested checkouts. A TypeScript check caught an ES2022 helper in this ES2020 target and I replaced it.

**Validation and decision.** Node 22.23.5, 396 tests across 36 files, lint, typecheck and build passed. The optional CNN chunk exceeds Vite’s size threshold. Retain the repairs. The next rules change needs a versioned outcome and replay comparison.

**Lesson.** Validate a level with the player’s legal moves. The old test could pass without observing a win, and an old UI import fixture could pass with an empty table.

## 2026-12-23 — Separate planner survival, learned progress and opponent adaptation

**Hypothesis.** If the planner alone solves Classic, a uniform ranking should still clear reliably. If the bundled ranking works independently, disabling assistance should retain most wins.

**Method.** [Test history](test_history.md#2026-12-23--opponent-replays-and-mechanics) records the 3,600 development outcomes, per-seed results and reproduction commands. I crossed zero and trained seed-31 weights with all legal moves and verified endgame play. I replayed five pairs of 250k-step Gate 1 policies with no filter against all three scripted opponents. A separate 20k-step, seed-7 comparison checked controller and headless training. Artifacts are under `bench-out/review-20261223/`.

**Results and surprises.** The uniform assisted player timed out 96 times and was caught four times. The trained unfiltered player died 100 times in 12–14 moves. Together they cleared 100/100. F1 cleared 446/500 on Classic compared with F0’s 175/500. Only 5 of 54 F1 captures had at most 20 pellets left. No F1 Classic capture began with a live timer at 1. All 1,000 initial bundle and seed-31 rows matched after the mechanics changes. The 20k-step controller and bench matched weights and episode scores and lengths.

**Decision [Inference].** Keep the reference defaults. This replay compared frozen checkpoints on previously used games, with exploration during original training coupled to episode length. Follow [the review](CORE_REVIEW_2026-12-23.md) before enabling alternating learners. Inspect local policy-schema and observation-reuse branches first.

**Lesson.** A high assisted win rate and a low exploratory win rate can coexist. Hold Pac’s action set and clipping constant when changing opponents. A ghost policy must carry parameters across episodes to measure adaptation.

## 2026-12-23 — Phase 1 browser policy compatibility

**Hypothesis.** An imported schema-8 policy should select the same moves in AI Watch and headless inference given the same board, action filter and tie stream. A maze change should require clearing a trained or imported policy before another maze ID can appear on its saved weights.

**Change.** Reviewed `a9fc26a` (schema reader, parity and exact resume) and `9441200` (decision reuse and its resume state). Brought the schema reader and selected GUI and evaluator changes into the current review worktree. The GUI validates before replacing the linear agent, selects its feature flags and action sets from the file, and starts a board with the saved maze and ghost count. A tabular import now selects its saved maze too. The maze selector requires confirmation to clear trained or imported weights. Changing algorithms invalidates a pending import. The fixed-environment planner and lookahead tools use the same metadata reader.

**Validation.** `src/App.test.tsx` compares every action in one seeded Classic game using a synthetic schema-8 policy and exercises the maze confirmation and pending-import paths. The first parity check exceeded Vitest's five-second limit because it rendered after every move. Batching the browser ticks retains the action-by-action comparison. In a separate headless replay, the saved Gate 1 F1 seed-31 checkpoint produced 93 clears and seven captures on seeds 153000000–153000099 with play filter `none`. All 100 rows matched the review log on seed, outcome, steps and pellets remaining. Replay JSON is at `/tmp/pac-phase1-schema8.json`. All 428 tests passed on Node 22.23.5.

**Decision and lesson.** Apply the serialized feature contract before the first observation, including observations made by the Q-value overlay. A successful schema read establishes the shape of the model. Exact experiment reuse still needs a maze geometry fingerprint and comparison of the effective recipe, and exact resume needs the branch's training-state work reconciled with the review changes.

## 2026-12-24 — Phase 1 maze identity, recipe checks and exact resume

**Hypothesis.** An altered maze or training input should cause a run-reuse refusal even when the run's seed and step count match. A checkpoint taken mid-episode should produce the same policy and deterministic logs as an uninterrupted run.

**Change.** Integrated the training-state code from `feat/policy-schema` at `a9fc26a` while preserving the review's input checks and mechanics fixes. Policies now carry their maze geometry and rules version. New run manifests bind the checkpoint hash to the resolved environment, features, requested and effective filters, clipping, hyperparameters, reward, opponent, evaluation settings, seed, limits, warm-start source and training code. The launcher passes the same flags to training and reuse preflight. Exact resume checks the fixed recipe before changing artifacts, then restores the current board, RNGs, n-step buffer, learner, counters and scheduled evaluations. It trims provisional stop-only evaluations and CSV rows past the snapshot. `transferPolicy=` explicitly starts a new run across geometry or rules versions.

**Validation and artifacts.** A schema-8 linear run (Gate 1 F1 seed-31 source, training seed 43, four-step returns, all legal actions) stopped at 7,301 of 20,000 steps. All 14 weights, 199 episode rows except throughput, and 10 evaluation rows matched the uninterrupted run. The reuse check accepted that recipe and refused a clip change from 0 to 100. See `/tmp/pac-phase1-final.m5mdbO/`. A separate tabular run (seed 5, three-step returns) was killed at its 5,000-step snapshot. After adding a torn CSV row, it resumed to 7,000 and matched the uninterrupted table, environment state, RNG, counters, 135 episode rows except throughput, and evaluation rows. See `/tmp/pac-phase1-crash.9FNaSW/`. All 450 tests across 39 files, typecheck, lint, the production build and planner launcher syntax checks passed on Node 22.23.5. Vite retained the existing optional CNN chunk size warning.

**Failure and correction.** The original branch's automated kill fixture waited on subprocess stdout and timed out in this environment. The regression suite now uses a bounded snapshot fixture with a missing manifest and torn rows. The separate kill smoke observed the snapshot file directly. A refused resume initially lost its stderr diagnostic when the process exited immediately. Throwing the validation error preserved the message. TypeScript also caught an ambiguous filesystem overload in the implementation fingerprint helper. Specifying UTF-8 fixed it.

**Decision and lesson.** Retain the existing training defaults. Archived runs can still be compared using their available evidence. Reuse requires a complete recipe, and exact resume requires the integrated training-state schema with the same training implementation and runtime. A policy export is sufficient for inference or a warm start. Resuming in the middle of an episode also requires the optimizer, RNG positions, simulator state and the boundary of each persisted log.

## 2026-12-25 — Apply opponent and dynamics edits between boards

**Hypothesis.** A Classic → Hybrid → Classic change during active training should keep each transition, including the terminal update, under one opponent. Hybrid should use all legal moves when the requested route filters are unsupported. The TD clip should remain 100 throughout the default linear run.

**Change.** The app stages board settings in `useGameEnv` and applies them in `TrainingController.startEpisode()`, shared by training, AI watch and human play. The terminal update and episode accounting run before applying the next board's settings. Starting a board clears pending returns. Applying different settings starts a fresh telemetry segment and invalidates greedy evaluation from the previous settings. Telemetry shows the active opponent, queued edits, requested and effective train/play filters, and clip. Clipping derives from the requested training recipe and the bench still accepts an explicit `tdClip=` override. Route-guard validation stays in place.

**Validation and artifacts.** The app regression exercises ten training moves, with two Classic boards, one Hybrid board, and the first move of the restored Classic board. It checks the opponent for each move, the Hybrid legal-action candidates, the terminal bootstrap mask, pending-return discard calls, segment changes, and clip 100 on all ten updates. A separate hook test stages a personality, reward, episode limit and power-pellet change. Three 20-step headless runs confirmed that an unsupported three-ghost board kept clip 100 with both filters off, while an explicit clip of 0 kept the Classic filters active. The logs and manifests are under `/tmp/pac-phase2-boundary.VkKPrq/`. All 451 tests, typecheck, lint and the production build passed on Node 22.23.5. Vite retained the existing CNN chunk-size warning.

**Failure and correction.** Lint rejected a render request inside the frozen watch setup effect. The watch now starts its board inside the first interval callback and checks compatibility before it makes a decision. An existing guard test asserted that unsupported dynamics drop clipping to zero. The replacement assertion preserves the same clipping when the filter falls back to legal moves.

**Decision and lesson.** Treat the board boundary as the point that commits configuration and starts a new metric series. Report the requested planner separately from its effective action set so an opponent comparison exposes a fallback. The earlier clip-zero behavior for incompatible linear bench configurations is available through the explicit override.

## 2026-12-25 — Strict step order and exhaustive endgame oracle

**Hypothesis.** A strict board should account for power pickup and every
remaining contact before awarding a clear or timeout. A timer of 1 should
describe the full upcoming tick. The legacy branch should reproduce archived
games, and the bounded strict search should agree with exhaustive full forks
when enumeration fits the same budget.

**Change.** Added opt-in `rulesVersion=2` to the engine, browser, headless
trainer and frozen evaluation. The engine reports a single clear, capture or
timeout outcome. Version 2 ticks frightened and release timers at the end of
the step, retains contact on the final-pellet tick, and awards the clear before
a coincident timeout. Version 1 keeps its original order and remains the
default. Strict observations add exact per-ghost timers, and the CNN timing
layout adds two planes. Existing packed keys and frozen feature vectors keep
their shape. Strict survival search skips the incomplete legacy state key and
credits a timeout with only the moves survived. The validated route guard still
runs on v1.

**Validation and artifacts.** All 468 tests across 41 files, typecheck, lint,
the production build and diff checks passed on Node 22.23.5. Vite retained the
CNN chunk-size warning. Engine tests cover regular and power pellets, timers,
swaps, two ghosts and cap contact at speeds 0, 1 and 2. The oracle and planner
matched action scores on 12 short Hybrid endgames at five moves, two samples
and up to 160 nodes per action and sample, using each version's objective.
Two mirrored one-tick fixtures showed the legacy timeout tie and the strict
clear preference. Strict save, resume from 45 to 90 steps, and reuse
preflight passed in `/tmp/pac-strict-smoke.m8uT3B/`. The browser latency of
strict search was outside this check.

**Measured result and surprise.** [Test history](test_history.md#2026-12-25--paired-legacy-and-strict-rule-replays)
records 600 matching archived legacy rows and the paired v2 outcomes. Strict
clears rose from 446 to 452 across the five frozen F1 policies, with 42 gained
and 36 lost. None of the strict captures in this panel occurred on a board
with zero pellets remaining. The experiment changes both terminal and timer
rules and cannot attribute the result to either mechanism on its own.

**Decision and lesson.** Keep v1 as the reference and v2 opt-in. An engine
outcome carries more information than the remaining pellet count. Preserve
historical planning semantics for archived runs, and compare new pruning
or terminal values against a full-fork oracle before enabling them for play.

## 2026-12-29 — Independent learning against fixed ghosts

**Question.** Does the nine-feature learner use ghost and pellet signals, and does training beat a fixed local rule? Predicted at least ten points lost against Classic v1 and v2 without ghost or pellet inputs. After seeing those ablations, predicted a five-point advantage over a new local control before running it.

**Method.** [Review](LEARNING_REVIEW_2026-12-29.md) and [counts](test_history.md#2026-12-29--independent-play-controls). Ran scripts/review-natural.ts on five archived A policies, 100 paired boards, three opponents and two rules versions. The control weights for danger at distances one and two, pellet approach and reversal were −8, −4, +2 and −1. Protocol and raw rows are in bench-out/natural-20261229/. Typecheck, lint and 468 existing tests passed. The control rerun reproduced 12,000 earlier rows.

**Result.** Both ablations cost over 30 points on Classic. The follow-up prediction failed. The learned mean trailed the control by 2.4 points on v1 and 2.2 on v2. Both intervals include zero. Heatmap v1 showed the largest deficit. This panel was reused and the tree dirty.

**Decision and lesson.** Freeze the rule as a baseline and test motion-aware learning on all legal actions. No defaults changed. Removing an input demonstrates dependence on that input. A matched fixed rule tests what fitting its weight contributed.

## 2026-12-29 — Match exploration across strict rule training runs

**Hypothesis.** Fresh strict v2 training with matched exploration can clear at least two percentage points more development games than the fixed rule. Ported the optional step schedule and separate episode RNG from the observation-reuse worktree to the strict bench. Included settings in recipe validation and saved RNG and exploration counts for exact resumes. Defaults remain episode based.

**Validation.** See test_history.md for flags and bench-out/natural-strict-1798601633 for artifacts. The 50k smoke runs for 31, 43 and 89 requested 26.03% exploration. Setting evalEvery=0 suppressed final evaluation as well, so five fresh 250k runs used a cadence above the episode count. Typecheck, lint and 469 tests passed, including a mid-game split at 1,501 steps resumed to 4,600.

**Result and decision.** Every policy cleared 69/200 versus 68/200 for the rule on the shared open panel. The gain of 0.5 points misses the target. Identical results across seeds make pooling misleading. Keep the baseline and next test observable motion and geometry with the schedule held fixed. No production changes.

## 2026-12-30 — Does observing ghost motion improve independent play?

**Hypothesis and change.** Test the two-point improvement threshold against both A and fixed. Schema 12 learns six additional weights from ordinary rewards for local exits, proximity in narrow space, heading toward and away from the candidate tile, nearby frightened time and pellet pickup after a stall. The player ranks all legal moves. The bench rejects route features and filtered training or play. No ghost simulation, teacher or route search was added.

**Validation and result.** See test_history.md for the paired strict v2 design and bench-out/motion-1798662819 for logs and policies. Reloaded checkpoints reproduced all five final clear counts. The early 50k results did not hold at 250k. The motion arm gained 146 and lost 150 clear outcomes against A across the paired runs. The difference was inconclusive and missed the threshold.

**Surprise and decision.** Across the first 20 boards per member, removing one new weight at a time at the same observed states with identical tie draws changed 4, 58, 55, 66, 0 and 1 decisions respectively out of 32,790 multi-option decisions. These are local sensitivities, not counterfactual full-game outcomes. All members penalized oncoming headings and rewarded receding ones. Keep this model opt-in. Test nonlinear combinations of these observations next. Measure whether a signal changes consequential decisions before adding more inputs.

## 2026-12-30 — Establish Phase 3 search-feature and clipping references

**Hypothesis.** Adding five search-derived inputs would improve 50k clears
over nine features with clip 0, under the same strict-v2 training recipe.
A tie or decline would refute the screen hypothesis. Compare clip 100
against clip 0 separately with the same 14 inputs.

**Method.** Started from a clean detached copy of `4c47c23` and left the
concurrent motion-feature edits in the main checkout outside this comparison.
Used the December 29 step-based schedule, split episode RNG, five training
seeds, two Classic ghosts and the 200-game development panel. The exact
arguments were saved before training in
`bench-out/phase3-20261230-screen/protocol.txt`. The preflight caught the
dependency symlink appearing as untracked. Only the clone's local exclude
file changed to account for it, and the source cleanliness check then passed.

**Observed.** [Raw counts](test_history.md#2026-12-30--strict-50k-search-feature-and-clipping-screen)
show 356, 867 and 829 clears per 1,000 evaluations for A, F and Fclip.
Frozen replay counts matched the training bench. Clip 100 lost 38 net
clears and increased timeouts from one to 33. Thirty-two timeouts came from
one member. The two CNN test timeouts in the parallel check passed on a
separate nine-test run. Typecheck and the full 469-test rerun passed with the default test timeout raised to 30 seconds.

**Interpretation and decision.** The early advantage supports F as a
search-assisted reference at this budget. It does not establish that Pac
can learn the same decisions directly from local observations. The clipping
result warrants tracking timeout breakdown by training seed. Keep current
production defaults and carry the reference into the independent-learning
comparison. Both arms use the same fixed development games and stop at 50k.

## 2026-12-31 — Test nonlinear motion scoring against the linear controls

**Hypothesis and setup.** A shared reward-only Q network should improve clear rate by at least two points over A, linear motion and fixed, with fewer captures, at most half a point more timeouts and gains in four of five seeds. The new training script uses the same 15 measurements and legal actions. See test_history.md for hyperparameters, RNG streams and panel. The optimizer, replay and reward units also changed, so this comparison cannot isolate network architecture.

**Observed.** Training finished for all five members. The frozen models cleared 72/1,000 versus linear motion's 341/1,000. Seed 31 provided 70 wins. On the first 20 boards per member the neural policies reversed on 6,011/41,332 decisions and spent 9,304 decisions at least 32 steps past pellet collection. Motion reversed on 1,256/32,923 and stalled on 600. The diagnostic was exploratory and followed the outcome analysis. Full rows and probe are under bench-out/neural-1798663480. Replaying the five stored models in experiments/neural-20261230 reproduced all rows byte for byte. Validation included 492 passing tests, typecheck, lint and build.

**Interpretation and decision.** The result misses every promotion requirement. Reversals and long gaps suggest unstable progress, though the trajectories differ and these counts cannot establish causality. Keep defaults unchanged. Compare checkpoint trajectories across seeds before changing rewards. A single attractive seed would have concealed the regression.

## 2026-12-31 — Locate the neural policy regression across checkpoints

**Hypothesis and setup.** At 250k at least four seeds would reverse and stall
at rates two points or more above their 50k rates. Added an optional
diagnostic output to the frozen evaluator and replayed all 25 checkpoints
on the original development games. Saved the protocol, checkpoint hashes,
code patches and game rows in `bench-out/neural-intervals-20261231/`.

**Observed.** [Paired checkpoint results](test_history.md#2026-12-31--neural-motion-checkpoint-replay)
show that only three seeds met both thresholds. Most of the early clear loss
came from seed 71, which dropped from 85 to zero by 100k. Seed 31 fell from
62 clears at 100k to one at 150k, then recovered to 70. Seed 89 spent about
a quarter of its decisions in a stall at both endpoints. All five final
outcome files match the archive byte for byte. The first-20-game diagnostic
totals also match the original probe. Typecheck caught a numeric observation
field passed to a branded action helper. The evaluator now tracks the previous
legal action directly. A second full replay with that change matched every
outcome and diagnostic row. Typecheck, lint and all 492 tests passed.

**Decision and lesson.** The early loss and partial recovery suggest changing
action rankings during training. These trajectory counts cannot identify which
updates caused them. Next compare Q margins at identical junctions from the
50k trajectories before changing rewards. Keep the 250k scoring rule and the
production defaults. Verify likely failure modes on the same states before
using aggregate decision rates to explain them.

## 2026-12-22 — Policy files choose their own agent and environment (phase 2A, part 2)

**Context and hypothesis.** Every caller built a linear agent from its own
guess of the feature flags and then asked `load()` whether the weights fit. The
GUI always guessed the nine default features, so it could not load the archived
schema-8 policies. It also ignored the file's maze, and the environment falls
back to the first maze when an id is unknown. Hypothesis: reading and checking
the file's metadata first fixes this without changing any run that already
worked.

**Change.**

- `src/rl/policySchema.ts` validates a file (schema 6–9, features, maze, ghost
  count, action sets, weight count) and gives a reason for each refusal.
  `buildLinearAgent` then builds the matching agent.
- GUI: loading a linear policy replaces the agent and sets the maze, ghost
  count and features from the file. A refused file changes nothing. Switching
  algorithm returns to the default features. Exploration settings are kept, and
  Reset Q restores the preset action sets, both as before.
- `overnight-bench.ts`: with `loadPolicy`, the maze, ghosts and features default
  to the file's. A flag that contradicts the ghosts or features aborts. An
  explicit different `maze=` warns and continues, as a deliberate transfer. An
  unknown `maze=` now aborts for every run.
- The diagnostic scripts use the same loader and refuse a policy trained on a
  maze or ghost count they do not run. `loadAgent`, used by the lookahead tools
  and the capture collector, accepts only default-feature classic policies with
  two ghosts.

**Validation.**

- Bench against an export of `d05797d`, 20k steps, 50 eval games. Weights and
  non-timing summary fields were identical in all four pairs. Hashes are the
  first 8 hex digits of SHA-256 over the compact JSON weights, so they are not
  comparable with the hashes in the previous entry.

| Run | Weights, old = new |
|---|---|
| defaults | bd5970b1 |
| `routeGuard=0` | 60ad741f |
| warm start, `linear-endgame-seed31.json` | 068b3333 |
| warm start, schema 8 (old code needs `escapeFeatures=1`) | 7d1949ad |

- The old bench refused the schema-8 file without the flag. The new one refuses
  an unknown maze, `escapeFeatures=0` on that file, and `ghosts=3` on a
  two-ghost file.
- The capture collector wrote byte-identical output (2 games, 4 rows).
- Browser: `bench-out/indep/gate1/f1-31` loaded with the Q-value view open,
  saved back with identical weights, trained further as schema 8, and won 46 of
  50 unfiltered evaluation games. A copy relabelled `corridors` with one ghost
  moved the board there. A copy with an unknown maze was refused.
- Learning smoke passed (200/200). Typecheck, lint, tests and build pass.

**Failures and surprises.**

- The shipped-policy GUI test held the watch callback from before the load.
  Loading now restarts the watch loop, so the test takes the latest callback.
- With the machine at load 50–60 from other jobs, full test runs timed out in a
  different UI test each time. Those files passed when rerun with two workers.

**Limitations.** The migrated diagnostic scripts other than the collector were
typechecked but not rerun against their old output. Tabular files still take
only their ghost count from the file, not their maze.

**Decision.** Use `policySchema.ts` for every linear policy file. No training
default changed.

**Remaining 2A work.** GUI-controller versus bench parity test; warm starts
versus reproducible resumes; next-observation reuse with its own benchmark.

**Lesson.** A file that records how it was made should configure its reader.
When each reader guesses, a wrong guess is either an unexplained refusal or a
run on the wrong environment.

## 2026-12-22 — The GUI and the bench train identically (phase 2A, part 3)

**Context and hypothesis.** `overnight-bench.ts` has its own copy of the
training step, the evaluation loop and the setup. The GUI uses
`TrainingController`. Nothing checked that the two agree, so a change to one
could make bench evidence wrong for the GUI. Hypothesis: from the same seed they
give the same moves, weights and evaluation results. Any difference would refute
it.

**Change.** `src/benchParity.test.tsx` renders the real app, clicks Start, Save
policy and Evaluate, and runs the real bench as a separate process. Both train
for 3,000 steps, which includes one target-network sync, then play 50
evaluation games. It compares:

- every logged move: positions before it, action, reward to two decimals, done
- each finished episode's score and length
- the saved policy: exact weights or Q-table, visit counts, exploration rate and
  action sets
- evaluation average score, average length, wins and captures

The bench logs moves only when an episode ends. The unfinished last episode is
therefore checked through the policy alone.

**Result.** No difference in any of the four setups:

| Setup | Seed |
|---|---|
| Defaults: guarded linear | 7 |
| Tabular | 31 |
| Warm start, escape features, unfiltered training, filtered play | 43 |
| Warm start, `corridors` maze, one ghost | 43 |

**Can the test fail?** Eight faults were planted one at a time in scratch copies.
Each was caught by at least one setup: bench TD clip off, evaluation tie seed
changed, unfiltered next actions, one extra random draw per episode, GUI start
without reseeding, GUI start without a new board, GUI alpha 0.021, and GUI
evaluation with the training action set.

**Failures and surprises.**

- The first version recorded every environment step and ran out of memory. The
  route planner steps simulated copies of the board through the same class. The
  recorder now wraps only the app's own board.
- No single setup catches everything. The missing reseed passes at the default
  seed, and wrong play filters show only when the training and play sets differ.
- Reading the code found one difference that affects nothing: the bench stored
  each episode's exploration rate before decay and the GUI after. The bench never
  reads that list. It now uses the GUI's order.

**Validation.** All 412 tests, typecheck, lint, build and learning smoke pass.
The parity file takes about 13 s alone and runs in CI with `npm test`.

**Limitations.** Three thousand steps cannot rule out a difference that appears
only later. Endgame curriculum and other bench-only options have no GUI
equivalent and are not compared. GUI settings edited during training are not
covered.

**Decision.** Keep the two loops separate, with this test guarding them. Bench
results for these setups can be used as evidence for the GUI. No training
default changed.

**Remaining 2A work.** Warm starts versus reproducible resumes; next-observation
reuse with its own benchmark.

**Lesson.** When two copies of a loop must agree, run both real programs and
compare them, then plant faults to show that the comparison can fail.

## 2026-12-22 — Resuming a run exactly, separately from warm starts

**Context.** Continuing training from a policy file loses the decayed exploration
rate, target weights and sync counter, unfinished n-step returns, random streams,
the game in progress and all counters. Scripts and the GUI still called this
"resume". The review asked for the two to be told apart.

**Hypothesis.** If all of that state is saved, a stopped and continued run ends
exactly where an uninterrupted run does. Any difference in the final weights,
target, random streams, game, episodes or evaluations would disprove it.

**Change.**

- The bench writes `training-state.bin` at each snapshot and at the end.
  `resume=<outDir>` continues from it in the same directory. Limits may change;
  a changed training flag or default stops the resume with an error.
- Log rows written after the last snapshot are trimmed, because the resumed run
  repeats them. The manifest records each resume.
- `loadPolicy=` is unchanged and is now called a warm start. The GUI button that
  said "Resume" says "Start", since it begins a new game. The GUI has no exact
  resume.

**Validation.** `src/benchResume.test.ts` runs the real bench and compares each
continued run with an uninterrupted one.

| Setup | Stops (steps) | Total | Result |
|---|---|---|---|
| Defaults: guarded linear | 1,501 and 3,207 | 4,600 | identical |
| Tabular, 3-step returns, curriculum, decaying floor | 1,501 and 3,207 | 4,600 | identical |
| Warm-started 14-feature linear, 4-step returns, original file deleted | 1,501 | 3,200 | identical |
| Tabular, SIGKILL after a snapshot | wherever killed | 2,000 more | identical |

In the first three, a warm start from the same stop gave different agent state. A
separate manual check, default setup stopped by SIGTERM at 255,000 steps and
continued for 3,000, gave the same policy file as an uninterrupted run. Runs of
40,000 steps with the code before and after this change gave the same policy,
episodes and evaluations for linear and tabular.

**Can the test fail?** Twelve faults were planted one at a time in scratch copies,
such as a lost target network, sync counter, n-step buffer or random stream.
Each was caught; an unmodified copy passed.

**Failures and surprises.**

- No single setup caught every fault. Lost n-step returns show only with
  `nStep` above 1, for example.
- Stopping runs a final evaluation, so a continued run has one extra row in
  `evals.csv` per stop. It does not affect training.

**Limitations.** Runs stopped before this change have no saved state and can only
be warm-started. A run with `snapshotEvery=0` that crashes cannot be resumed. Runs
that write diagnostic logs save no state. If the code changed between stop and
resume the bench warns but continues, so exactness is then not guaranteed.

**Decision.** Use `resume=` to extend or recover a run and `loadPolicy=` to begin
a new one from old weights. No training default changed.

**Remaining 2A work.** Next-observation reuse with its own benchmark.

**Lesson.** A policy file is not a checkpoint. Prove a resume by comparing it with
a run that never stopped, not by checking that it loads.

## 2026-12-23 — Reusing the next observation in training (phase 2A, last part)

**Context.** Each step computes the observation and allowed moves of the state it
reaches, for the learning update. Both training loops then computed them again to
choose the next action. Evaluation also repeated the observation. The review
asked for the cost to be measured before adding workers.

**Hypothesis.** The repeat is a sizeable share of training time, and reusing the
first result changes nothing else. Any difference in the policy, episodes or
evaluations would disprove the second part.

**Baseline profile.** In one 150,000-step run each, the repeated observation took
26% of step time for linear and 19% for tabular. Computing the allowed moves
twice took another 24% and 8% in total, about half of which is the repeat.

**Change.** `trainingController.ts` and `overnight-bench.ts` pass the last step's
observation and allowed moves to the next step.

- The GUI trainer keeps them only within one frame's batch. It drops them at an
  episode end, after a render callback and between frames, so manual play, resets,
  settings changes and loaded policies always get a fresh look.
- The bench keeps them until the episode ends. Nothing else in it moves the
  training board, and evaluations use their own.
- `training-state.bin` now holds the carried decision, so `resume=` stays exact.
  Files saved earlier still work; the resume computes it from the board.
- Both evaluators use the observation returned by the step.
- `planner-eval.ts` is unchanged. Its recorded decision latency includes the
  observation, so reuse would break comparison with saved runs.

**Result.** CPU time per process less 0.99 s startup, five alternating rounds,
median of the paired changes against the old code:

| Run | Old CPU | Observation only | Observation and moves |
|---|---|---|---|
| Linear, 100,000 steps | 5.98 s | -21% | -32% (-30 to -33) |
| Tabular, 150,000 steps | 5.07 s | -15% | -18% (-16 to -22) |
| Linear evaluation, 12 games | 6.74 s | -2% | -3% (-5 to +3) |

An earlier six-round comparison by elapsed time, 250,000 and 300,000 steps, gave
-39% for linear and -23% for tabular, but its rounds varied more.

**Validation.**

- Old and new code gave the same policy, episodes and evaluations in every run
  above, and in five 30,000-step setups: defaults, no filter, endgame filter,
  4-step returns, and tabular with curriculum and 3-step returns.
- New tests compare each decision with a fresh look at the board across batches,
  a manual move, a reset, a settings change, a render callback and frames.
- Five faults planted one at a time in scratch copies, such as keeping the
  decision between frames or after a callback, were all caught.

**Failures and surprises.**

- Evaluation gains nothing measurable. Its time goes to the route search, not
  the observation.
- Other jobs loaded the machine (load average about 30 on 20 cores), and elapsed
  times for the same run varied by up to 1.8 times. CPU time was much steadier.
- The first version of the frame test failed because Node has no
  `requestAnimationFrame`, so it "caught" every fault. Those results were
  discarded and the faults rerun after the test passed on correct code.
- The first version broke exact resume in one detail: each stop repeated a
  decision, so the saved count of route decisions ended 1 too high per stop.
  Weights and games were unaffected. `src/benchResume.test.ts` caught it.
- A sixth setup used a flag the bench ignored and simply repeated the defaults.
  It is not counted.

**Limitations.** Percentages come from one loaded machine. The GUI trainer has the
same change but its speed was not measured.

**Decision.** Keep the reuse of both. No training default changed. Phase 2A is
complete; the arm comparisons are next. Faster evaluation would need a cheaper
route search.

**Lesson.** On a shared machine, compare CPU time in alternating pairs. Check that
a new test passes on correct code before trusting the faults it catches.

## 2026-12-24 — Which escape inputs and training filter work best (phase 2B)

**Context.** Gate 1 showed that five escape inputs let a policy clear 85-95% of
boards with no filter. It did not say which part mattered, whether several such
policies would do better together, or how clipping and a training filter interact
with the inputs.

**Hypotheses.** (1) A majority vote of the five archived policies beats the best
one chosen on other games. (2) Escape depth alone keeps most of the benefit.
(3) Clipping the learning error at 100, and training behind the endgame filter,
each improve unfiltered play.

**Setup.** Six arms, linear, 250,000 steps, seeds 31/43/59/71/89. Reward,
discount, target sync and step cap are unchanged. Exploration now depends on steps, not
episodes (.30 to .07 over 250,000 steps, floor .05), and boards and exploration
have separate random streams, so arms with one seed play one list of boards.

| Arm | Escape inputs | Training filter | Clip |
|---|---|---|---:|
| A | none | none | off |
| B (reference) | all five | none | off |
| C | depth only | none | off |
| D | all five | none | 100 |
| E | all five | endgame | 100 |
| F | none | endgame | 100 |

Each policy played games 153000000-153000999 three ways: no filter, verified
endgame filter, escape filter. This panel had been opened before, so these are
development results. A 50,000-step screen on three seeds came first, for cost and
stability only. The 250,000-step runs continue the screened runs exactly.

**Changes.** `escapeFeatures=depth` (schema 10); `epsSteps`/`epsEnd`,
`splitStreams` and exploration counts in the bench; voting in `planner-eval.ts`;
`scripts/arms-2b.sh`. Two fixes to the tools: code provenance no longer fails on a
symlinked `node_modules`, and the paired report accepts arms whose environments
differ only in the policy inputs their schema names. It rebuilds each fingerprint
to check this.

**Validation.**

- Four older recipes trained identically before and after the change. A state file
  saved by the previous commit resumes in the new code.
- The archived policies replayed all 5,000 recorded 174M games exactly.
- Every run's settings, checkpoint and game set were checked before use. The
  report still rejects an environment with a different step cap.
- 431 tests, typecheck and lint pass.
- Artifacts: `bench-out/arms-2b/` (`reports/`, `50k/`, `250k/`, `eval-*`, `vote/`,
  `browser/`). Tables are in `test_history.md`.

**Result: voting.** Hypothesis 1 is rejected. The vote cleared 909 of 1,000 on each
panel. Seed 71, chosen on 153M, cleared 949 on 174M: the vote is 4.0 points worse
(95% interval -6.0 to -2.0). It beats only the two weakest members.

**Result: arms,** clears / captures / timeouts of 5,000:

| Arm | No filter | Worst seed | Verified endgame filter |
|---|---|---:|---|
| A | 1,669 / 3,331 / 0 | 30.9% | 4,985 / 9 / 6 |
| B | 3,624 / 1,320 / 56 | 42.2% | 4,963 / 12 / 25 |
| C | 4,674 / 323 / 3 | 90.5% | 4,982 / 9 / 9 |
| D | 4,539 / 449 / 12 | 89.4% | 4,989 / 8 / 3 |
| E | 4,944 / 42 / 14 | 98.5% | 4,970 / 22 / 8 |
| F | 0 / 5,000 / 0 | 0% | 4,990 / 0 / 10 |

- Without a filter: C beats B by 21.0 points (19.7 to 22.3), clipping adds 18.3
  (D against B, 16.8 to 19.6), and the training filter adds 8.1 more (E against D,
  7.0 to 9.2). Depth alone beats all five inputs plus clipping by 2.7 (1.5 to 3.9).
- With the verified endgame filter every arm clears at least 99.3%. E is 0.4 points
  below D (-0.8 to -0.02), and the same amount below F, where the interval includes zero.
- Cost: B trains at about 21,500 steps per CPU second, C at 35,700 (40% less CPU),
  E at 19,800. In the browser, without a filter, one action choice takes C 29-34%
  less time than B at p95 (about 27 against 40 microseconds). All five inputs add
  about 8 microseconds on average, depth alone about 2.

**Failures and surprises.**

- B was meant to resemble the Gate 1 policies and is 17.6 points worse than them on
  the same games. Its weights are not unusually large. Seeds 43 and 59 are the
  weak ones (511 and 422 clears). The exploration schedule, random streams and
  board lists all changed at once, so the cause is not known. Unclipped training
  with all five inputs is therefore fragile, and gains over B look larger than
  gains over Gate 1: E +8.8, C +3.4, D +0.7 (interval includes zero).
- E's 5,000 unfiltered games are identical to its escape-filtered games. It has
  learned to obey the filter. It still needs the escape search for its inputs.
- F clears nothing without a filter. E and F both learned almost no weight for
  nearby ghosts, because the filter made that input irrelevant in training. E can
  still see danger through the escape inputs, F cannot.
- F's five policies play identically, and A's five play only three different ways.
  Their training seeds are not five independent results.
- Behind the endgame filter about 35% of training decisions had one allowed move,
  so only 10% were random choices, against 16% in the unfiltered arms.

**Limitations.** One opened panel. The machine was running other jobs, so the
browser figures are not the idle measurement the plan asked for; arms were
interleaved on the same states, so the ratios are more reliable than the times.
C and D differ in two ways (inputs and clip), so that comparison has no single cause.

**Decision.** E is the research candidate. C is kept as the cheaper one, since it
loses nothing to B and passes the 25% latency rule, although the saving is
hundredths of a millisecond per move. No default changes: the plan excludes it
at this stage, and with the production filter on no arm gains 2 points. Drop
voting. Untested: depth alone with E's filter and clip.

**Lesson.** A filter used in training hides what the policy failed to learn. Always
score a policy without it. Recheck the reference arm against its archive before
quoting gains over it.

## 2026-12-25 — Escape depth alone with the endgame training filter (arm G)

**Context.** Phase 2B left one combination untested: arm C's single input (escape
depth) with arm E's training filter (endgame) and clip (100). E was the candidate
and C the cheaper option.

**Hypotheses,** stated before the results. Without a play filter, G clears more
boards than C, and is within 0.5 points of E. If the second holds, G replaces E.

**Setup.** `scripts/arms-2b.sh full` with a new arm G. Steps, seeds, exploration,
games and play filters are those of the 2026-12-24 entry. G was trained straight to
250,000 steps, with no 50,000-step screen.

**Validation.** All five runs passed `check-run.ts`, and every evaluated checkpoint
matches its training run. The existing 30 runs were checked again and accepted. The
paired reports are `bench-out/arms-2b/reports/250k-*-{B,C,E}G.md`. Only the arm
script changed, so the test suite was not rerun.

**Result,** clears / captures / timeouts of 5,000, and G's paired difference in
clear rate, in points with a 95% interval:

| Play filter | G | Against E | Against C | Against B |
|---|---|---|---|---|
| None | 4,941 / 26 / 33 | -0.06 (-0.72 to 0.64) | +5.3 (4.4 to 6.2) | +26.3 (25.2 to 27.5) |
| Verified endgame | 4,990 / 1 / 9 | +0.40 (-0.02 to 0.86) | +0.16 (-0.10 to 0.40) | +0.54 (0.18 to 0.88) |
| Escape | 4,921 / 26 / 53 | -0.46 (-1.20 to 0.26) | +0.58 (-0.14 to 1.28) | +9.8 (8.7 to 10.9) |

- Without a filter G's worst seed clears 98.4%, against 98.5% for E and 90.5% for C.
- G has fewer captures than E (26 against 42) and more timeouts (33 against 14).
- G trains with about 30% less CPU than E and 25% more than C.

**Failures and surprises.**

- E plays exactly as if the escape filter were on. G does not: 318 to 636 of each
  policy's 1,000 games differ, and it clears slightly more without that filter
  (4,941) than with it (4,921).
- Like E and F, G learned almost no weight for nearby ghosts. The depth input
  carries the danger signal.
- The first cost measurement ran beside the evaluations and was two to three times
  too slow. It was discarded and repeated.

**Limitations.** The first hypothesis holds. The second holds for the estimate only:
the interval does not rule out a loss of up to 0.7 points. The panel is the same
opened one. The machine was still busy during the cost measurement. G's browser
latency was not measured; it computes the same inputs as C.

**Decision.** G replaces E as the research candidate, by the rule set beforehand. E
stays as the comparison. Defaults are unchanged: with the production filter G gains
0.54 points over B, below the required 2.

**Lesson.** Once training used the filter and clip, the other four escape inputs
added cost and no measurable clears. Retest which inputs matter after changing the
training recipe.

## 2026-12-29 — Phase 3 cost pilot: labels for which risks pay off

**Context.** Phase 3 of the December 17 review needs labelled learner decisions.
Before sizing that dataset, a 100-game pilot measures what one state costs and
whether eight futures per move give usable labels.

**Hypotheses,** written before the pilot ran. (A six-game smoke test had already
shown about 10 ms per state, so cost is measured, not predicted.)

1. For at least 10% of arm B's risky decisions (the chosen move is not one of the
   longest escapes), another move lowers the 16-step capture risk by 25 points or more.
2. Choosing the move with eight futures keeps at least 80% of the risk reduction
   that 32 futures find, scored on 32 other futures.
3. For arm G such decisions are under 1% of all decisions.

**Setup.** New collector `scripts/collect-risk-data.ts`. The five B and five G
policies each played the same 100 new games (seeds from 181000000, not used before)
with no play filter. Up to four random decisions of each kind were kept per game:

- risky: the chosen move is not one of the longest escapes;
- stall: 30 or more steps since the last pellet;
- junction: three or more legal moves;
- ordinary: the rest.

The kind never depends on how the game ended. Every legal move was then played for
16 steps under the same ghost seeds, continuing with the same frozen policy. A
future still running at step 16 is marked `cut`, not counted as survival to the end.
The run with 8 futures measured cost; a second with 64 measured label quality.
Averages are weighted back to how often each kind of decision occurs. Games 0–59 are
for training, 60–79 for calibration and 80–99 for development, fixed by game number.

**Validation.** `src/riskStates.test.ts` checks that labelling does not disturb the
source game, that more futures only extend the same list, and that the cheap fork
plays like the full one. The 8-future file is an exact prefix of the 64-future file in
all 1,000 games. Typecheck and lint clean, 433 of 433 tests. Data and report:
`bench-out/risk-pilot/`.

**Result.**

| | B | G |
|---|---:|---:|
| Clears / captures / timeouts of 500 | 348 / 140 / 12 | 494 / 6 / 0 |
| Labelled states | 7,132 | 5,922 |
| Simulator steps per state, 8 futures | 294 | 286 |
| Milliseconds per state, 8 futures | 15.9 | 7.4 |
| Bytes per state, raw / gzipped | 1,781 / 75 | 1,755 / 76 |
| 16-step capture risk of the chosen move | 0.73% | 0.05% |
| Decisions where another move cuts that risk by 25+ points | 0.51% (0.32 to 0.75) | 0.01% (0.00 to 0.03) |

1. **Rejected.** 4.6% (3.4 to 5.8) of B's risky decisions have such a move, not 10%.
2. **Held.** Eight futures keep 91% (83 to 97) of the reduction that 32 find for B.
   Stalls keep only 57%, from eight states, so that figure is weak.
3. **Held.** 0.01% for G: nine such states in 5,922.

**Failures and surprises.**

- Only 40% of B's avoidable risk is in decisions where it took a shorter escape. 38%
  is in ordinary corridor moves. A model that acts only on escape disagreements would
  miss most of it.
- With 32 futures, the best single move removes about 46% of B's 16-step risk. Taking
  the longest escape instead removes about 11%.
- The report script crashed on G's rare kinds, where some resamples had nothing to
  divide by. Fixed; B's figures were not affected.

**Limitations.** Times are wall-clock on a shared machine with five jobs running. The
16-step windows overlap, so one capture is counted at several decisions, and these
percentages do not convert to games won. "Successful risky moves" were not sampled
separately; the source game's outcome is stored instead.

**Decision.** Cost does not limit this dataset. Collect from B; G has almost nothing to
learn from at this horizon. A sensible size is 1,000 games for each B policy with up
to 20 decisions of each kind: at most 400,000 states, under two CPU hours and about
0.7 GB raw. Before collecting or fitting, play full games where B picks its
move from the eight-future labels themselves. That is the best a model of these labels
could be expected to do. If it does not beat B by 2 points, stop there.

**Lesson.** Score a label-based choice on futures it did not see. Check where the
avoidable risk is before deciding which decisions a model may change.

## 2026-12-29 — Full games played from the risk labels themselves

**Context.** The pilot above showed that labels are cheap and that one better move
often removes near-term risk. It could not show whether that wins games. This test
gives B the labels directly at every decision, before any model is trained.

**Hypotheses and rule,** written before the run.

1. Taking the move with the fewest captures in eight 16-step futures ("lowest")
   clears at least 2 points more games than B alone, in at least four of five seeds,
   with at most 0.5 points more timeouts. If it does not, stop work on these labels.
2. It also beats the longest-escape filter, which uses escape depth alone.
3. Random replacement at the same rate does not help.

One stricter variant ("margin") changes a move only if the new one has at most one
capture and at least two fewer. New games from 182000000, 100 per policy. If the
interval for the first difference contains 2 points, extend to 200 games.

**Setup.** `scripts/risk-label-play.ts`, the five B policies, 100 shared games each.
Labels come from eight simulated futures with their own ghost seeds, never the live
game's. If the policy's own move is not captured in any of them, it is kept. The random
control uses each policy's own "lowest" change rate.

**Validation.** A test checks that the counts match the pilot's recorded labels and
leave the live game unchanged. The report requires every mode to cover the same games.
Data and report: `bench-out/risk-play/`.

**Result,** of 500 games, paired difference to B alone in points with a 95% interval
over games:

| Mode | Clears / captures / timeouts | Difference | Games gained / lost | Moves changed |
|---|---|---|---|---:|
| B alone | 367 / 123 / 10 | | | |
| Longest escape | 448 / 4 / 48 | +16.2 (11.6 to 21.0) | 114 / 33 | not counted |
| Lowest | 483 / 6 / 11 | +23.2 (19.4 to 27.4) | 121 / 5 | 0.28% |
| Margin | 475 / 8 / 17 | +21.6 (18.2 to 25.2) | 111 / 3 | 0.14% |
| Random | 333 / 164 / 3 | -6.8 (-10.6 to -3.0) | 25 / 59 | 0.22% |

1. **Held.** "Lowest" gains 3 to 56 points in all five seeds, with 0.2 points more
   timeouts. The interval excludes 2 points, so the run was not extended.
2. **Held.** "Lowest" beats the longest-escape filter by 7.0 points (4.0 to 10.0).
   It avoids most of that filter's timeouts.
3. **Held.** Random changes lose games.

**Failures and surprises.**

- Changing about one move in 360 removes 95% of B's captures.
- The gain is uneven. Seeds 31, 71 and 89 were already at 87% or more; most of it comes
  from seeds 43 and 59.
- Label play took 7 seconds per game, not the 2 seconds seen in a four-game smoke test
  of a strong seed. The run took ten minutes instead of the planned four.

**Limitations.** This is an upper bound, not a learned policy: it runs the real
simulator at every move. Only the training seeds and games listed were tried. The
random control's realized rate is a little lower than planned (0.22% against 0.28%)
because the policies with the highest rates lose sooner.

**Decision.** The rule passed: 16-step labels carry enough to win games. But B with
perfect labels clears 96.6%, and G alone cleared 98.8% on two other panels. A model
fitted for B is therefore not expected to beat G. Its value would be as a teacher for a
policy that does not use the escape search. No default changed.

**Lesson.** Test the labels in full games before fitting a model to them, and compare
that ceiling with the best policy already available.

## 2026-12-29 — The same label test on arm A, which has no escape inputs

**Context.** B with its own labels still trails G. The labels are worth more if they lift
a policy that does not use the escape search. Arm A has the nine basic inputs only.

**Hypotheses and rule,** written before the run. Same script, modes and 100 games from
182000000 as the B test, five A policies, plus G alone on those games.

1. "Lowest" clears at least 2 points more than A alone, in at least four of five seeds,
   with at most 0.5 points more timeouts.
2. "Lowest" comes within 2 points of G alone, or beats it (point estimate). Only then is
   a search-free model worth fitting, because these labels are its upper bound.

The games are reused, so this compares arms on equal games; it is not fresh evidence for B.

**Setup and validation.** Same script and report as the B test, unchanged. The report
confirmed that all modes cover the same 500 games. Data: `bench-out/risk-play-a/`;
G alone: `bench-out/risk-play-a-ref/`.

**Result,** of 500 games, points with a 95% interval over games:

| Mode | Clears / captures / timeouts | Difference to A alone | Games gained / lost | Moves changed |
|---|---|---|---|---:|
| A alone | 165 / 335 / 0 | | | |
| Longest escape | 482 / 1 / 17 | +63.4 (55.8 to 71.6) | 322 / 5 | not counted |
| Lowest | 490 / 10 / 0 | +65.0 (57.6 to 72.8) | 325 / 0 | 1.20% |
| Margin | 475 / 25 / 0 | +62.0 (53.6 to 70.4) | 318 / 8 | 0.77% |
| Random | 76 / 424 / 0 | -17.8 (-26.6 to -8.6) | 44 / 133 | 1.19% |

G alone on the same games: 497 / 3 / 0.

1. **Held.** "Lowest" gains 64 to 66 points for every policy, with no timeouts.
2. **Passed on the point estimate, not proven.** "Lowest" is 1.4 points behind G alone
   (-4.2 to +0.8), inside the 2-point limit, but the interval reaches past it.

B with its labels is 2.8 points behind G alone on these games (-4.6 to -1.0).

**Failures and surprises.**

- The five A policies play only three different ways (also noted for phase 2B), so
  "all five seeds" is weaker than it sounds. The ten captures come from three games.
- A gains far more from its labels than B, and ends level with it (+1.4, -1.6 to 4.0).
- The longest-escape filter does almost as well for A: "lowest" is 1.6 points better
  (-1.8 to 4.8). The labels' advantage there is not established.

**Limitations.** Upper bound with the real simulator at every move, on reused games.
A learned model will miss some risky states, and it must act on 1.2% of moves, against
0.28% for B.

**Decision.** Fitting one small search-free risk model on A's states is justified. It
should not be expected to beat G: the aim is similar play without the escape search.
No default changed.

**Lesson.** Check that policies from different seeds play differently before counting
them as independent agreement.

## 2026-12-29 — Collecting risk labels on arm A's states

**Context.** Fitting a search-free risk model on A needs labelled states. A alone dies
around step 316, and a corrected A plays on past step 470. A model trained only on A's
own games would meet late-game states it never saw.

**Hypothesis,** written before the run. Games guided by the labels contain far more
stall and late-game decisions than A's own games, and avoidable risk is common enough in
both to train on (at least 1,000 training states where the best move has at least 2 of
8 fewer captures than A's own).

**Configuration.** A policies 31, 43 and 71 only: 59 and 89 play the same games as 43.
1,000 games from 183000000, each played twice per policy: by A alone, and guided by the
least-captured move. Eight futures, up to 20 decisions of each kind per game.
Labels always describe A's own continuation after the first move.
Split fixed now by game number, across all policies and both sources: 0–599 training,
600–799 calibration, 800–999 development.

**Validation.** `scripts/risk-data-check.py` found all 6,000 games once each, one policy
file per seed, one code version, and complete futures for every legal move. The guided
collector plays the same games as the "lowest" full-game test (25 checked). Typecheck
and lint clean, 435 of 435 tests. Data and report: `bench-out/risk-data-a/`.

**Result.** 361,120 labelled states, 640 MB, 18 minutes with 12 jobs (170 CPU minutes).

| | A's own games | Guided games |
|---|---:|---:|
| Clears / captures / timeouts of 3,000 | 902 / 2,098 / 0 | 2,885 / 115 / 0 |
| Labelled states | 167,979 | 193,141 |
| Training states | 100,581 | 116,606 |
| Training states from step 316 on | 16,513 | 44,467 |
| Training states during a stall | 4,215 | 13,663 |
| 16-step capture risk of A's move, training decisions | 3.46% | 1.15% |
| Training states with 2+ fewer captures possible | 5,351 | 1,741 |
| The same, share of training decisions | 2.19% | 0.60% |

**Held.** Guided games hold about three times the stall and late-game states, and the
training part has 7,092 states with a clearly safer move.

**Failures and surprises.**

- The run took 18 minutes, not the planned 11.
- The three policies often play the same game: 464 of 1,000 own games and 100 of 1,000
  guided games are identical in all three. The real sample is smaller than the counts.
- In guided games a clearly safer move exists in only 1 of 165 decisions. A model with
  few false alarms matters as much as one that finds the risky states.

**Limitations.** A "safer move" here is chosen and scored on the same eight futures, so
some are luck. Fit to the capture shares, not to the best-looking move. States hold the
ghosts and nine inputs per move, but not the pellet map; that needs a replay by seed.

**Decision.** The data is sufficient for one small model. Weight by natural frequency
when calibrating. No default changed.

**Lesson.** Collect states from the corrected policy as well as the original one: the
correction changes which states are visited and how rare the useful ones are.

## 2026-12-29 — Confirmation: arm G against the current default on unused games

**Context.** G (escape depth input, endgame training filter, clip 100) is the research
candidate, but every G result so far is on opened games. On the 153M panel the current
recipe with G's exploration schedule (arm F) and G both cleared 4,990 of 5,000 behind the
verified-endgame play filter, so a tie is the likely outcome.

**Arms,** five training seeds (31, 43, 59, 71, 89), 250,000 steps each:

- *Default*: today's bench defaults, retrained on current code. Incumbent.
- *G*: the frozen phase 2B checkpoints.
- *Default + depth*: today's bench defaults with `escapeFeatures=depth`. G was trained with
  a per-step exploration schedule and split random streams that the app does not have, so
  this is the recipe that would actually ship.

**Games.** 5,000 new games from 184000000, the same for every policy. The panel is retired
after this. All three play behind verified-endgame; G and default + depth also play unfiltered.

**Pass rule, written before training the two default recipes and before any of these games
ran.** Intervals are 95%, paired by training seed and game, resampled by game.

1. *Better player:* with verified-endgame, the lower bound of the clear-rate difference
   from the incumbent is above zero, and captures are no higher.
2. *Same player with less assistance:* without a filter, at least 99.5% clears, no more
   captures than the incumbent, and a lower bound above -0.5 points.
3. Either way, browser p95 per move choice is below 16.7 ms.

Defaults change only if default + depth meets 1 or 2, and 3. If only G passes, the
exploration schedule must be ported to the app first. If neither passes, defaults stay.

**Validation.** All ten new runs passed `check-run.ts`. The five default runs have exactly
the weights of the December 15 runs, so current code still trains the same policies. The
report found the same 5,000 games in every arm and matched every checkpoint to its run.
Artifacts: `bench-out/confirm-184/` (report.md, eval, run, browser).

**Result,** clears / captures / timeouts of 25,000, and the paired difference from the
default in points:

| Player | Result | Clear rate | Against default |
|---|---:|---:|---:|
| Default | 24,889 / 66 / 45 | 99.56% | |
| G | 24,900 / 79 / 21 | 99.60% | +0.04 (-0.11 to 0.19) |
| Default + depth | 24,886 / 90 / 24 | 99.54% | -0.01 (-0.22 to 0.18) |
| G, no filter | 24,662 / 173 / 165 | 98.65% | -0.91 (-1.15 to -0.67) |
| Default + depth, no filter | 24,635 / 211 / 154 | 98.54% | -1.02 (-1.30 to -0.74) |

Browser time per move choice behind verified-endgame, on shared states: p95 0.45-0.50 ms,
p99 2.5-2.8 ms, slowest 5.0 ms, with no measurable difference between the three. Without a
filter, one choice takes 4.6-6.3 microseconds on average for the default inputs and 6.0-7.6
with depth.

**Rule.** 1 fails: both lower bounds are below zero and captures are higher. 2 fails: clears
are under 99.5%, captures higher and the lower bounds below -0.5. 3 passes.

**Failures and surprises.**

- The depth input trades timeouts for captures: about half the timeouts, more captures.
- G unfiltered was 98.8% on the opened panel and 98.65% here, so that result held up.
- The default clears 99.56% on this larger panel, below the 99.7-99.8% of the earlier
  1,000-game panels.
- The policies are not five independent samples. Default seeds 31, 43 and 59 have the same
  totals but play differently; two G seeds play all 5,000 games identically.
- The games took 80 minutes, not the 12-15 estimated from a 100-game smoke test.

**Limitations.** Intervals resample games, not training runs. Browser timing used the
seed-31 policies and 14 to 15 games per arm. It covers the move choice only, not a full
watch frame, which would matter only for a promotion.

**Decision.** Defaults stay unchanged in the app and the bench. G remains the best player
without a filter. Its speed is not a problem, so the search-free risk model stays on hold.
The 184000000-184004999 panel is now opened.

**Lesson.** Behind a strong play filter, better weights barely show. Gains there have to
come from the filter itself or from the losses it still allows.

## 2026-12-29 — Why the default player still loses: a ghost trapped at the house door

**Context and hypotheses.** Behind verified-endgame the default clears 99.56% of the
184000000 panel, with 66 captures and 45 timeouts in 25,000 games. First hypothesis: the
filter starts looking for the leftover pellets too late (40 steps without a pellet), so a
shorter delay turns timeouts into clears. Second, after tracing: the timeouts come from the
maze, so closing the pocket at the ghost-house door removes them.

**Method.** All games here are the opened 184000000-184004999 panel with the five default
policies, so this is development evidence.

1. The 111 lost games were replayed under eight filter settings.
2. Stall delays 8, 15, 25 and 40 were compared on all 25,000 games with the cheaper
   endgame filter.
3. `scripts/filter-loss-trace.ts` replayed each loss. A second trace counted steps where a
   released ghost had stayed on tiles (13-14, 11-12) for at least 12 steps in a row.
4. The 25,000 verified-endgame games were replayed with tiles (13,12) and (14,12) changed in
   memory from open floor to ghost-house floor. That also removes their two pellets. The
   policies were not retrained and no tracked file changed.

**Result.**

- *Delay:* no useful effect on full panels. Delay 15 won 78 and lost 84 games against 40.
- *Trace:* in all 45 timeouts a ghost circled the two-tile pocket above the house door, for
  94% of all scatter steps (6% in 500 cleared games), almost always the second ghost. Its scatter target
  is the bottom-right corner, and without reversing it keeps re-entering the pocket. In a
  game followed step by step, Pac-Man moved back and forth one to three steps from a pellet
  because the escape-depth rule kept removing the last step.
- *Pocket closed:*

| Maze | Clears / captures / timeouts | Clear rate |
|---|---:|---:|
| Current | 24,889 / 66 / 45 | 99.56% |
| Pocket closed | 24,903 / 97 / 0 | 99.61% |

Paired differences in points, 95% intervals resampled by game: clears +0.06 (-0.14 to 0.24),
captures +0.12 (-0.05 to 0.30), timeouts -0.18 (-0.26 to -0.11).

- *Captures:* in hindsight, 50 of 66 could still be escaped 12 steps earlier by a move the
  filter allowed, 37 of 66 at 8 steps and 23 of 66 at 4.

**Failures and surprises.**

- On lost games only, delay 15 looked excellent: it saved 31 of 45 timeouts. The full panel
  showed as many new losses. The closed maze shows the same trap: all 111 lost games became
  clears, and 97 cleared games became captures.
- Captures did not fall with the timeouts, and may have risen. The policies learned on the
  maze with the pocket, so this does not show what a player trained on the closed maze does.
- The policies overlap heavily: the losses are 58 distinct games on the current maze and 50
  on the closed one.

**Decision.** No default, filter or maze changed. The pocket looks like a mistake in the
classic maze, since in the arcade game that is the door, but closing it changes the game:
old scores stop being comparable and saved policies were trained on another board. Before
deciding, retrain the default recipe on the closed maze and compare on unused games.

**Lesson.** Replaying only the losses makes almost any change look good, because any change
reshuffles the rare failures. Count new losses on the full panel. And when every failure of
one kind shares a location, check the board before tuning the player.

## 2026-12-30 — Retraining the default recipe on the closed maze

**Context and hypothesis.** Closing the ghost-door pocket removed every timeout but left the
clear rate level, with players trained on the maze that has the pocket (entry of 2026-12-29).
Hypothesis: a player trained on the closed maze clears more games there than the current
player does on the current maze.

**Arms.** Default recipe, training seeds 31, 43, 59, 71 and 89, 250,000 steps, all behind
verified-endgame. The closed maze exists in memory only.

- *Current:* the default policies on the current maze.
- *Old player, closed maze:* the same policies with the pocket closed.
- *Retrained:* new policies trained and played with the pocket closed.

**Games.** 5,000 new games from 185000000, the same for every policy and arm (75,000 in
total). The panel is retired after this.

**Rule, written before training or any of these games ran.** Intervals are 95%, paired by
training seed and game, resampled by game.

1. *Better:* retrained minus current has a clear-rate lower bound above zero. Recommend the
   closed maze on results.
2. *Safe correction:* otherwise, that lower bound is above -0.25 points and timeouts fall.
   The closed maze can then be justified only as a correction of the board.
3. If neither holds, leave the maze alone.

Retrained minus old player, both on the closed maze, says whether retraining matters. The
maze itself changes only if the user decides so.

**Validation.** All five runs passed `check-run.ts` at 250,000 steps. Run and evaluation
manifests carry the closed maze's fingerprint, which differs from the current maze's. Every
arm holds the same 5,000 games per policy. Artifacts: `bench-out/closed-185/` (run, eval,
`closed.ts`, `sum.py`, `pooled.py`, report-closed.md).

**Result,** 25,000 games per arm:

| Arm | Clears / captures / timeouts | Clear rate |
|---|---:|---:|
| Current | 24,883 / 74 / 43 | 99.53% |
| Old player, closed maze | 24,892 / 108 / 0 | 99.57% |
| Retrained | 24,898 / 102 / 0 | 99.59% |

Paired differences in points:

| Comparison | Clears | Captures | Timeouts |
|---|---:|---:|---:|
| Retrained - current | +0.06 (-0.12 to 0.24) | +0.11 (-0.06 to 0.29) | -0.17 (-0.26 to -0.10) |
| Retrained - old player, closed | +0.02 (-0.08 to 0.12) | -0.02 (-0.12 to 0.08) | 0 |
| Old player, closed - current | +0.04 (-0.15 to 0.22) | +0.14 (-0.04 to 0.31) | -0.17 (-0.26 to -0.10) |

**Rule.** 1 fails: the lower bound is below zero. 2 passes: the lower bound is above -0.25
and there are no timeouts.

**Failures and surprises.**

- Captures rose on this panel and on the 184000000 one. Pooled, for the same policies on
  50,000 games per maze, that is +0.13 points (0.01 to 0.25). This pooling was chosen after
  seeing both results, so treat it as a sign, not a confirmation. A likely reason, not
  tested: a ghost stuck at the door is out of play, and closing the pocket frees it.
- Retraining made no measurable difference, so the old policies carry over in strength.
- The five retrained policies play only three different ways, the current ones four.
- The games took 86 minutes with 16 jobs, not the 15 to 45 estimated.

**Limitations.** Intervals resample games, not training runs. Only the classic maze with two
ghosts was tested.

**Decision.** The hypothesis is not supported: no gain in clears. The closed maze is
justified only as a correction of the board, which is the user's choice. The maze, defaults
and filter are unchanged. The 185000000-185004999 panel is now opened.

**Lesson.** Removing a whole class of failure need not raise the score. The trapped ghost
cost a few timeouts but probably also prevented some captures.

## 2026-12-30 — Closing the ghost-door pocket in the classic maze

**Context and hypothesis.** The user chose to match the arcade board at the ghost-house
door, after the two entries above showed no gain in clears. Hypothesis: the edited maze file
behaves exactly like the maze tested in memory, so those results describe the shipped board.

**Change.** In `src/mazes/mazes.ts`, tiles (13,12) and (14,12) of `pacman-classic` went from
open floor to ghost-house floor. Ghosts can leave through them but not return, and they hold
no pellets, so a game has two fewer. The maze ID and the bundled policy are unchanged.

**Validation.** Retrained seeds 31, 43, 59, 71 and 89 with the ordinary bench and played 60
games each from the 185000000 panel (`bench-out/closed-185/shipped/`). A new test in
`src/mazes/mazes.test.ts` fails on the old board and passes on the new one. Typecheck, lint
and all 436 tests pass. A production build opened as a local page (the dev server would not
start, as it picked up Node 12) draws the doorway without pellets and plays without errors.

**Result.** Weights and environment fingerprint are identical to the in-memory runs for all
five seeds, and 300 of 300 games match in outcome, steps and pellets left. The bundled
policy's result on this board is therefore the one already measured: 4,982 of 5,000 clears,
18 captures, no timeouts.

**Failures and surprises.** One test failed: `src/rl/frozenPlayer.test.ts` compares 12 games
with an archive played on the old board. It now reopens the door for that test, which keeps
the original archive as evidence instead of recording new numbers.

**Limitations.** Scores from before this change are from the old board. Bench manifests show
which board a run used, but a policy file does not, and old policies load without a warning.
They played as well on the new board as on the old one. The real arcade maze also has no
pellets in the corridors around the ghost house; this maze still does.

**Decision.** The closed maze is the classic maze from now on.

**Lesson.** When a board changes, keep archived games on the board they were played on.
Re-recording them would make the test pass but discard what it proved.

## 2026-12-31 — Merging the independent motion work with the closed maze

**Context and hypothesis.** PR 66 and `master` both grew from `d05797d` and each built
separate action sets, policy schemas, run checks and exact resume. The merged code should
train and play the default recipe exactly as `master` did, and keep the PR's stricter checks.

**Change.** The PR's version is the base wherever both sides had the same feature: recipe
fingerprint, `checkRun=`, rules version and maze fingerprint. From `master` come the escape
depth input (schema 10), reuse of the next observation, policy voting in `planner-eval.ts`,
the arm scripts and the closed doorway. `arms-2b.sh` now passes one list of flags to both
training and its check. `eval-motion.ts` rejects game seeds outside 32 bits (review comment
on the PR).

**Validation and result.** Typecheck, lint, build and 515 tests pass. Seed 31 trained for
250,000 steps gives the same weights as `bench-out/closed-185/run/31`, and 60 games from
185000620 match in outcome, steps and pellets left. A depth-only run stopped at 2,000
steps, continued to 4,000 and passed its recipe check; the same check with all five escape
inputs was refused.

**Consequences.**

- Run states saved by `master` before this merge (`training-state@1`) cannot be resumed.
  Their policy files still load.
- An evaluation made when a run is stopped is provisional and is dropped on resume.
- The PR's results of 2026-12-29 to 2026-12-31 are from the board with the open doorway.
  Its five neural checkpoints clear 93 of the same 1,000 games on the closed board, against
  72 before (86, 4, 2, 0 and 1 by seed). The linear controls were not replayed.
- The bundled policies have no maze fingerprint, so they still load. Fingerprinted
  policies trained on the open doorway are refused unless passed as `transferPolicy=<path>`.

**Decision.** Keep the closed maze and unchanged defaults. Replay or retrain the linear
controls on the closed board before comparing them with new neural results.

**Lesson.** A fixed seed names the same game only on the same board. Record the maze
fingerprint with every published score, not only with the policy.

## 2026-12-31 — Lower Adam rate for the independent neural trainer

**Hypotheses and setup.** Following the maze change, retrain all three controls.
Expect strictly preferred reversals to increase from 50k to 100k on the same
junctions in at least three original-rate seeds. Require a two-point final gain
against both controls, fewer captures, at most half a point more timeouts and
four improved training seeds to promote the neural player. Five CPU processes,
Node 22.23.5, 4d6f273 plus the training patch. Local raw evidence under
bench-out/stability-1798776724 includes protocol, training.patch, run.sh,
original/junctions-*.jsonl, mid, slow, linear, diagnostics and report.py.
See test_history.md and experiments/neural-stability for the durable record.

**Observed.** Reversal preference increased in all five seeds but by under half
a percentage point each. Mean margins became more negative. Clears fell from
278 to 13. At 250k the slower optimizer cleared 387 games against 88 at the
original rate and 399 for linear motion. The slow network won more games
than linear in four seeds but dropped 40 clears in seed 71 alone. The new
default reproduced the slower seed 31 weights and 200 frozen rows byte for byte.
All 3,000 final outcomes were checked against their checkpoint hashes.

**Interpretation.** The same-state shifts are too small to establish that
junction reversals explain the collapse. Replay on one policy's paths also
misses situations reached only by a later policy. The lower rate substantially
improved this network, but a general advantage over linear motion remains
unproven.

**Decision and lesson.** Set Adam to 0.00025 in the experimental trainer.
Keep --original-rate for replication. The GUI and overnight linear learner
do not use this optimizer. Keep the production policy. Inspect the first
divergence on the lost games before changing rewards. Report both the worst
seed and aggregate because a majority of positive seeds can hide large losses.

Typecheck, lint and build passed. Of 516 tests, 515 passed together. The
negative TD-clip input test hit its 20-second timeout and passed in isolation.
Changing one maze fingerprint in a scratch copy blocked the paired comparison.

## 2027-01-01 — Equal initial move values and consistency across training seeds

**Setup.** Based on 4c5dddf, Node 22.23.5, five CPU processes (four paired
workers for exchanges). The training settings and [outcome tables](test_history.md)
use the closed maze and fixed 250k endpoint. Local evidence in
bench-out/consistency-1798827803 includes protocol, div-*.jsonl, stats.py,
training patches, and short, swap, zero, confirm and verify subdirectories.
Follow-up hypotheses were recorded separately after each negative result.

**Observed.** The proposed majority of first divergences on seed 71 losses
being corridor reversals failed (4/65). All replayed results, lengths and
remaining pellets matched both controls. Seed 71 alone produced 18,478
of 21,331 stalled decisions. EMA with a half-life of 1,000 optimizer updates
reproduced all five underlying checkpoints exactly but reduced clears. A
discount of 0.95 also missed both the mean and worst-seed improvement gates.

Exchanging the starting weights alone improved seed 71 in all four pairings,
but only two partners lost at least 20 clears in return, below the required
three. Starting with equal action scores and random hidden units raised
development clears from 387 to 405. This missed the two-point and four-member
gates despite a stronger worst member. A separate follow-up on 500 disjoint
boards met its directional, worst-member, capture and timeout criteria.
Worst clear rate rose from 21.8% to 35.6%. Three members improved and two
declined. The five new checkpoints and development outcomes reproduced
exactly, as did the seed 71 previous checkpoint and neutral confirmation rows.
Typecheck, lint, build and all 530 tests passed.

**Interpretation and decision.** Initial weights interact with the training
stream. The change also alters tie frequency and thus subsequent random draws.
These data do not identify a single causal weight or establish superiority over
linear play. Use neutral starts in the experimental motion network, retain
--random-output to reproduce the control and leave the GUI and linear bench
unchanged. Test new training seeds before claiming broad consistency.

## 2027-01-01 — Neutral initialization failed independent validation

**Context and hypothesis.** Neutral neural output had gained 5.44 points
against random output on new games with the original five training seeds.
We preregistered a gain of at least 2 points with a paired 95% lower bound
above zero on ten fresh training seeds and 500 new frozen games per seed.
Superiority over linear motion used the same gate as a secondary comparison.

**Change and validation.** Added explicit frozen game panels to the neural
runner and selectable training members to the linear evaluator.
[Protocol, commands, and archived game rows](experiments/motion-validation/README.md)
cover three 250k-step arms on strict Classic with all legal moves and no
scripted escape planning. The analyzer verified the same maze fingerprint,
complete paired panels and one distinct checkpoint per member and arm.
Resampling independently over training seeds and game seeds accounted for
variation along both axes. All 530 tests passed, along with typecheck, lint,
production build, and diff checks.

**Observed.** Neutral won 1,894/5,000, random 2,173/5,000, and linear
1,967/5,000. The neutral differences were −5.58 points [−14.38, +1.70]
against random and −1.46 [−10.16, +5.74] against linear. The neutral
worst member cleared 5.2%, versus the random worst of 34.6% and the
linear worst of 36.2%. Seed 109 accounted for all five neutral timeouts.
Neutral improved on two seeds versus random. The historical result and
the new result are recorded separately.

**Interpretation and decision.** The reversal suggests that the original
five seeds overstated the consistency of the neutral benefit. The interval
includes zero, and its upper bound falls short of the preregistered
2-point gain. The one severe failure does not explain the whole reversal:
without its pair, the remaining nine neutral runs average 2.0 points
below random. Keep random as the neural reference and leave production
unchanged. A future stability claim needs fresh training seeds as well as
fresh boards. The frozen games primarily measure behavior of a trained
policy, while the new seeds can expose failures in the training recipe.

## 2027-01-01 — The neural result holds on the closed board

**Context and hypothesis.** The neural networks had been replayed on the closed Classic
board but the linear controls had not, so the two could not be compared. If the neural
networks' deficit came from the old doorway, it should shrink on the closed board.

**Change.** `eval-motion.ts` takes an optional `transfer` argument. Without it, policies
trained on the open doorway are still refused. No policy was retrained.

**Validation.** With the doorway reopened in memory, the merged code reproduced all 2,200
linear and fixed rows and all 1,000 neural rows of the original runs byte for byte. The
differences below therefore come from the board, not from the merge. Rows and the control
script are in `bench-out/closed-motion-20270101` (table in `test_history.md`).

**Result.** Clears out of 1,000: A 420 (345 before), linear motion 403 (341), neural 93
(72). Neural is 32.7 points behind A (95% interval 26.3 to 39.3) and 31.0 behind linear
motion. Linear motion is level with A (−1.7, −8.7 to 5.3). The score changes caused by the
board are uncertain for the linear players, because each interval includes zero.

**Surprise.** All five A policies cleared 84 of 200 games, so they add little evidence
beyond one policy. The neural total is still mostly seed 31 (86 of 93).

**Limits.** All policies learned on the open doorway; this measures old policies on the new
board, not what training on it would give. These games were already used for development.

**Decision.** The earlier conclusion stands: do not promote the neural network or the
motion inputs, and keep the defaults.

**Lesson.** Before reading a score change as an effect of the board, reproduce the old
scores with the new code on the old board.

## 2027-01-02 — Random output weights restored as the neural default

**Context.** The neutral-start branch kept zero output weights as the trainer default,
although its own validation on ten fresh training seeds missed the gate (−5.58 points
[−14.38, 1.70] against random) and the roadmap kept random as the reference. This corrects
the earlier decision to use neutral starts in the experimental network.

**Change.** Random output is the default again and `--neutral-output` selects zero output
weights; `--random-output` is gone. `eval-motion.ts` takes `--members=` and `--transfer`,
because two branches had given its fifth position different meanings. Transfer rows say so,
every neural row records the maze fingerprint, and `compare-motion.mjs` refuses to pair
rows from different or unrecorded mazes. The neural trainer rejects seeds outside 32 bits.
Two commit references orphaned by a history rewrite now name the identical rewritten commits.

**Validation.** Retraining seed 31 both ways reproduced the weights of the committed
`slow-31` (default) and `neutral-31` (`--neutral-output`) checkpoints exactly.

**Lesson.** When a follow-up refutes a change, revert the default in the same commit.
Recording the refutation does not undo the code.

## 2027-01-02 — Correction: commit references after the history rewrite

**Context.** The history rewrite gave every commit a new ID. The entry above corrected two
references, but 84 more in the docs and code comments still named commits that are no longer
on any branch.

**Change.** Each now names the rewritten commit with the same files, author time, commit time
and subject. Only the IDs changed in earlier entries; no result or conclusion was edited.

**Validation.** Every old ID matched exactly one new commit, and a second pass found none left.

**Lesson.** After rewriting history, search the files for old commit IDs as part of the same job.
