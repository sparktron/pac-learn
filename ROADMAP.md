# Development Roadmap — Training Quality

## 2027-01-01 — Check transfer to new training seeds

[Neutral starts](experiments/motion-consistency/README.md) improved the
neural confirmation mean from 36.52% to 41.96% on 500 different boards.
Two of five training members declined. Next test paired random and neutral
output initialization on new training seeds, keeping linear motion as a
control and the 250k endpoint fixed. Report worst-member and aggregate
differences across both training and game seeds before changing production.

## 2026-12-31 — Trace lost games under the lower neural rate

[Matched closed-board runs](experiments/neural-stability/README.md) raised
neural clears from 8.8% to 38.7%. Linear motion still cleared 39.9%. Next
trace the first divergent moves on seed 71's 65 losses and 25 gains against
linear, then test the explanation on the other seeds. Separate corridor
oscillation from junction choice. Reserve new games for confirmation.

## 2026-12-31 — Diagnose neural policy instability

[Checkpoint replays](test_history.md#2026-12-31--neural-motion-checkpoint-replay)
showed a drop from 23.1% clears at 50k to 10.7% at 100k, alongside more
reversals and pellet stalls. The 250k result was 7.2% versus 34.1% for
linear motion. Keep the defaults. Next compare action rankings and Q margins
at the same junctions from the 50k trajectories, especially for the seeds
that regressed by 100k. Keep final-checkpoint scoring fixed.

## 2026-12-30 — Learn interactions between local observations

The all-legal motion model cleared 34.1% against 34.5% for A on shared
development games. Keep defaults. Next compare a small shared per-action
network on the same observations and rewards. Track gained and lost clears,
especially where heading and available exits interact. Confirm gains on
unused games before promotion.

## 2026-12-29 — Independent play against ghosts

[Learning review](LEARNING_REVIEW_2026-12-29.md). Keep the assisted reference.
Fresh strict v2 A cleared 69/200 versus 68/200 for the fixed rule on the
shared development panel. Next test heading, local geometry and timer
inputs before adding offline risk supervision. Confirm on unused games before
changing defaults or training adaptive ghosts.

## 2026-12-23 — Full-board survival and adaptive opponents

[Core review and ordered implementation plan](CORE_REVIEW_2026-12-23.md).
Keep the assisted reference. Measure progress on full boards against fixed opponents.

1. Phase 1 complete. Policy loads check maze fingerprints and rules version.
   Run reuse verifies the resolved recipe, and exact resume uses the
   policy-schema branch's training state. Observation reuse remains a
   separate performance change.
2. Phase 2 complete. Board edits apply between episodes and telemetry shows
   effective filters and clipping. Strict v2 resolves pickup and contact
   before clear and timeout, and retains frightened timers through the tick.
   Legacy replay parity and strict planner scoring were checked separately.
3. Compare all-legal Pac policies on matched step-based exploration schedules.
   Test short-horizon danger and progress at junctions before more reward sweeps.
4. Train optional ghosts against frozen Pac checkpoints. Track captures and
   timeouts separately. Then alternate training against archived opponents
   with a frozen cross-play evaluation and retention checks.

## 2026-12-17 — Learn when to accept a shorter escape route

See the [review and implementation plan](ML_REVIEW_2026-12-17.md) for
the evidence, experiment matrix, model choices, effort and stopping rules.
This order supersedes the December 15 next steps. Retain the assisted default.

1. Validate background job status, checkpoint provenance and paired game sets.
   Reproduce the known malformed cases in automated tests.
2. Separate training and play filters, exercise schema-8 policies in the
   browser and measure observation reuse. Test the existing five policies by
   action vote. Compare depth alone, all five features, clipping and guarded
   training with a matched exploration schedule.
   - **Done:** separate action sets, and policy files that set their own
     features, maze and ghost count in the GUI, bench and tools (schema 8
     checked in the browser). GUI and bench training match exactly in four
     setups (`src/benchParity.test.tsx`, runs in CI).
     A stopped bench run can be continued exactly with `resume=<outDir>`;
     `loadPolicy=` and the GUI are documented as warm starts.
     Training steps reuse the observation and moves already computed by the
     previous step: 32% less CPU for linear and 18% for tabular, with identical
     results.
     The arm comparisons are finished (`scripts/arms-2b.sh`; journal entry
     2026-12-24 and 2026-12-25). Research candidate: arm G, escape depth only,
     trained behind the endgame filter with TD clip 100: 98.8% unfiltered clears
     on the 153M development panel. It ties arm E (all five inputs, 98.9%) and
     needs about 30% less training CPU. The interval still allows a loss of 0.7
     points to E, so keep E as the comparison. Majority voting was no better than
     the best single policy. No default changed: with the production filter on, no
     arm gains 2 points.
   - Phase 3 uses G as the reference as well as B. G's inputs still come from
     the escape search, so report it as feature-assisted.
3. Learn 4/8/16-step risk and progress on learner decisions, including risks
   taken in successful games. Score paired gains and lost clears.
   - **Done:** 100-game cost pilot (journal entry 2026-12-29). Labels are cheap
     (about 16 ms per state) and eight futures are enough. Learn from B: G has
     almost no avoidable 16-step risk.
   - **Done:** full games where B chooses from the eight-future labels directly:
     96.6% clears against 73.4% for B alone and 89.6% behind the escape filter. This
     needs the simulator at every move, so it is an upper bound.
   - **Done:** the same test on arm A, which has no escape inputs: 98.0% clears
     against 33.0% alone. G alone clears 99.4% of those games, so do not fit a model
     to improve B or to beat G.
   - **Done:** 361,120 labelled states from A's own and label-guided games
     (183000000–183000999, split by game number; see the journal).
   - **On hold:** fitting one small risk model without escape inputs on them. Even
     perfect labels leave A behind G, and G's escape search is fast
     enough in the browser (item 5). Judge it by full games on new seeds against A alone, A behind
     the escape filter and G alone. A's five policies play only three different ways.
4. Only if justified, distill into a model without escape-search inputs.
   Report feature-assisted and search-independent results separately.
5. Confirm one frozen challenger on unused games and check browser performance
   before promoting any recipe. All panels in the review are development data.
   - **Done, not promoted:** G ties the default behind verified-endgame on 25,000 new
     games (99.60% against 99.56%, +0.04 points, -0.11 to 0.19) with more captures (79
     against 66). Without a filter it clears 98.65%, under the 99.5% target. Browser
     p95 is 0.5 ms for both. Defaults unchanged (journal entry 2026-12-29).
6. Reduce the losses the play filter still allows.
   - **Done:** all 45 timeouts in 25,000 games have a ghost circling the two-tile
     pocket at the ghost-house door of the classic maze. Closing it in memory removes
     them, but clears stay level (99.61% against 99.56%) and captures do not fall (97
     against 66). A shorter stall delay does not help (journal entry 2026-12-29).
   - **Done:** the default recipe retrained on the closed maze, 25,000 new games: 99.59%
     against 99.53% now, no timeouts, no significant change in clears. Captures probably
     rise a little (journal entry 2026-12-30).
   - **Done:** the pocket is closed in the classic maze, as a correction of the board and
     not for a better score. Compare new scores only with closed-maze ones. The bench
     manifest fingerprint tells the boards apart; policy files do not (journal entry
     "Closing the ghost-door pocket", 2026-12-30). `src/mazes/mazes.ts` also has other
     uncommitted edits in the main checkout, to be merged with this.

## 2026-12-15 (later) — Next phase after the planner study

The default linear recipe trains with the escape guard plus endgame stall
routing (`routePlanner: 'endgame'`). Greedy play adds a sampled-future
survival rescue (`playPlanner: 'verified-endgame'`).

- **Five-seed result:** 4,985–4,992 of 5,000 clears on two confirmation
  panels.
- **Previous recipe:** 4,917–4,926.
- **Bundled policy:** `policies/linear-endgame-seed31.json` cleared 995–1,000
  per 1,000 on five panels.
- **Gap:** the 99.9% target is not met.
- **Planner dependence:** the weights still clear 0/1,000 without the planner.

Evidence is in `ENGINEERING_JOURNAL.md` and `test_history.md`, under
2026-12-15 "Survival planners".

1. **Planner-independent learning** (`ML_INDEPENDENCE_PLAN.md`).
   - **Gate 1 passed.** The §1 escape-route features (`escapeFeatures=1`,
     off by default) raised unguarded linear Q from 1,750 to 4,503 of 5,000
     clears on 153M. On the unopened panel 174M the figures were 1,725 and
     4,464. Paired gain: +55 points.
   - **Guarded play got worse** with the features: 4,706 vs 4,952 under the
     escape guard, mostly endgame timeouts. With `verified-endgame`
     the gap narrows to 0.3 points (4,980 vs 4,995).
   - **Guard-free training is non-inferior to arm E (confirmed).** The
     no-feature control, trained without the guard and played with
     `verified-endgame`, cleared 4,995 vs 4,990 on 153M. On the unopened
     panel 175M it cleared 4,978 vs 4,969: paired Δ +.0018
     [−.0020, +.0056]. That passes the prespecified −0.005 non-inferiority
     margin. Equivalence within ±0.005 is not shown, because the upper
     bound is 0.0056. The edge is all from arm E's seed 89 (988 vs 996);
     on the other four seeds the two arms are within one game. Defaults
     stay as they are: the gain is not significant. Guard-free training
     is still a valid base for the planner-independence tracks.
   - **Next on CPU:**
     - (a) Train the features with endgame routing (arm C recipe plus
       `escapeFeatures=1`) and recheck guarded play.
     - (b) Add the collision-risk and pellet-routing auxiliary targets
       (§2–3), using the five features as inputs.
     - (c) Cut the 3× training cost of computing the features on every
       observation.
   - Report every result with the planner disabled as well. GPU
     distillation and DAgger are now unblocked, but wait until (a) shows
     whether the features can coexist with the guard.
2. **Remaining captures (3–9 per 5,000).** Most come from the weak training
   seed 89 and from games where two samples underestimate risk. Try these
   options:
   - give the guard's BFS ghost heading and targeting, so it raises fewer
     false alarms;
   - search adaptively, adding samples only when sampled survival is
     marginal;
   - select a checkpoint by planner-disabled danger weights.

   Measure each option on new panels. Panels 153M, 159M and 171M are now
   development panels.
3. **Remaining timeouts (about 5 per 5,000).** Inspect what endgame routing
   does when no safe path to a pellet exists. Test choosing among several
   targets before adding new search.
4. **Frame budget.** The slowest verified decision reached 16.7 ms in
   Chromium. Cap search nodes per tick, or spread search over idle frames,
   before raising the sample count.
5. **Seed variance.** Seeds 71 (under escape) and 89 (under endgame) are
   weak. Before shipping any new default, run at least five training seeds
   and confirm on an unopened panel.

## 2026-12-15 — Full-board priority (superseded by the entry above)

The default linear learner now uses the route guard and bounded temporal
difference updates on the two-ghost Classic board. The shipped checkpoint
cleared 995/1,000 games. Five other training seeds cleared 1,966/2,000 paired
outcomes on 400 shared game seeds. These results require the guard at play
time. The older results below describe earlier configurations.

1. Replay the two forced captures in `bench-out/route-study/final/check.json`.
   Inspect steps 356–359 and 395–416. Test a second route at the last junction
   before the escape horizon shrinks. Use independent ghost samples during
   decisions. Exact future replays belong only in diagnostics.
2. Address timeouts separately. After 100 moves without a pellet, compare
   routing to a different reachable pellet against the existing nearest-pellet
   preference. Measure timeouts, captures and total clears on the same games.
   Keep the 1,000-step cap. Use the five known failures only for development.
3. Test whether the safety behavior can be learned. Compare unassisted
   linear training, filtering only at inference, and an action-conditioned
   escape-depth input without a mandatory filter. For CNN work, include a
   pellet-direction target and measure completion from spawn. The frozen
   CNN timed out 116/120 times with the filter. Prioritize routing over
   further reward sweeps or longer teacher takeovers.
4. Compare each change against the shipped system on fresh paired games
   and several training seeds. Require fewer failures without an increase
   in captures, and check performance through the exploration floor.
   Report results with the filter disabled separately. Verify browser
   frame times on hardware before expanding the search.

## Historical context

The structural/refactor backlog (A1–A5, B1, B2) is **done**. The historical
tabular 2-ghost track plateaued near 2.5% greedy-eval win rate and `p5 ≈ 55`.
D8's action-conditioned linear features and D9's target network broke through
that ceiling. T7's far-pellet direction then raised a matched five-seed,
four-panel mean from 25.54% to **35.17% linear eval wins** (seed means
33.72–36.79%). This roadmap is focused entirely on **making training better
and validating gains reproducibly**.

Empirical history + baselines: **`test_history.md`** (read its *Findings* and
*Current State* first). Refactor-era history: `archive/DEEP_DIVE_2026-05-30.md`.
The teachable reasoning trail—including failed experiments and superseded
conclusions—is maintained in **`ENGINEERING_JOURNAL.md`**.

**Toolchain security (2026-07-31):** the Vite/Vitest-based development stack is
now on Vite 8, Vitest 4, Vite Node 6, ESLint 10, and TypeScript-ESLint 8.65.
Compatible transitive pins cover the remaining YAML and brace-expansion audit
findings. A 2026-08-11 registry refresh added compatible `nanoid@3.3.17` and
`undici@7.29.0` overrides for newly disclosed transitive findings. The
development toolchain now requires Node 20.19+. `npm audit` reports zero
vulnerabilities; retain the normal lint,
test, typecheck, build, and CNN-smoke checks when updating this toolchain.

---

## 2026-12-06 — Frozen lookahead watch integration implemented

Configuration → Environment → Mode → **AI watch · 8-move lookahead**
uses the matched seed-7 frozen policy/head and shared corrected search.
Current-agent watch and Human remain available; Training always uses the
active learner. Linear default unchanged. Unsupported dynamics pause the
frozen watch without editing settings. All 308 tests, typecheck, lint and
production/no-bench-out builds passed; 12 full-game parity runs included
17 triggers and one intervention. Historical standalone Chrome passed the
latency gate; integrated app browser verification remains outstanding due
to Chrome crashpad and preview socket permission failures. On an enabled
host, watch complete games and inspect the `lookahead-triggered` User Timing
entries (decision only, target p95 ≤16.7 ms). No new DAgger/Double-DQN run
needed for this feature; disagreement variant retired.

## 2026-12-06 — Browser timing and follow-up decision

The saved Chrome benchmark passed the corrected-search latency gate. Expose
the frozen teacher as an optional AI-watch player. Keep the linear learner
as the training default. The disagreement-only terminal-win student regressed
on both fresh panels; retire that variant. See the December 6 follow-up in
the engineering journal for the run commands and evidence.

## 2026-12-06 — Full-board policy decision

Keep the shipped linear preset. Independent-future eight-move search gained
4.1 pp on the screen and 4.5 pp on untouched confirmation; its browser latency
gate is open. The search-free full-board DAgger student's confirmation gain
was 2.4 pp with a paired interval crossing zero. The full-board CNN won zero
games at the prespecified small CPU budgets. First priority is a real-browser
timing run of the frozen search on the deployment device. For the learning
track, retain tied action values and evaluate a new frozen student on new game
seeds before changing the default. The December 6 sections in the engineering
journal and test history contain the run commands and paired results.

## 2026-12-04 — Next experiment in order of priority

The [matched curve and replays](test_history.md#2026-12-04--full-board-plateau-and-single-action-replays)
put a short-horizon capture predictor ahead of the full-grid T6 run.
The following experiments are proposed. Keep the shipped linear preset.

1. Freeze a baseline trained for 102,958 steps. Collect decisions from
   complete games on new training seeds, including wins and safe corridor
   moves. Branch every legal action at sampled states and follow the
   baseline for eight ticks. Label capture within that window. Count all
   simulator steps. Split by whole game seed before branching. Keep the
   realized future, RNG state and seed out of model inputs.
2. Compare two small nonlinear predictors with identical labels and
   budgets. Give one the existing nine action features. Add a local maze
   patch, power pellets, ghost positions, headings and visible mode
   information to the other. Measure missed captures and false warnings
   on naturally distributed validation games. A gain with the same inputs
   would favor changing the learning objective or model before the encoder.
3. Use validation games to set a warning threshold. Keep the baseline
   choice unless it looks dangerous and a safer legal move exists. Evaluate
   whole games with repeated interventions. Include a random override at
   a matched rate as a control. Track previously won games lost, timeouts,
   pellets left on losses and wins by panel. If prediction works offline
   but play regresses, collect trajectories from the modified policy and
   relabel before increasing model size.
4. Freeze settings and compare five paired training seeds on unseen
   panels. Report paired win differences with uncertainty across both
   training and game seeds, pooled worst panel, total simulator steps and
   wall time. Give the baseline the same total step budget too. Promote
   only a reproducible win gain without a worst-panel regression and
   synchronize GUI and bench defaults. If local inputs fail, test wider
   spatial context and repeat the corrected T6 throughput smoke before
   committing to full-grid training.

---

## 2026-11-27 learning plateau follow-up

Evaluation now runs on separate full-board environments, and the GUI and
bare bench share the full-board linear preset. The next-exit arrival margin
improved the single-seed screen but fell from 38.4% to 35.2% mean wins across
five training seeds on fresh panels. Its pooled worst panel fell from 33.6%
to 24.0%. Keep the nine-weight linear policy as the reference and the corridor
feature opt-in. See [test history](test_history.md#2026-11-27--corridor-exit-arrival-margin)
for the paired results. The full-grid T6 research track remains the next
training-quality investigation.

---

## 2026-07-21 correctness follow-up

The full review is in `CODE_REVIEW_2026-07-21.md`. Its high-priority findings
are now resolved:

- GUI and headless training share algorithm-specific defaults.
- Policy files are validated before their encoded ghost count is applied.
- Speeds above one resolve pellets and collisions at every traversed tile.

The fixes include regression coverage and preserve the existing one-tile
cross-over capture semantics.

---

## Diagnosis (from the 2026-06-27 training-code review)

Two root causes, both visible in the code, explain the plateau. Every item
below targets one of them.

### Root cause A — the state representation aliases away the maze
`observationKey()` (`src/env/observation.ts:334`) packs only: local wall mask,
*direction to the nearest reachable pellet*, two nearest-ghost zone+heading
codes, last action, and two coarse pellet-count buckets. It encodes **neither
Pac-Man's position nor which pellets remain.** The agent is therefore a *reactive
controller* — it can chase the nearest pellet and dodge a local ghost, but it
cannot route around the maze or reason about where the remaining pellets are.
Thousands of genuinely different board states collapse to one key, so a single
Q-value must serve contradictory situations. **Tabular Q-learning cannot fix
aliasing** — this is the hard ceiling behind Open Question #4 ("may be a
fundamental limit of the state representation"). It is.

### Root cause B — sparse win signal + reward balance that makes the last pellets EV-negative
- **Credit assignment is 1-step.** `update()` (`qlearning.ts:134`) does vanilla
  one-step Q-learning — no n-step returns, no eligibility traces. The terminal
  `winBonus` propagates **one tile per re-visit**, so it has to be re-encountered
  ~290 times along a ~290-step winning path to reach the opening move. With wins
  at <1% this backup is astronomically slow.
- **The discount horizon is shorter than the maze.** γ=0.99 over a ~290-step
  optimal path gives γ²⁹⁰ ≈ 0.054, so `winBonus=1000` is worth only **~53** at
  the start — *less* than the cumulative pellet reward (~3800 undiscounted). The
  win barely influences opening decisions.
- **The last pellets are rationally refused.** A late pellet pays
  `pelletReward × escalation` ≤ 5×6 = **30**; grabbing it risks `deathPenalty =
  −100`. The escalation (max 6×, `environment.ts:433`) never overcomes the death
  risk, so a value-maximizing agent farms the easy ~75% and **stops** — exactly
  the `p5 ≈ 55` plateau we observe.
- **Optimism leaks into the greedy policy.** `bestNext` falls back to
  `optimisticInit` (50) for unseen next-states (`qlearning.ts:151`), inflating
  Q broadly toward 50; unvisited slots stay at 50; greedy `act()` then
  **tie-breaks randomly** among equal Q-values (`qlearning.ts:129`). In eval
  (ε=0) any state with unvisited/ties degrades to a random walk — which is why
  greedy eval underperforms ε-greedy training wins.

---

## Conventions for every item (read first)

1. **Branch off latest `master`, one focused PR per item.** `git fetch origin`
   first — this repo is worked in parallel.
2. **CI is the gate** (`.github/workflows/ci.yml`: typecheck + test + build +
   lint). Don't self-merge red.
3. **Protect the baseline.** Any change to the env, the observation key, the
   reward, or the seeded RNG stream can invalidate `test_history.md`. The safe
   pattern: **add new behavior behind a flag/param that defaults to today's
   behavior**, so "off" is byte-identical and CI only proves "nothing changed
   when off." If a change *must* alter the key, bump `OBSERVATION_KEY_VERSION`
   (`observation.ts`) — `load()` correctly discards mismatched policies.
4. **Every training item ends with a measured run logged to `test_history.md`**
   (config, `wins`, `p5`, verdict). A code change with no run is not done.
   Track wins via the raw `wins` count and `pl_p5`, never `winRate` (Finding #7).

---

## T. Training quality (ordered by leverage)

### T1 — Faster credit assignment: n-step returns · ✅ completed, no promotion
**Implementation:** both agents now buffer transitions behind a positive
integer `nStep` hyperparameter (default 1). The buffer emits the discounted
n-step target and flushes every short terminal suffix without bootstrapping.
`overnight-bench.ts` exposes `nStep`; `scripts/t1-nstep-sweep.sh` runs the
config-only screen. The existing linear `lambda` is L2 regularization, not an
eligibility-trace control, so no misleading Q(λ) knob was added.
**Result:** at the promoted T2/T7 configuration, seed 7, 2,000 episodes, and
four 50-game panels, n=1 achieved 36.0% mean greedy wins (20.0% worst panel),
n=3 31.5% (22.0%), n=10 29.5% (20.0%), and n=5 0.0% (0.0%; `pl_p5=223.3`).
No candidate exceeded the baseline mean or produced a better endgame tail, so
`nStep=1` remains the default and no five-seed confirmation was warranted.

### T2 — Discount + reward-balance sweep · ✅ completed
**What:** swept the knobs that make the last pellets EV-negative —
`gamma ∈ {0.99, 0.997, 0.999}`, `winBonus ∈ {1000, 2500, 5000}`,
`deathPenalty ∈ {−100, −50}`, and a steeper pellet-escalation cap (6× → 10×).
**Result:** the seed-7, 36-cell screen selected `gamma=0.997`,
`winBonus=1000`, `deathPenalty=-50`, and a 10× escalation cap (36.0% mean
versus 33.5% baseline). Matched five-seed/four-panel confirmation at 2,000
episodes improved mean greedy wins **33.25% → 37.17%**; every seed improved and
the minimum worst-panel mean rose **29.5% → 32.5%**. The winning linear gamma
and shared reward defaults are promoted in the GUI, bench, and environment.
**Implementation:** `pelletEscalationMax` is now an environment/reward-preset
parameter; `overnight-bench.ts` exposes all T2 knobs; and
`scripts/t2-reward-sweep.sh` makes the 36-cell screen config-only.

### T3 — Potential-based reward shaping · ✅ completed, no promotion
**Implementation:** the environment now optionally adds
`γΦ(s') − Φ(s)`, with `Φ(s) = -scale · pelletsLeft / totalPellets` and zero
potential on every terminal state. `potentialShapingScale=0` keeps the baseline
byte-for-byte unchanged; `potentialShapingGamma` must match learner γ when
enabled. The telescoping property is unit-tested, and the bench exposes
`shapingScale`/`shapingGamma` through `scripts/t3-potential-shaping-sweep.sh`.
**Result:** on the promoted linear/T2 baseline (seed 7, 2,000 episodes, four
50-game panels), scale 0 and 25 tied at 36.0% mean / 20.0% worst panel; scale
100 fell to 33.0% mean despite a 30.0% worst panel; scale 250 fell to 32.5% /
20.0%. No scale improved mean greedy wins, so shaping remains disabled and no
five-seed confirmation is warranted.

### T4 — Decouple exploration-optimism from the greedy policy · ✅ completed
**What:** stop optimism from polluting evaluated values: (a) bootstrap unseen
next-states from **0, not `optimisticInit`** in the *target* (`qlearning.ts:151`)
while keeping optimistic init only for *action selection*; and/or (b) in eval,
break Q-ties **toward the most-visited action** (visit counts already exist,
`qlearning.ts:64`) or toward `nearestPelletDir`, instead of randomly.
**Why:** directly explains the train-wins-but-greedy-eval-0 gap (Root cause B,
last bullet). A cleaner greedy argmax may recover much of the existing policy's
latent skill for free.
**Safety:** training calls retain random tie-breaking by default; only evaluation
selects the deterministic mode. Part (a) changes the learning target, so it
still needs a key-independent A/B rather than a byte-identical claim.
**Result:** the deterministic pellet-directed tie-break improved *tabular*
greedy average score 44% (799.7 → 1152.1) on the same policy and evaluation
seeds, so it is the tabular evaluation default. A later controlled linear A/B
found the opposite: deterministic `pellet` ties reduced mean greedy wins from
27.39% to 21.33% by locking exact ties into cycles. Linear therefore defaults
to `random`; both agents expose their own `defaultEvalTieBreak`, and the GUI,
trainer, and bench honor it. The unseen-state bootstrap half remains a separate
optional experiment with no promoted default.

### T5 — Less-aliased state: coarse Pac-Man region · ✅ completed, no promotion
**Implementation:** `pacRegionGrid=3` assigns Pac-Man to one of nine row-major
regions and appends it to the tabular observation key. `pacRegionGrid=1` emits
region 0 and is the baseline default. Key version v12 correctly invalidates
old policies; key string round-trips and 3×3 geometry are unit-tested. The
bench exposes the grid and `scripts/t5-pac-region-sweep.sh` compares both
configurations from scratch.
**Result:** at seed 7, 20,000 episodes, and four 50-game panels, neither grid
won a greedy evaluation game. Grid 3 improved mean `pl_p5` **128.4 → 88.8**,
but grew the Q-table **32,008 → 54,981** states (+72%) and its best signal was
only one training win. This diagnostic tail improvement is insufficient to
promote an incompatible, larger key without a greedy-win or eval-score gain.
Keep `pacRegionGrid=1`; no five-seed confirmation is warranted.

### T7 — Extend the pellet horizon · ✅ completed
**What:** `PELLET_SEARCH_RADIUS = 12` (`observation.ts`) previously bounded the
BFS that produced `nearestPelletDir`/`nearestPelletDist`. When the last few
pellets sat farther than 12 tiles, the direction returned its "none" sentinel
(4) and the distance returned radius+1 — **every pellet feature saturated at
once**, so the agent lost the pellet direction in precisely the states that
decide the win.
**Why:** measured, not theorized. D11 (Finding #14) drove the agent into a
stable attractor of 0 wins with exactly 2 pellets left on every checkpoint,
while its *training* win rate hit an all-time high — ε-greedy noise still finds
the last pellets, the greedy policy never does. This also explains the
long-standing `p5 ≈ 55` tabular plateau and why "the agent farms 75% and stops"
keeps recurring in this log.
**Where:** `PELLET_SEARCH_RADIUS` and `bfsNearestPellet` in `observation.ts`.
**Decision (2026-07-29):** do not start by raising the radius. That would also
change `PELLET_DIST_MAX`, rescale the existing linear value feature, and
confound the test. Keep radius 12 as the fast path and, only on a miss,
continue the **same** BFS until it finds the nearest reachable pellet. Return
the far pellet's direction and true depth, while leaving the current
`min(dist, 13) / 13` feature normalization intact. This changes only the
missing direction signal; it does not revive D11's per-direction BFS or add
features. A reachable nonterminal board should then use sentinel direction 4
only if no pellet is reachable. This semantic change bumps
`OBSERVATION_KEY_VERSION` and `FEATURE_SCHEMA_VERSION`.

**Result (2026-07-29):** every predeclared v4 gate passed.

- Single-seed 60k-episode screen: **27.75% → 39.46%** mean greedy wins,
  pellet-left median 43.4 → 34.2, overall/endgame sentinel rates
  15.72%/58.13% → 0%, and no throughput loss.
- Matched confirmation, five training seeds × 20k episodes × four held-out
  panels: pooled mean **25.54% → 35.17%** (+9.63 points); seed means
  24.22–27.99% → **33.72–36.79%**; minimum worst-panel mean
  22.61% → **32.06%**; mean checkpoint p5 17.95% → **30.75%**.
- Training wins rose 9.65% → 68.69%. This agrees with greedy eval rather than
  hiding a regression, but remains secondary evidence.

The fallback is now the default observation behavior.
`OBSERVATION_KEY_VERSION` is 11 and `FEATURE_SCHEMA_VERSION` is 6.

**D11 correction:** a reconstructed 12-feature D11 probe still converged to
`0 wins, p5 = 2` with the fallback and zero sentinel observations. Post-26k
greedy win rate was 0% in the fallback cell. The horizon was a real and
high-leverage baseline defect, but it was **not the sole cause** of D11's
collapse; correlated features and linear TD dynamics remain implicated. Do
not restore that feature set unchanged.

### T6 — Full-grid CNN Double DQN · portable browser path blocked
**Decision:** the simpler reward, credit-assignment, and compact-key paths have
all been screened without a new policy win. Start a separate CNN Double-DQN
research track; do not replace the promoted linear agent or its CI smoke.
**Current architecture:** a fixed-board tensor with six planes (walls, regular
pellets, power pellets, Pac-Man, dangerous ghosts, edible ghosts), followed by
two stride-2 3×3 convolution blocks (16 then 32 channels), a 128-unit dense
head, and four action Q-values. The downsampling reduces the dense input from
27,776 to 1,792 activations and each online/target network from 3,561,492 to
235,540 parameters. Use a 50k-transition replay buffer, batch 64,
selected-action Huber loss, Adam, Double-DQN action selection, and a
2,000-update target sync. Browser and headless bench share the same agent.
**Runtime decision (2026-07-30):** use `@tensorflow/tfjs` v4.22.0, wrapped by
`src/rl/tfRuntime.ts`. It selects a browser backend for the Vite app and the
portable CPU backend for the Node bench. Do not add native `tfjs-node`: it
would split the browser/headless implementation and introduce platform-specific
binary installation risk. The T6 benchmark must report the selected backend,
steps/sec, and tensor memory.
**Foundation status (2026-07-30):** ✅ six-plane encoder, fixed-capacity replay,
legal-masked Double-DQN target, two-convolution agent, and deterministic unit
checks are implemented in `src/rl/cnnDqn.ts`. The agent is deliberately not
wired into the production trainer. ✅ `scripts/cnn-bench.ts` is the headless
runner; it records backend, environment steps/sec, update count/rate, and
TensorFlow tensor memory in `summary.json`, plus panel metrics in `evals.csv`.
The update path keeps Double-DQN selection, masking, and bootstrap gathering on
the TensorFlow backend; only the final scalar loss is read back. Pass
`profileUpdate=true` to the runner to record individual kernel timings and that
readback duration in `summary.json` before comparing portable backends.
The profile-runner command has a direct `vite-node` development dependency and
does not rely on a transitive `.bin` link. Repository lint is clean under the
current React Hooks rules, preserving the UI's live hyperparameter controls and
training-loop ref behavior through explicit methods/effects.
**Throughput gate:** its CPU update smoke reached only **1.1 environment
steps/sec** (one batch-1 update), far below a practical curve budget. Do not run
the 2k/10k/50k policy gates on this backend. Next decision: benchmark a portable
accelerated backend (WASM or browser WebGL) with the *same* runner contracts;
only continue T6 if it makes the curves reproducible and practical.
**Initial portable result (2026-07-30, superseded for WebGL):** ❌ WASM cannot train this CNN:
TensorFlow.js reports `Conv2DBackpropFilter` is unregistered. A separate
interactive WebGL micro-benchmark is available at
`?cnnWebglBenchmark=1`; it selected WebGL correctly but reached only **0.15
updates/sec** for one real update. That WebGL number included shader compilation
and initial texture upload and is not a steady-state gate result.
**Corrected portable result (2026-07-30):** ✅ the strided model and optimized
tensor-only target/loss path were measured in fresh Chrome at batches 1/16/64.
Thirty warmed updates sustained **8.32/8.34/8.31 updates/sec** and
**8.3/133.4/531.9 samples/sec**. First-update latency was
6,263/3,117/4,270 ms in the fresh session. Chrome reported hardware ANGLE on an
NVIDIA RTX 4080 Laptop GPU, not SwiftShader. `tf.profile()` attributed
10.5/22.9/11.9 ms to kernels while the single scalar loss readback cost
119.6/108.2/106.6 ms; the previous three full-array readbacks are gone. A
repeat run after shader caching confirmed about 8.34 updates/sec. The benchmark
is development-only and the production build emits no TensorFlow.js artifact.
**End-to-end portable result (2026-08-11):** ❌ the development-only
`?cnnTrainerSmoke=1` path now runs a bounded seed-7 batch-64 loop through real
state encoding, inference, environment steps, replay insertion, and updates.
It attributes each phase separately, profiles the first real update's kernels
and scalar-loss readback with `tf.profile()`, and projects the 2k gate from
observed episode length. In fresh Chrome, WebGL completed 177 steps and one
update in 24.6s (**7.2 steps/sec**); inference consumed 91.9% of measured wall
time and the update took 1,987ms. Its deliberately optimistic 118k-step gate
floor was **4.7 hours**. Chrome launched through
`scripts/open-webgpu-chrome.sh` did expose a working WebGPU adapter and complete
the gradient update, resolving the earlier null-adapter question, but regressed
to **1.3 steps/sec** (177 steps in 137.4s); inference consumed 98.6% and the same
floor was **25.6 hours**. These are lower bounds because the untrained smoke
averaged only 59 steps/episode; a learned policy runs longer episodes.
A final bounded in-app WebGL run exercised the shipped per-phase/profile
report: 128 steps and one batch-64 update took 100.0s; inference consumed 96.0%
of wall time. `tf.profile()` reported 52.2ms of kernels, 998.4ms for the scalar
loss readback, and 3,997.7ms total update wall. Encoding, environment, and
replay each rounded to 0.0% of the measured total.
**Measurement correction (2026-08-13):** the pre-loop warm-up now calls the
inference-only profiling path. The previous `act()` warm-up could take its
ε-random branch (and did for seed 7), leaving shader compilation and the first
tensor upload inside the timed loop. Re-run the browser measurements before
using their absolute throughput or gate projections for a runtime decision.
**Decision:** do not run the seed-7 2k/four-panel curve, and therefore do not
start 10k, 50k, or five-seed confirmation. Portable browser training misses
the wall-clock gate before policy quality can be tested. The next T6 step, if
explicitly authorized, is to choose between
`@tensorflow/tfjs-node` (native CPU), `@tensorflow/tfjs-node-gpu` (Linux/CUDA),
or external TensorFlow/PyTorch training with a versioned model export and
browser inference contract. Do not attempt a WASM-only CNN training workaround
unless the missing filter-gradient kernel is implemented upstream or locally.
**Why:** the active linear baseline is now 37.17% mean greedy wins and 32.5%
minimum worst panel after T2 confirmation, but its local hand-features cannot
represent maze-wide pellet layout. The T5 compact key reduced a diagnostic tail
but added states without greedy wins. Full-board spatial capacity is the next
untried lever.
**Gates:** first verify encoder planes, legal-action masking, replay sampling,
and deterministic one-batch loss reduction. Then run seed 7 learning curves at
2k/10k/50k episodes on the existing four panels. A candidate earns five-seed
confirmation only if it exceeds **37.17%** mean greedy wins without falling
below the **32.5%** worst-panel floor at equal or justified compute. Record
throughput and memory; stop the track if the CPU/headless path cannot maintain
reliable, reproducible evaluation.

---

## I. Infra to make the above measurable

### I1 — Single-worker reproducible baseline + fast learning smoke
**Status:** ✅ completed 2026-07-29.
**What:** `scripts/learning-smoke.sh` runs the promoted linear/T7 configuration
twice with one worker, fixed seed, 2,000 episodes, and four disjoint 50-game
panels. It requires identical `evals.csv` and summary output (except elapsed
wall time), then asserts at least 60/200 wins, 30% mean win rate, 18% on the
worst panel, and `pl_p5 = 0` on every panel. It runs in CI via
`npm run test:learning-smoke`.
**Why:** every T-item now has a fast, trustworthy reference that catches RNG,
key, reward, or evaluation regressions before a long experiment is started.
**Evidence:** the initial T7 calibration recorded 67/200 wins (33.5% mean),
20.0% worst panel, and zero `pl_p5`; a second identical run produced
byte-identical evaluation and summary data. The smoke was rerun after T2
promotion and remains reproducible at 72/200 wins (36.0% mean).

### I2 — Sweep ergonomics: expose `nStep`, `lambda`, `gamma`, shaping as first-class CLI knobs
**Done so far:** `evalPanels`, the T2 controls (`gamma`, `winBonus`,
`deathPenalty`, `pelletEscalationMax`), T1's `nStep`, and T3's
`shapingScale`/`shapingGamma` are first-class bench/sweep arguments. `lambda`
remains the linear agent's separately named L2 regularization parameter.
**What:** thread the new T1/T2/T3 knobs through `overnight-bench.ts` and the
sweep scripts so experiments are config-only, no code edits per run.
**Why:** keeps the experiment loop fast and `test_history.md` honest (one knob
per cell). `lambda` is currently hard-coded 0 in the bench (Finding #10 note).

---

## Future / Maybe

Deprioritized — not on the critical path to better training.

### C1 — Maze editor + import/export (D2.6) · ⏸ parked
In-UI editor to draw/edit mazes and import/export them as JSON
(`validateMaze()` already exists in `src/mazes/mazes.ts` to reuse). A real
product/design effort (grid editing, palette, persistence; several PRs) with
**no bearing on training quality** — parked until the agent actually wins.

### Linear function-approximation agent · ▶ active (D8/D9)
Finding #10 described the old state-only feature model and is superseded by
D8's action-conditioned features. D9's target network stabilized that model.
The 2026-07-26 five-seed confirmation averaged 27.55% eval wins with only
0.16 percentage points of seed-to-seed standard deviation. The later soak
proved duration is not a lever, and T7's matched confirmation established the
new 35.17% mean baseline. I1/I2 measurement lock-in is next, not another soak
or α sweep.

**Soak result (2026-07-28):** ran, stopped at 85% (6h50m), analyzed. Learning
is flat across 6.5M episodes; the agent converges by episode ~2,000. It missed
the mean (21.0% vs ≥32%) and worst-panel (19.4% vs ≥25%) targets and met only
the p5 one (16.0%). Its real yield was catching a 6.4-point evaluation
regression from 9b0a880 that four prior documented runs had been scored
against — see Finding #13 and the 2026-07-28 journal entry. The linear
evaluation tie-break is back to `random`, restoring the ~27.5% baseline.

**Soak harness (2026-07-27):** every number in `test_history.md`
was scored on one hardcoded 200-maze panel (`evalEpisodes` games seeded
`1_000_000 + i`), so a repeatable mean there does not prove the policy
generalizes off that panel. `overnight-bench.ts` now takes `evalPanels=<a,b,…>`
(default `1000000` → prior behavior, verified byte-identical) and writes one
`evals.csv` row per panel with `panel` preserved in column 13.
`scripts/run-soak.sh` runs the seeds as independent processes — `merge-
policies.ts` averages tabular Q-tables and has no linear branch, so there is
nothing to federate — and reports `meanWinRate` / `worstPanelMean` /
`checkpointP5`, the three numbers the success bar is stated in.

---

## Recommended order

~~**Long-soak D9 linear**~~ (done 2026-07-28 — flat across 6.5M episodes;
duration is not a lever, see Finding #13) → ~~**feature capacity**~~ (attempted
2026-07-28, both variants regressed — see Finding #14) → ~~**T7 far-pellet
direction**~~ (done 2026-07-29, +9.63 points pooled; D11 not rescued) →
~~**I1**~~ (deterministic learning smoke, done 2026-07-29) → ~~**T2**~~
(reward/γ sweep, done 2026-07-29) → ~~**T1**~~ (n-step screen, no promotion,
done 2026-07-29) → ~~**T3**~~ (potential shaping screen, no promotion, done
2026-07-29) → ~~**T5**~~ (3×3 tabular key screen, no promotion, done
2026-07-29) → **T6** (full-grid CNN Double DQN research track).

**Standing constraint from the soak:** the linear agent converges in ~2,000
episodes. Benchmark it in minutes. If a proposed change is argued to need hours
of training to show its effect, that argument has to explain why this result
does not apply to it.

---

## Quick-reference: file map

| Area | Path |
|------|------|
| Env + rewards + EnvParams + escalation | `src/env/environment.ts` |
| Observation / state key | `src/env/observation.ts` |
| Tabular agent (update, optimism, act) | `src/rl/qlearning.ts` |
| Linear agent (active) | `src/rl/linearQlearning.ts` |
| Training loop + eval | `src/rl/trainingController.ts` |
| Reward presets | `src/rl/rewardPresets.ts` |
| Ghost AI | `src/ghosts/ghostAi.ts` |
| Bench / sweep / merge CLIs | `scripts/*` |
| Empirical log (READ FIRST) | `test_history.md` |

### 2026-12-06 — Native CNN runtime
- [x] Optional Node-only native GPU/CPU backend selection and startup checks.
- [ ] Run matched CPU/CUDA CNN benchmarks on GPU-enabled host (Node 22);
  compare equal-step and equal-clock learning before promoting anything.
- Linear remains the default; browser runtime unchanged.

- [x] User-host native GPU CNN training confirmed: 607.47 steps/s over 45 s
  (11.18x observed versus earlier unmatched CPU configuration).
- Matched backend comparison and full-board learning evaluation remain open.

- [x] Million-step native GPU seed-7 CNN run completed; 0/400 full-board
  wins and zero training wins. Current configuration failed learning gate.
- [ ] Diagnose learning failure with bounded tests before additional long
  CNN runs; no promotion or default changes.

- [x] Diagnose saved CNN: full-board reversal collapse and curriculum-specific
  learning; actual CPU tensor update fixture passed.
- [ ] Run same checkpoint diagnostic and update fixture on native GPU; compare
  numerical behavior. Screen curriculum first with controlled short runs;
  investigate previous-action representation and reward treatment separately.

- [x] Native GPU checkpoint diagnostic and controlled update fixture matched
  CPU; all recorded behavior metrics identical across 72 games/backend.
- [ ] Matched 100k-step curriculum screen (.9 versus 0), fresh seed-7 models;
  compare full-board evaluation and reversal rates before longer runs.

- [x] 100k-step seed-7 curriculum screen: zero curriculum improved mean
  full-board eval score 234.00 -> 674.61, both 0/200 wins. CNN bench default
  now zero; production linear defaults unchanged.
- [ ] Confirm on additional seeds with saved weights and intermediate budgets;
  control exploration schedule and RNG separately before causal claims.

- [x] Seed-11 replication and checkpoint diagnostics: zero curriculum improves
  score on all panels and reduces full-board reversal rate 41.44% -> 13.15%.
  Both 0/200 wins; retain zero CNN bench default.
- [ ] Full-board-only learning curve at 250k and 500k steps; preserve weights,
  compare against 100k checkpoint before another million-step run.

- [x] Full-board learning curve completed at 250k and 1M (user substituted
  1M for 500k); 1M score 1881.97 vs 1322.17 at 100k, still zero wins.
  Checkpoint diagnostics show low full-board reversals but poor depleted-board
  generalization. No promotion or further duration scaling yet.
- [ ] Quantify Q calibration against empirical discounted returns and identify
  capture/timeout and missing-observation failure modes; then screen one
  targeted training hyperparameter at a time.

- [x] Greedy-return/capture calibration: 72/72 captures, terminal conditional
  Q error grows from +61.92 at 100k to +511.79 at 1M; early returns remain
  underestimated. No default change. Missing observation features identified
  by code inspection, causal effect untested.
- [ ] Matched 250k CNN gamma screen (.99 vs .997), seeds 7/11, same other
  settings, common full-board evaluation and calibration panels. Qualify
  by wins, capture behavior and return calibration before longer runs.

- [x] Gamma screen runner and CPU end-to-end smoke; full GPU comparison
  pending host execution (agent context lacks /dev/nvidia0).
  Run `bash scripts/cnn-gamma-screen.sh` under Node 22.

- [x] Matched gamma screen completed: .99 improved pooled score 46.85%
  and terminal calibration on both seeds, still zero wins. Shared experimental
  CNN default .99; production linear unchanged.
- [ ] Diagnose missing state features/observation aliasing before adding
  feature planes; compare against the .99 CNN baseline at matched budget.

- [x] Natural alias audit: 99 distinct repeated-observation pairs, 60
  next-observation divergences, 6 four-move capture divergences (one game).
  Heading/identity are joint suspects; causal attribution untested.
- [ ] Implement opt-in expanded CNN encoder with identity-conditioned ghost
  position/heading, preserving six-plane checkpoint compatibility; matched
  .99 250k screen before promotion. Consider separate timer/action ablations.

- [x] Shared ghost heading as the CNN observation default, optional ghost
  identity for two-ghost runs, legacy checkpoint compatibility verified.
- [ ] Compare legacy, heading and heading-identity at matched gamma .99 and
  250k steps on seeds 7 and 11. Evaluate win rate and capture behavior.

- [x] Compared CNN layouts at .99 and 250k steps on seeds 7 and 11.
  Each layout went 0/400. Both expanded layouts regressed in score on both
  seeds versus saved legacy controls. Use six-plane as the CNN control.
  Heading remains the GUI smoke baseline and identity remains opt-in.

- [x] Added CNN reward screen for the four UI presets and single-change
  ghost-bonus and capture-penalty candidates. Common default scoring at eval.
- [ ] Run the matched 100k reward screen and confirm any promising setting
  on fresh game and training seeds. Compare board clears and pellet coverage.

- [x] Overnight CNN reward sweep complete. Ghost-hunting improved held-out
  pellet coverage at 1M steps, while both arms went 0/600 in confirmation.
- [x] Replayed six 1M-step ghost-hunting checkpoints from both sweeps. The
  final decision had an immediate escape in 120/120 captured games. The
  chosen moves in the preceding seven ticks still allowed a four-tick escape.

- [x] Implemented two-level factorial CNN screening with pairwise effects,
  a joint configuration proposal and held-out confirmation.
- [x] Completed the focused five-factor GPU screen, shortlist and confirmation.
  Factor-007 led ghost-hunting by 22.90 pellets at 500k steps and trailed by
  17.21 in the fresh 1M-step confirmation. Both went 0/600. Keep ghost-hunting
  as the research reference and defer further reward tuning.
- [x] Screened one-step capture examples against ghost-hunting on three fresh
  CNN training seeds and two fresh game panels. Both arms went 0/180. The
  candidate left 7.11 more pellets on average and regressed on two seeds.
  Stop this candidate at screening. Keep existing defaults.
- [x] Natural-endgame CNN screen complete. A 20% mix of real late-game
  starts raised trailing-five 10-pellet clear rate from 0% to 3.17%, below
  the 5-point confirmation gate. Across all ten checkpoints neither arm
  reached 30 pellets from a full board in 1,800 evaluations per arm.
  Keep the natural-endgame evaluation panels and the existing defaults.
- [x] Successful teacher finishes raised trailing-five 10-pellet clears
  from 2.83% to 19.33%, with gains on all three seeds. Both arms failed
  to reach 30 pellets from full boards.
- [x] Confirmed the teacher-finish gain at 1M on six fresh seed pairs.
  Trailing-five 10-pellet clear rate gained 8.92 points and improved on
  five seeds. Neither arm reached 30 pellets from a full board.
- [x] The 30-to-10 teacher-route screen regressed on all three seeds at
  500k, and full-board coverage regressed. Retire this variant.
- [x] One-step capture intervention improved full-board coverage on all
  six frozen policies. It produced zero clears and only 4/240 games
  reached 30 pellets. Early collision avoidance alone leaves a large
  full-board routing gap.
- [x] Full-board teacher replay failed. Both arms had zero reaches at 60
  pellets in 2,400 evaluations per arm. At 500k, clear rates from 10 and
  30 pellets both regressed.
- [x] Direct teacher-action supervision matched 91.8–93.3% of held-out
  teacher decisions at the final checkpoints. All 960 full-board clone
  evaluations ended in capture. Endgame retention failed.
- [x] Teacher recovery on clone-visited states produced 26/66 clears
  after a nonfatal first disagreement and 50/120 from the final
  pre-capture decision. The clone lost every matched continuation.
- [x] Teacher corrections on the clones' own trajectories failed the
  full-board and endgame-retention gates. Clears from 10 improved from
  9.0% to 12.0% over the matched control. Clears from 30 lagged the
  frozen DQN and neither arm reached 60 pellets from spawn.
- [x] Successful teacher recovery continuations improved clears from 30
  and 10 pellets on all three seeds and passed endgame retention.
  Neither arm cleared a full board or reached 60 pellets from spawn.
- [ ] Run the frozen recovery takeover comparison on 40 fresh full boards
  per checkpoint. Compare one teacher move, 16 moves, and teacher control
  through termination from the same first imminent capture. The pilot
  cleared 0, 1, and 3 of 12 boards in those arms, respectively.
