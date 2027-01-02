# Test History

A running log of training experiments, configurations, and results — so future
sessions can pick up where we left off without re-litigating settled questions.

**How to use this file:**
- Read [Current State](#current-state) first to see where the agent is today.
- Skim [Findings](#findings) to avoid repeating mistakes.
- Use [Test Runs](#test-runs) to compare a new run against historical baselines.
- Append a new entry to [Test Runs](#test-runs) after every meaningful experiment.

---

## Current State

**2026-12-15** — The guarded linear learner is the default on the two-ghost
Classic board. See [full-board results](#2026-12-15--linear-route-guard)
for the 995/1,000 shipped checkpoint and the unassisted comparison.
The tabular observation key is v12, including the optional region. Earlier
results and version notes below are historical.

### Historical baselines

**Observation key version:** v11 (`v11:wallMask:pelletDir:gc0:gh0:gc1:gh1:lastAction:pelletsBucket:powerBucket`)
— v10 made `wallMask` tunnel-aware; v11 resolves the direction to reachable
pellets beyond radius 12. ⚠️ Policies below v11 no longer load (`load()`
discards them on key-version mismatch) and must be retrained.

### 2-Ghost Tabular — Historical Baseline

| | |
|---|---|
| **Best policy on disk** | `bench-out/20260516-224305-2g-curric07/policy-merged.json` |
| **Q-table size** | ~218k states (merged across 32 workers) |
| **Eval `p5` (best chunk avg)** | **54.4 pellets remaining** (out of ~218) |
| **Best single eval game** | 12.8 pellets remaining (worker-01 of curric07 run) |
| **Best eval win rate** | 2.5% (5/200 in a single eval pass) |
| **Status** | Retained as the tabular baseline; linear is the active confirmation track |

### 2-Ghost Linear — July confirmation

| | |
|---|---|
| **Latest run** | `bench-out/20260729-010944-t7-fallback-confirm/` |
| **Seeds** | 7, 1007, 2007, 3007, 4007 (20k episodes each) |
| **Training wins** | 68,692 / 100,000 episodes (**68.69% pooled**) |
| **Mean eval win rate** | **35.17%** (seed means 33.72–36.79%) |
| **Worst held-out panel** | **32.06%** minimum across seed-level worst panels |
| **Checkpoint fifth percentile** | **30.75%** for every seed |
| **Status** | T7, I1, and T2 confirmed; T1/T3/T5 screened with no promotion; portable T6 training is blocked on throughput |

### 3-Ghost — Paused

| | |
|---|---|
| **Best policy on disk** | `bench-out/ab-3a-20260516/policy-latest.json` |
| **Q-table size** | ~133k states (single worker) |
| **Best eval `p5`** | 35 pellets remaining (single worker) |
| **Best training wins** | 4,019 in 1 hour (1 worker, curriculum=0.2) |
| **Greedy eval wins** | **0** — never reached threshold |
| **Status** | Shelved until 2-ghost is solidly solved. Transfer-learning from 2g policy is the plan. |

### 4-Ghost — Untouched

| | |
|---|---|
| **Best policy on disk** | `bench-out/_archive/pre-ab-tests/run5-4ghosts/policy-latest.json` (stale) |
| **Status** | Only a 25-min stale run exists. Not in active development. |

**Active reward preset (default):**
- `pelletReward=5` × pellet-escalation (1×→10× as pellets clear)
- `powerPelletReward=20` × pellet-escalation
- `deathPenalty=-50`
- `stepPenalty=-0.1`
- `survivalReward=0`
- `ghostEatReward=30` (×combo)
- `winBonus=1000`

**Active hyperparameter defaults (shared by GUI and overnight bench):**
- Tabular: `alpha=0.1  gamma=0.99`
- Tabular exploration: `eps=0.5  epsDecay=0.999997  epsMin=0.20`
- Tabular endgame: `endgameEpsilon=0.25  endgameBucketThreshold=1`
- Linear: `alpha=0.02  gamma=0.997`
- Linear exploration: `eps=0.3  epsDecay=0.9995  epsMin=0.05`
- Linear stabilization: `targetSyncSteps=2000`
- `optimisticInit=50` (tabular Q-init)
- Bench: `endgameCurriculum=0.90  evalEpisodes=200  evalEvery=2000  maxSteps=1000`

---

## Configuration Knobs Reference

| Knob | Where | Default | Range tested | What it does |
|---|---|---|---|---|
| `endgameCurriculum` | CLI | 0.90 | 0, 0.2, 0.5, 0.7, 0.9 | P(start episode in 10-25% pellets) |
| `endgameEpsilon` | CLI | 0.25 tabular / 0 linear | 0, 0.25, 0.4 | ε floor when in late-game bucket |
| `endgameBucket` | CLI | 1 | 1 | bucket ≤ this triggers endgameEps |
| `winBonus` | env preset | 1000 | 200, 1000 | reward for clearing all pellets |
| `optimisticInit` | hyper | 50 | -1, 50 | initial Q-value for unseen state-actions |
| `maxSteps` | CLI | 1000 | 400, 800, 1000 | episode timeout |
| `evalEpisodes` | CLI | 200 | 30, 50, 200 | greedy eval games per pass |

---

## Code Change Log

Reverse-chronological. Each commit hash is in `git log` for full diffs.

### Infrastructure / observability
| Hash | Change | Why |
|---|---|---|
| `25dc5d4` | Validate `loadPolicy=` up-front; nullglob the merge step | 32 silent crashes if path typo'd |
| `da23704` | Timestamped+labeled top-level folders, fail-fast on collision (Options A + B) | Old runs got mixed across executions |
| `9e1ddde` | Parallel federated training (run-parallel.sh + merge-policies.ts) | Use all 32 threads |
| `1321043` | Per-eval pelletsLeft quintile histogram | distinguish "lucky run" from consistent close finishes |
| `ebda317` | Bump default `evalEpisodes` 30 → 200 | SE was ~100 pts, larger than typical learning gain |
| `ac7c178` | Add `pelletsLeft`, `termReason`, `stdScore`, `wins` columns | original 0-win diagnosis was blind |
| `443f952` | Bench reapplies CLI hypers after `agent.load()` | Bug: load() overrode CLI ε/α/γ |

### Agent / environment
| Hash | Change | Why |
|---|---|---|
| _(deep-dive-audit branch, D3.2)_ | **Frightened ghosts may now reverse to flee** (flee over `legal`, not the reverse-filtered `candidates`) | ⚠️ **Behavior change — affects baseline.** Widens Pac's ghost-eat window after a power pellet so `ghostEatReward` stays learnable; a cornered edible ghost no longer stalls. Eval/training numbers from before this commit are not directly comparable for power-pellet-heavy play. |
| `6fa8952` | Add `powerPelletsLeftBucket` to obs (key v7, 3 buckets) | Agent had no signal about power-pellet panic-button availability |
| `212e472` | State-conditional ε floor (`endgameEpsilon`) | Concentrate exploration in late-game (Priority 3b) |
| `1b53afb` | Env-level endgame-curriculum reset (`clearPelletsTo`) | Force exposure to endgame states (Priority 3a) |
| `7ebbac3` | Bump default `maxSteps` 400 → 800 | 400 made winning physically impossible |
| `6fe2bdf` | Add `pelletsRemainingBucket` to obs (key v6, 5 buckets) | Same obs in opening vs endgame is wrong |
| `a2cc282` | Reward reshape: `winBonus=1000`, drop `survivalReward`, pellet-escalation 1×→6× | Agent was paid to loiter, not to win |
| `4687cce` | Optimistic Q-init (`-1` → `50`) | Pessimistic init caused premature commitment |
| `7260980` | Slow ε decay (`0.999`→`0.99999`), raise floor (`0.05`→`0.15`) | ε hit floor by ep 4.6k — agent locked into mediocre policy |

---

## Findings

Things we now consider settled. Don't waste time re-testing these unless something fundamental changes.

1. **Win rate of 0 was *not* an unsolvable problem.** It required ALL of: optimistic init, slower ε decay, higher ε floor, win bonus 5×, pellet-escalation reward, endgame curriculum, larger state space (pelletsRemainingBucket + powerPelletsLeftBucket), and `maxSteps=800`. Removing any one of these may regress to 0% wins.

2. **`load()` does not preserve CLI overrides — bench reapplies them.** If you write a new caller of `QLearningAgent.load()` outside the bench, remember this. (`src/App.tsx` *intentionally* keeps the saved hyper; bench overrides.)

3. **The `default` reward preset was a survival preset in disguise.** `survivalReward=0.02 × 150 steps = +3` reward just for being alive, dwarfing the win bonus of 200. Now `survivalReward=0` and `winBonus=1000` with pellet-escalation. Don't reintroduce survivalReward without re-testing.

4. **`maxSteps=400` makes winning physically impossible.** A maze has ~280 pellets, and an optimal path is ~290 steps. 400 leaves no slack for ghost evasion. Use `≥800`.

5. **Pessimistic Q-init (`-1`) was bad.** After the first positively-rewarded action in a state, the agent stopped exploring other actions. Optimistic init (`50`) is the default. Tests assume this; pass `optimisticInit: -1` explicitly if you need the old behavior.

6. **`endgameEpsilon=0.4` *hurts* when combined with curriculum.** The ab-3ab run showed combining 3a+3b yielded 670× *fewer* wins than 3a alone. The hypothesis is `endgameEpsilon` thrashes the late-game policy the curriculum is trying to teach. Don't enable both without justification.

7. **Eval `winRate` rounds to 0 below the noise floor.** Always look at the `wins` column (raw count) and `minPelletsLeft` / `p5` — they show signal long before `winRate` shows above 0.000.

8. **The `run-overnight.sh` auto-detect-seed-across-bench-out behavior was a bug**, not a feature. It silently mixed two separate executions. Current behavior: only auto-pick seed from the *current* top-level folder; cross-experiment seeds must be passed explicitly.

9. **Folder convention:** `bench-out/<YYYYMMDD-HHMMSS>-<desc>/{run*,worker-*}/`. Both runners honor it. Old-style flat folders (`bench-out/run1-baseline/`) are pre-2026-05-16 and live in `bench-out/_archive/`.

10. **Historical (superseded by Finding #12): the state-only linear agent was far behind tabular.** After D5.9 gave the linear agent continuous pellet/ghost distances (`nearestPelletDist`, `nearestGhostDists`) instead of re-discretized buckets, a 5-min `algorithm-compare.sh` run (seed 7, `stepPenalty=-0.02`, `endgameCurriculum=0.90`, linear `alpha=0.01`) still showed: tabular greedy eval **avgScore 958** (eats down to 133 pellets left) vs linear **avgScore 107**, dying in ~36 steps with near-zero score variance — a degenerate policy that barely moves. The continuous representation was necessary but not sufficient. A follow-up **α sweep** (2026-06-17, 6 configs × 5 min, seed 7; see Test Runs) confirmed α was not the missing lever: viable α values clustered near ~300 peak eval while α=0.3 diverged. D8 later identified the structural issue: every action saw the same state-only feature vector.

11. **Greedy/eval tie-breaking matters — `random` ties throw away tabular policy quality (roadmap T4).** `QLearningAgent.act()` historically broke ties between equal-max Q-values *randomly*. Because optimistic init leaves unvisited slots at 50, aliased/under-trained states have many ties, so under ε=0 eval the greedy policy partly degrades to a random walk. A deterministic **`pellet` tie-break** (steer a tied choice toward `nearestPelletDir`, else most-visited) lifts greedy **avgScore +44%** (799.7 → 1152.1) on the *same* Q-table and eval seeds, no retraining (2026-06-27; fresh 3-min v9 single-worker policy, 95k states, 200 eval games; `visits` mode was ~neutral at 773.9). `pellet` is the tabular GUI/headless evaluation default; exploratory training still uses random ties. Finding #13 supersedes the earlier shared-default conclusion for the linear agent, which defaults to `random`. A short 3-worker v9 smoke confirmed the federated path uses the tabular default, but was too compute-limited to establish a learning improvement. **Next:** T4(a) (bootstrap unseen next-states from 0, not optimisticInit) remains a separate, unvalidated experiment.

12. **Action-conditioned features made linear Q-learning the leading 2-ghost agent.** D8 replaced the structurally inadequate `w_a·f(s)` state-only representation with shared action-conditioned features `w·f(s,a)`. D9 added a 2,000-update target network to stabilize bootstrap targets. A corrected 2026-07-26 seed-7 comparison averaged 27.7% eval wins, and the follow-up five-seed run confirmed **27.55%** (seed means 27.42–27.84%, seed std 0.16 points, 95% t-interval 27.35–27.76%). Across 763,924 episodes it recorded **79,320 training wins (10.38%)**. Mean final evaluation was 29.30%; 99.3–99.7% of each seed's checkpoints had `p5=0`. Individual checkpoints still occasionally dipped as low as 1.5%, so a longer soak should measure tail stability even though the cross-seed mean is repeatable. **(Soak run 2026-07-28 — see Finding #13; the tail does *not* improve with training time.)**

13. **The linear agent converges in ~2,000 episodes, and `pellet` tie-breaking costs it 6 points.** Two results from the 2026-07-28 soak (5 seeds × ~6.5M episodes, stopped at 85%):
    - **Training duration is not a lever.** Win rate is flat end to end. Seed 7 by decile: 20.86% (ep 2k–648k) → 21.28% (ep 5.8M–6.5M); first-100 vs last-100 checkpoints across all five seeds differ by −0.30 to +0.58 points. The agent is converged by its first checkpoint at episode 2,016. Cap linear runs at minutes, not hours.
    - **Finding #11's `pellet` default does not transfer from the tabular agent to the linear one.** 9b0a880 (2026-07-27) pointed the linear agent at it on the premise that continuous Q-values never tie. Measured: **1.7% of multi-action decisions are exact ties** (`features[0]` bias and `features[3]` pellet-distance are action-independent and cancel in the argmax; most of the rest are binary). Deterministic tie resolution cycles. A/B at seed 7, 8 min, tie-break the only variable: **`random` 27.39% vs `pellet` 21.33%** mean eval wins, max checkpoint 37.0% vs 27.0%, avgLen 362.4 vs 396.0, training win rate identical (10.27% vs 10.28%). The linear default is now `random`; the tabular default stays `pellet`. Each agent declares its own `defaultEvalTieBreak`.
    - **Held-out panels were not where the surprise was.** Pooled over ~16k checkpoints each: panel 1000000 = 21.3%, 2000000 = 21.7%, 3000000 = **19.4%**, 4000000 = 21.8%. The historical single panel was never badly unrepresentative.

14. **The endgame blind spot is the pellet horizon, and it is measured.** D11's feature work (2026-07-28) failed in a way that localized the problem precisely. Adding a second pellet-distance feature drove the agent into a stable attractor: 0 wins with **exactly 2 pellets left**, on every checkpoint from ~26k episodes onward, while its *training* win rate hit an all-time high of 12.06%. `PELLET_SEARCH_RADIUS=12` means the last pellets are beyond the BFS horizon, so every pellet-distance feature returns its "none in range" sentinel (1.0) and carries **no gradient in exactly the states that decide the win**. The agent is not failing to learn the endgame; it cannot see it. At ε=0.05 random exploration still stumbles into the last pellets, which is why training wins rose while greedy eval collapsed to ~1%. **Consequence:** fix the horizon before adding any further pellet-direction/distance feature — otherwise more features simply add weight mass to a saturated signal. This is the concrete, measurable form of Root cause A ("the state representation aliases away the maze").

15. **Far-pellet direction was a large baseline lever, but not the complete D11 diagnosis.** A matched five-seed/four-panel comparison at 20k episodes raised pooled greedy wins **25.54% → 35.17%** (+9.63 points), seed means 24.22–27.99% → 33.72–36.79%, minimum worst-panel mean 22.61% → 32.06%, and mean checkpoint p5 17.95% → 30.75%. The bounded baseline used sentinel direction 4 on 15.30% of all eval decisions and 57.12% of bucket-0 decisions; continuing the same BFS removed both rates entirely. Training wins rose 9.65% → 68.69%. However, a documented reconstruction of D11's 12-feature superset still collapsed with the fallback: post-26k greedy win rate was **0%** and 64/65 checkpoints had `p5=2`, despite zero sentinel observations. This corrects Finding #14's single-cause wording: the horizon hid a real action signal and was worth fixing, but correlated feature/TD dynamics also caused the D11 attractor.

---

## Test Runs

Organized by ghost count, reverse-chronological within each section. Each entry:
config, top-level stats, what it told us.

**Quick index:**
- [2-Ghost runs](#2-ghost-runs) — 15 runs, active development track
- [3-Ghost runs](#3-ghost-runs) — 5 runs, paused at 0 greedy wins
- [4-Ghost runs](#4-ghost-runs) — 1 stale run
- [Mixed / Pre-fix](#mixed--pre-fix-runs) — pre-2026-05-16 layout, archived

---

### 2-Ghost runs

#### 2026-12-04 — Full-board plateau and single-action replays

Working tree at `1ed3daf` plus the November changes. Each cell counts
greedy wins in 200 classic two-ghost games. Each step budget restarts the
same seeded training stream. Panels start at 9.1M, 9.2M, 9.3M and 9.4M,
50 consecutive game seeds each. Random tie draws restart at 0xE0A1 per
panel. The five policies share the games, so the 1,000 outcomes per row
are dependent. Zeroing all nine weights gave 0/200 on these games.

| Steps | Seed 7 | 11 | 23 | 47 | 71 | Mean wins | Worst pooled panel | Cumulative exploratory wins, all seeds |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 62 | 35 | 57 | 62 | 60 | 27.6% | 21.2% | 0 |
| 10,000 | 47 | 56 | 56 | 56 | 56 | 27.1% | 22.4% | 0 |
| 102,958 | 65 | 70 | 65 | 70 | 70 | 34.0% | 29.2% | 2 |
| 500,000 | 65 | 65 | 65 | 71 | 71 | 33.7% | 30.0% | 369 |

Seed 7 agreed at all 12,897 decisions with at least three legal moves on
the 102,958-step paths when comparing the two late policies with the same
tie draws. The 135 captures left a median of 115 pellets. For each capture,
replay the original seeded prefix, override one move and resume the earlier
greedy policy from the original post-decision tie RNG offset. Test every
legal alternative in the final 16 decisions, including reversals. Each
column counts games, once each, with at least one qualifying branch.

| Last decisions searched | Finish later or win | Finish ≥32 steps later or win | Win |
|---:|---:|---:|---:|
| 1 | 20 | 8 | 5 |
| 4 | 114 | 108 | 80 |
| 8 | 130 | 125 | 101 |
| 16 | 133 | 131 | 125 |

With perfect eight-step warnings, take the first alternative in environment
order that wins or lasts beyond eight steps from the decision. Search
chronologically inside that window and intervene only once. This rescued
70 losses, versus 101 when choosing with knowledge of the final result.
Both diagnostics know the realized future. They exclude false alarms on
winning games and do not measure a deployable policy.

Reproduce the curve from the repository root for each seed and step budget
using `node node_modules/vite-node/dist/cli.mjs scripts/overnight-bench.ts --
trainingSteps=<steps> evalEvery=1000000000 evalEpisodes=50
evalPanels=9100000,9200000,9300000,9400000 snapshotEvery=0 reportEvery=60
seed=<seed> outDir=<directory>`. All other settings use the shared preset.
Local artifacts in `bench-out/2026-12-04-plateau/` include `before.patch`,
`new-files.tgz`, summaries, policies, CSVs, `probe.ts`, `zero.ts`,
`probe-random.jsonl`, `zero-random.jsonl` and `check.py`. Seed 7 directories
are named by step count, the others by seed and step count. Run each probe
with vite-node from the root and validate from the artifact directory with
`python3 check.py`. Ignore the first attempt's `replays.jsonl` and
`zero.jsonl`, which used the tabular tie rule. Artifacts are gitignored.

#### 2026-11-27 — Corridor exit arrival margin

Both variants used the corrected full-board linear preset and exactly
102,958 environment steps per training run. The tenth feature is the
earliest active dangerous ghost's shortest-path time to the next junction
minus Pac-Man's corridor time, divided by 12 and clipped to [−1, 1].
A blocked direction, dead end, or missing reachable threat yields zero.
The pre-run hypothesis was that the feature would raise held-out wins and
reduce unavoidable final-turn captures without lowering the worst panel.

| Training seed | Variant | Completed episodes | Greedy wins by panel, each out of 50 | Captures | Unavoidable captures |
|---:|---|---:|---|---:|---:|
| 7 (screen) | Baseline | 2,000 | 19 / 20 / 13 / 16 | 132 | 105 |
| 7 (screen) | Corridor | 2,052 | 23 / 22 / 21 / 18 | 116 | 96 |
| 11 | Baseline | 1,997 | 18 / 22 / 20 / 16 | 124 | 106 |
| 11 | Corridor | 2,000 | 16 / 20 / 23 / 12 | 129 | 103 |
| 23 | Baseline | 1,971 | 18 / 22 / 20 / 18 | 122 | 103 |
| 23 | Corridor | 2,022 | 16 / 20 / 23 / 12 | 129 | 103 |
| 47 | Baseline | 2,023 | 18 / 22 / 20 / 16 | 124 | 106 |
| 47 | Corridor | 2,036 | 16 / 19 / 23 / 12 | 130 | 104 |
| 71 | Baseline | 2,019 | 18 / 22 / 20 / 16 | 124 | 106 |
| 71 | Corridor | 1,977 | 16 / 19 / 23 / 12 | 130 | 104 |
| 97 | Baseline | 2,013 | 18 / 22 / 20 / 18 | 122 | 103 |
| 97 | Corridor | 2,027 | 16 / 19 / 23 / 12 | 130 | 104 |

Screen panels started at 1M, 2M, 3M and 4M. Confirmation used fresh panels
starting at 5M, 6M, 7M and 8M. The same 50 game seeds per panel were reused
across trained policies to pair the comparisons. A capture is unavoidable on
the final tick if replaying the original action prefix from its evaluation
seed produces a capture for every legal final action. Timeouts are counted
separately from captures by the environment.

| Confirmation result | Baseline | Corridor |
|---|---:|---:|
| Wins across all five seeds | 384/1,000 (38.4%) | 352/1,000 (35.2%) |
| Worst pooled panel | 84/250 (33.6%) | 60/250 (24.0%) |
| Worst individual seed/panel | 16/50 (32.0%) | 12/50 (24.0%) |
| Unavoidable captures per game | 524/1,000 (52.4%) | 518/1,000 (51.8%) |

The historical 37.17% mean and 32.5% worst panel use different training or
evaluation conditions. The matched baseline is the comparator here. The
corridor feature regressed in all five paired win-rate comparisons. It remains
opt-in with `corridorExitFeature=1`.

Run manifest, dirty patch, logs, policies, and per-panel CSVs are in
`bench-out/2026-11-27-corridor-exit/` (gitignored). Reproduce each policy with
`npm exec vite-node -- scripts/overnight-bench.ts -- trainingSteps=102958
evalEvery=1000000000 evalEpisodes=50 evalCaptureAudit=1 snapshotEvery=0
reportEvery=60 seed=<training-seed> evalPanels=<panel-bases>
corridorExitFeature=<0-or-1> outDir=<run-directory>`. The default tie RNG
starts at `0xE0A1` for each panel.

#### 2026-11-27 — Learning plateau and evaluation isolation audit

Revision `1ed3daf`, classic maze, two ghosts, training seed 7. Each frozen
policy played 50 full-board games on each of the four standard panels, in
order 1000000, 2000000, 3000000, 4000000. Evaluation uses each agent's
default greedy tie-break. The ordinary bench uses a step penalty of −0.1.
The CI smoke explicitly sets −0.02. These comparisons match episode counts.
The step counts show the difference in experience collected.

| Agent and start distribution | Episodes | Training steps | Training wins | Full-board wins by panel | Total |
|---|---:|---:|---:|---|---:|
| Default tabular, 90% endgame starts | 2,000 | 80,459 | 0 | 1 / 0 / 0 / 0 | 1/200 |
| Linear, 90% endgame starts | 2,000 | 169,453 | 518 | 19 / 20 / 10 / 18 | 67/200 |
| Linear, full starts only | 2,000 | 102,958 | 0 | 19 / 20 / 13 / 16 | 68/200 |
| Linear, 90% endgame starts, CI smoke | 2,000 | 170,173 | 540 | 22 / 18 / 10 / 22 | 72/200 |
| Linear, 90% endgame starts | 10,000 | 1,084,362 | 5,258 | 16 / 17 / 16 / 17 | 66/200 |

The 10k bench wrote checkpoints at episodes 2,005, 4,012, 6,025 and 8,049
with 63, 66, 59 and 63 wins. The 66/200 endpoint above comes from evaluating
the saved 10,000-episode weights separately. Repeating that procedure on the
saved 2,000-episode weights reproduced all four original panel counts.

Three frozen controls used the same linear inference path with no training.
Zero weights and a nearest-pellet-only weight each won 0/200. A fixed vector
of `[0,0,1,0,-8,-2,0.05,0,-0.1]`, which adds ghost avoidance and a small
reversal cost, won 68/200 (19 / 20 / 13 / 16). This is a diagnostic on
the existing panels. A one-game margin provides no basis to promote a policy.

On states visited by the 2k policy, the 2k and 10k policies selected the same
action on 60,121/61,233 decisions with at least two legal actions, including
12,659/12,776 with at least three. Both policies used the same fixed draw
of 0.5 for this comparison. Rollouts themselves used seeded random ties.
All 133 losses at 2k and all 134 at 10k ended before the step cap. The median
unsuccessful board had 92 and 113 pellets remaining, respectively. Replaying
each 2k loss to its final decision under the same seed gave 115 cases with
an alternative legal action. In only 25 of all 133 losses did any alternative
survive the next tick. None won on that tick.

For the evaluation-isolation check, the two linear 2k runs differed only in
`evalEvery=2000` versus `1000`. The extra pass fired at episode 1,041.
Episode 1,042 finished with 37 versus 268 pellets left. The runs finished
with 169,453 versus 168,664 training steps and different weights. The latter
run never scored its final policy. This is a reproducibility defect.

Reproduce the main run with `node node_modules/vite-node/dist/cli.mjs
scripts/overnight-bench.ts -- algorithm=linear episodes=2000 seed=7
evalEvery=2000 evalEpisodes=50 evalPanels=1000000,2000000,3000000,4000000
outDir=<new-directory>`. Vary only the parameter named for each comparison.
The smoke ran twice through `npm run test:learning-smoke`. Per-run CSVs,
policies, and the standalone replay and evaluation probes were written to
`/tmp/pac-learn-review-gK2UTmk7/` in the audit workspace.

#### 2026-08-11 — end-to-end browser batch-64 trainer smoke — ❌ portable T6 gate blocked

- **Goal:** measure the complete browser loop—not only warmed updates—before
  spending compute on the seed-7 2k/four-panel CNN gate.
- **Config:** seed 7, classic maze, two ghosts, CNN batch 64,
  `trainEvery=128`, 64-transition smoke warm-up, three untrained episodes
  (177 environment steps), one real update. The query-gated
  `?cnnTrainerSmoke=1` panel measures encoding, action selection, environment,
  replay insertion, and updates; the first update is profiled with
  `tf.profile()` for kernel and scalar-loss readback timing.

| Backend | Wall | Steps/sec | Inference share | Update ms | Optimistic 2k floor |
|---|---:|---:|---:|---:|---:|
| WebGL | 24.6s | 7.2 | 91.9% | 1,987.2 | 4.7h |
| WebGPU + Vulkan flags | 137.4s | 1.3 | 98.6% | 1,946.3 | 25.6h |

- **Final bounded profile:** the updated in-app WebGL smoke ran 128 steps and
  one batch-64 update in 100.0s (1.3 steps/sec). Encoding was 0.049ms/step,
  environment/legal actions 0.039ms, replay insertion 0.013ms, and inference
  749.84ms (96.0% of wall). `tf.profile()` attributed 52.2ms to kernels,
  998.4ms to scalar-loss readback, and 3,997.7ms to complete update wall.
- **WebGPU retest:** fresh Chrome launched through
  `scripts/open-webgpu-chrome.sh` exposed a usable adapter and completed the
  batch-64 gradient update. The earlier `requestAdapter() → null` result was a
  launch-flag problem, but WebGPU was slower than WebGL in this workload.
- **Caveat:** both projections model only 118k steps because the untrained
  policy averaged 59 steps/episode. A learned policy's longer episodes make
  these lower bounds, not expected completion times.
- **Verdict:** ❌ inference, not environment or replay, dominates the complete
  loop. Do not run the 2k gate; consequently 10k, 50k, and five-seed
  confirmation remain gated. Decide on a native/external training runtime
  before further CNN policy experiments.

#### 2026-07-30 — warmed strided-CNN WebGL benchmark — ✅ cold result superseded

- **Goal:** correct the one-cold-update WebGL measurement, reduce the
  flatten-to-dense bottleneck, and profile the real selected-action Double-DQN
  update before deciding on a native runtime.
- **Config:** fresh Chrome page; NVIDIA RTX 4080 Laptop GPU through ANGLE;
  two stride-2 convolutions; one first update, two warm-ups, one profiled
  update, then 30 timed updates per batch.

| Batch | First update | Updates/sec | Samples/sec | Kernel ms | Scalar readback ms |
|---:|---:|---:|---:|---:|---:|
| 1 | 6,263.3 | 8.32 | 8.3 | 10.5 | 119.6 |
| 16 | 3,116.6 | 8.34 | 133.4 | 22.9 | 108.2 |
| 64 | 4,270.2 | 8.31 | 531.9 | 11.9 | 106.6 |

- **WebGPU:** backend initialization failed because the current Electron Chrome
  returned no GPU adapter, so the complete gradient update remains unmeasured.
- **Verdict:** ✅ 0.15 updates/sec was cold-start confounding, not sustained
  WebGL throughput. WebGL now warrants an end-to-end batch-64 trainer smoke,
  but no policy curve or production promotion has occurred. The linear
  37.17%/32.5% quality gates remain authoritative.

#### 2026-07-30 — `cnn-wasm` / browser WebGL throughput — ❌ initial portable T6 gate (WebGL superseded)

- **Goal:** find a portable accelerator for the T6 CNN runner after the Node
  CPU update smoke measured only 1.1 environment steps/sec.
- **WASM result:** the runner failed on the first gradient update because
  TensorFlow.js has no registered `Conv2DBackpropFilter` kernel for WASM.
- **WebGL result:** the query-gated interactive benchmark selected `webgl` and
  completed one finite-loss update, but measured only **0.15 updates/sec**
  (loss 0.1250; 34 tensors).
- **Verdict:** ❌ neither portable backend can support the 2k/10k/50k T6
  curves. Do not claim CNN policy quality or alter the linear production
  baseline; native/external acceleration needs an explicit separate decision.

#### 2026-07-30 — `cnn-runner-update-smoke` — ⚠️ CPU throughput gate failed

- **Goal:** verify the isolated T6 CNN runner can execute a real replay update
  and report its runtime metrics before any learning-curve claim.
- **Config:** one episode, one max step, random action (`eps=1`), one batch-1
  update, no evaluation; pure-JS TensorFlow.js CPU backend.
- **Result:** the runner emitted `summary.json` with one finite Huber loss and
  one update, but achieved only **1.1 environment steps/sec**. The no-update
  runner smoke reached 1,169.7 steps/sec, isolating gradient computation as the
  blocker.
- **Verdict:** ⚠️ runner correct; CPU backend is not viable for the T6 curves.
  Do not compare policy quality yet. Artifacts: `bench-out/cnn-runner-smoke/`
  and `bench-out/cnn-runner-update-smoke/`.

#### 2026-07-29 — `t5-pac-region-screen` — ❌ no region-key promotion

- **Goal:** T5: test whether a 3×3 Pac-Man region resolves enough tabular
  observation aliasing to improve from-scratch greedy evaluation.
- **Config:** tabular two-ghost runs, seed 7, 20,000 episodes, four 50-game
  panels, with identical endgame curriculum and `pacRegionGrid={1,3}`.
- **Result:** grid 1: 32,008 Q states, 0 training/greedy wins, mean
  `pl_p5=128.375`; grid 3: 54,981 states (+72%), one training win, 0 greedy
  wins, mean `pl_p5=88.825`.
- **Verdict:** ❌ despite a better pellet-tail diagnostic, no greedy-win or
  eval-score gain justifies an incompatible larger key. Retain grid 1. Artifact:
  `bench-out/20260729-225926-t5-pac-region-screen/`.

#### 2026-07-29 — `t3-potential-shaping-screen` — ❌ no shaping promotion

- **Goal:** T3: test policy-invariant pellet-progress shaping without changing
  observations or base rewards.
- **Config:** seed 7, 2,000 episodes, four 50-game panels, promoted linear/T2
  settings, and `Φ(s)=-scale·pelletsLeft/totalPellets` with
  `shapingGamma=0.997`; varied `scale={0,25,100,250}` only.
- **Result:** scale 0: **36.0%** mean / 20.0% worst panel / 27.0% training
  wins; scale 25: 36.0% / 20.0% / 27.3%; scale 100: 33.0% / **30.0%** /
  28.05%; scale 250: 32.5% / 20.0% / 28.45%.
- **Verdict:** ❌ no scale improved mean greedy wins; keep shaping disabled and
  skip five-seed confirmation. Artifact:
  `bench-out/20260729-202137-t3-potential-shaping-screen/`.

#### 2026-07-29 — `t1-nstep-screen` — ❌ no n-step promotion

- **Goal:** T1: test whether multi-step returns improve terminal reward credit
  assignment at the promoted linear/T2 baseline.
- **Config:** seed 7, 2,000 episodes, four 50-game panels, with only
  `nStep={1,3,5,10}` varied. All cells used linear `gamma=0.997`,
  `deathPenalty=-50`, `pelletEscalationMax=10`, `alpha=0.02`, target sync
  2,000, and endgame curriculum 0.90.
- **Result:** n=1: **36.0%** mean / 20.0% worst panel / 27.0% training wins;
  n=3: 31.5% / **22.0%** / 20.7%; n=10: 29.5% / 20.0% / 6.7%; n=5: 0.0% /
  0.0% / 14.4%, with mean `pl_p5=223.3`.
- **Verdict:** ❌ no candidate improved mean greedy wins or the pellet tail;
  retain `nStep=1` and skip five-seed confirmation. Artifact:
  `bench-out/20260729-201510-t1-nstep-screen/`.

#### 2026-07-29 — `t2-reward-screen` + five-seed confirmation — ✅ defaults promoted

- **Goal:** T2: test whether a longer discount horizon, stronger terminal
  rewards, lower death cost, or steeper late-pellet reward makes endgame clears
  more valuable to the promoted linear/T7 agent.
- **Screen:** 36 cells at seed 7, 2,000 episodes, four 50-game panels:
  `gamma={0.99,0.997,0.999}`, `winBonus={1000,2500,5000}`,
  `deathPenalty={-100,-50}`, `pelletEscalationMax={6,10}`. The best cell was
  `0.997/1000/-50/10`: **36.0%** mean versus **33.5%** baseline.
- **Confirmation:** the baseline and candidate each ran seeds
  `{7,1007,2007,3007,4007}`, 2,000 episodes, four 200-game panels. Baseline
  mean was **33.25%** (seed range 30.75–37.0%; minimum worst panel 29.5%);
  candidate mean was **37.17%** (37.0–37.87%; minimum worst panel 32.5%). All
  five candidates beat their paired baseline seed.
- **Verdict:** ✅ Promote linear `gamma=0.997`, shared `deathPenalty=-50`, and
  `pelletEscalationMax=10`; retain `winBonus=1000`. Artifacts:
  `bench-out/20260729-193350-t2-reward-screen-final/`,
  `bench-out/20260729-193450-t2-baseline-confirm/`, and
  `bench-out/20260729-193501-t2-candidate-confirm/`.

#### 2026-07-29 — `i1-learning-smoke` (2 × 2,000 episodes, seed 7) — ✅ reproducible CI gate

- **Goal:** Lock the promoted T7 linear baseline into a fast deterministic
  regression check before the next tuning item.
- **Config:** two identical single-worker runs: `algorithm=linear ghosts=2
  seed=7 episodes=2000 endgameCurriculum=0.90 stepPenalty=-0.02 alpha=0.02
  targetSyncSteps=2000`, with four disjoint 50-game evaluation panels.
- **Result:** both `evals.csv` files and summaries (excluding elapsed wall
  time) were byte-identical. The final evaluation recorded **67/200 wins**,
  **33.5%** mean win rate, **20.0%** worst-panel win rate, and `pl_p5=0` on all
  four panels.
- **Verdict:** ✅ `npm run test:learning-smoke` now enforces conservative floors
  of 60 wins, 30.0% mean, 18.0% worst panel, and `pl_p5=0`; CI runs it on every
  change. It guards baseline integrity, not future measured improvements.

#### 2026-07-29 — `t7-{bounded,fallback}-confirm` (2 × 5 seeds × 20k episodes) — ✅ fallback promoted

- **Goal:** Matched confirmation of the passing far-pellet-direction screen.
- **Config:** seeds `{7,1007,2007,3007,4007}`, `algorithm=linear`, two ghosts,
  `episodes=20000`, `endgameCurriculum=0.90`, `stepPenalty=-0.02`,
  `evalEvery=2000`, four panels × 200 games. The only variable was whether the
  radius-12 BFS stopped or continued to the nearest reachable pellet.
- **Result:**

  | metric | bounded | fallback |
  |---|---:|---:|
  | pooled mean eval WR | 25.54% | **35.17%** |
  | seed mean range | 24.22–27.99% | **33.72–36.79%** |
  | minimum worst-panel mean | 22.61% | **32.06%** |
  | mean checkpoint p5 | 17.95% | **30.75%** |
  | training WR | 9.65% | **68.69%** |
  | overall / bucket-0 sentinel | 15.30% / 57.12% | **0% / 0%** |

- **Verdict:** ✅ Promote. `OBSERVATION_KEY_VERSION` 10→11 and
  `FEATURE_SCHEMA_VERSION` 5→6.
- **Artifacts:** `bench-out/20260729-011217-t7-bounded-confirm/` and
  `bench-out/20260729-010944-t7-fallback-confirm/`.

#### 2026-07-29 — `t7-ab` (4 cells × 60k episodes, seed 7) — ✅ v4 / ❌ D11 rescue

- **Goal:** Screen v4 and test whether the far-direction fallback rescues the
  D11 `0 wins, p5=2` attractor.
- **Config:** one historical panel × 200 games, `evalEvery=500`; cells were v4
  bounded/fallback and reconstructed-D11 bounded/fallback. The D11 source was
  never committed or staged, so the rescue uses the recorded effective
  12-feature superset, not a byte-identical recovery.
- **Result:** v4 mean eval WR **27.75% → 39.46%** and median pellets left
  43.4 → 34.2. D11 bounded/fallback mean WR was 1.02%/2.16%; post-26k it was
  0.015%/0%, with the `p5=2` attractor in both cells. Fallback sentinel rate was
  zero.
- **Verdict:** v4 screen passed. D11 rescue failed, falsifying the horizon as
  the sole cause of that feature set's collapse.
- **Artifacts:** `bench-out/20260729-t7-ab/`.

#### 2026-07-28 — `d11-features` (7 runs × 8 min) — ❌ both variants regressed, reverted

- **Goal:** Cut the 1.7% exact-tie rate (Finding #13) by giving the linear agent action-conditioned features: per-action pellet distance, pellet on the destination tile, dead-end and escape-breadth indicators.
- **Config:** seed 7 (plus 5 seeds for attempt 1), `algorithm=linear ghosts=2 durationMin=8 endgameCurriculum=0.90 stepPenalty=-0.02 evalEpisodes=200 evalEvery=500`, random tie-break throughout.
- **Result:**

  | features | α | mean eval WR | max | <5% | train WR |
  |---|---|---:|---:|---:|---:|
  | v4 baseline | 0.02 | **27.39%** | 37.0% | 1 | 10.27% |
  | v5 attempt 1 (replaced f1/f3) | 0.02 | 22.63% | 45.0% | 18 | 11.07% |
  | v5 attempt 1 | 0.01 | 23.59% | 36.0% | 5 | 10.90% |
  | v5 attempt 2 (superset, 12 feat) | 0.02 | **0.99%** | 32.0% | 163 | **12.06%** |
  | v5 attempt 2 | 0.01 | 0.60% | 27.0% | 162 | 11.66% |

  Attempt 1 across five seeds: 22.63/21.88/22.51/22.69/21.60% (mean 22.2%) — reproducible, not seed noise.
- **Verdict:** ❌ Reverted to v4 features. Attempt 2 converges to a stable **0-win, `p5=2` attractor** — it clears the maze except the last two pellets and never finishes. Cause: `PELLET_SEARCH_RADIUS=12` means the final pellets sit beyond the horizon, so pellet-distance features saturate at their 1.0 sentinel and carry no gradient in exactly the states that decide the win. Two saturating features instead of one made "wander safely" outrank "find the last pellet". See Finding #14.
- **Kept from this work:** the tunnel-aware `wallMask` fix (a real bug — the mask probed raw `pac.x + dx` while `canMove()` wraps first, so a legal tunnel move was encoded as a wall), `OBSERVATION_KEY_VERSION` 9→10, `FEATURE_SCHEMA_VERSION` 4→5, plus the `evalTieBreak` CLI knob and per-eval `tie%` reporting.
- **Post-revert verification:** v4 features + tunnel fix, seed 7 → **27.79%** mean eval wins (263 checkpoints), back at baseline.

#### 2026-07-28 — `linear-soak` (5 seeds × 6h50m, stopped at 85% of 8h)

- **Goal:** Roadmap "long-soak D9 linear" — test whether longer training raises the mean and removes the low checkpoints. Targets: ≥32% mean, ≥25% worst held-out panel, ≥15% checkpoint p5.
- **Config:** `./scripts/run-soak.sh durationMin=480`; seeds `{7,1007,2007,3007,4007}` as independent processes, `algorithm=linear`, two ghosts, `endgameCurriculum=0.90`, `stepPenalty=-0.02`, `alpha=0.02`, target sync 2000, `evalPanels=1000000,2000000,3000000,4000000`, 200 games per panel every 2,000 episodes.
- **Result:** ~6.5M episodes and ~3,200 checkpoints per seed.

  | seed | episodes | train WR | mean eval WR | worst panel | ckpt p5 |
  |---:|---:|---:|---:|---:|---:|
  | 7 | 6,487,296 | 10.54% | 21.02% | 19.35% | 16.0% |
  | 1007 | 6,556,964 | 10.53% | 20.98% | 19.38% | 16.0% |
  | 2007 | 6,548,512 | 10.54% | 21.11% | 19.46% | 16.0% |
  | 3007 | 6,570,467 | 10.51% | 21.09% | 19.48% | 16.0% |
  | 4007 | 6,552,860 | 10.54% | 21.06% | 19.41% | 16.0% |

- **Verdict:** ❌ on mean and worst-panel, ✅ on p5 only. **Learning is flat** — see Finding #13. The run's real yield was diagnostic: matched against the 2026-07-26 baseline on the same seeds, panel, and episode range (<160k), it scored 6.4 points lower on *every* seed with training unchanged, which isolated the 9b0a880 evaluation-tie-break regression.
- **Note:** the processes were SIGKILLed, so no `summary.json` was written; all numbers are recomputed from `evals.csv`/`episodes.csv`. `run-soak.sh` now recovers from this case.
- **Artifacts:** `bench-out/20260727-235405-linear-soak/`.

#### 2026-07-28 — `ab-tiebreak` (2 × 8 min, seed 7)

- **Goal:** Isolate whether 9b0a880's evaluation tie-break explains the soak's 6.4-point shortfall against the baseline.
- **Config:** `algorithm=linear ghosts=2 seed=7 durationMin=8 endgameCurriculum=0.90 stepPenalty=-0.02 evalEpisodes=200 evalEvery=500`, varying only the new `evalTieBreak` knob.
- **Result:**

  | tie-break | ckpts | mean eval WR | min | max | avgLen | train WR |
  |---|---:|---:|---:|---:|---:|---:|
  | `pellet` | 195 | 21.33% | 1.5% | 27.0% | 396.0 | 10.28% |
  | **`random`** | 205 | **27.39%** | 3.5% | **37.0%** | 362.4 | 10.27% |

- **Verdict:** ✅ Confirmed. `random` reproduces the baseline (27.39 vs 27.50), `pellet` reproduces the soak (21.33 vs 21.31), and training win rates match to four decimals — the effect is entirely in evaluation. Linear default reverted to `random`.
- **Artifacts:** scratch run; numbers recorded here and in the journal.

#### 2026-07-26 — `linear-multiseed` (5 seeds × 8 min)

- **Goal:** Determine whether the D8/D9 linear gain repeats beyond seed 7.
- **Config:** Seeds `{7,1007,2007,3007,4007}`, two ghosts,
  `algorithm=linear`, `endgameCurriculum=0.90`, `stepPenalty=-0.02`,
  production hyperparameters (`alpha=0.02`, target sync 2000), 200 greedy
  evaluation games every 500 episodes.
- **Result:**

  | seed | episodes | train win rate | mean eval wins | last-30 | final |
  |---:|---:|---:|---:|---:|---:|
  | 7 | 158,222 | 10.31% | 27.50% | 26.40% | 27.50% |
  | 1007 | 158,886 | 10.39% | 27.84% | 28.02% | 37.00% |
  | 2007 | 148,042 | 10.32% | 27.48% | 27.48% | 30.00% |
  | 3007 | 148,869 | 10.49% | 27.53% | 28.48% | 30.00% |
  | 4007 | 149,905 | 10.41% | 27.42% | 26.98% | 22.00% |

  Aggregate mean eval win rate was **27.55%**; seed-to-seed standard deviation
  was **0.16 percentage points** and the five-seed 95% t-interval was
  **27.35–27.76%**. Pooled training win rate was **10.38%**.
- **Verdict:** ✅ The gain is repeatable across training seeds and is not a
  seed-7 artifact. Checkpoint-level instability remains (minimum individual
  checkpoint 1.5%), but it barely changes the per-seed run means.
- **Artifacts:** `bench-out/20260726-044028-linear-multiseed/`.

#### 2026-07-26 — `linear-vs-tabular` (8 min each, corrected environment)

- **Goal:** Re-run the D8/D9 comparison after the 2026-07-21 correctness fixes
  and determine whether learning performance improved.
- **Config:** `algorithm-compare.sh durationMin=8`, seed 7, two ghosts,
  `endgameCurriculum=0.90`, `stepPenalty=-0.02`, production algorithm defaults;
  200 greedy evaluation games every 500 training episodes.
- **Result:**

  | algorithm | episodes | train wins | mean eval wins | final eval | mean eval score |
  |---|---:|---:|---:|---:|---:|
  | Tabular | 309,916 | 1,023 (0.33%) | 0.0% | 0/200 | 773.24 |
  | **Linear** | 174,614 | **18,048 (10.34%)** | **27.7%** | **61/200 (30.5%)** | **3899.51** |

  Linear checkpoint win-rate std/min/max was 5.7% / 3.5% / 37.0%; its
  last-30 mean was 29.9% and every checkpoint had `p5=0`.
- **Verdict:** ✅ Strong improvement over both the pre-D8 linear agent and D9's
  reported 23.0% checkpoint mean (27.7%, +4.7 percentage points). The last-30
  mean improved from 25.4% to 29.9% (+4.5 points). Because this is one
  deterministic seed, confirm with multiple seeds before changing the shipped
  algorithm default.
- **Artifacts:** `bench-out/20260726-031523-linear-vs-tabular/`.

#### 2026-07-25 — `t4-pellet-default-v9` (3 workers × 5 min, from scratch)

- **Goal:** finish Roadmap T4(b): make `pellet` the shared greedy-evaluation
  default, verify exploratory training still uses random ties, and exercise the
  default through a fresh federated v9 train/merge/eval cycle.
- **Config:** `./scripts/run-parallel.sh -j 3 desc=t4-pellet-default-v9
  durationMin=5 ghosts=2 evalEpisodes=200`; default tabular hyperparameters
  (`alpha=0.1`, `gamma=0.99`, `endgameCurriculum=0.90`, `endgameEps=0.25`),
  seeds 7/1007/2007. The container exposed only 3 CPUs, so this is a
  **15-worker-minute smoke**, not a full 32-worker baseline replacement.
- **Training result:** 193,776 aggregate episodes, **3 wins** (2/0/1 by
  worker), and 121,121 states in the merged policy.
- **Merged-policy greedy eval:** 200 deterministic full-maze games with the
  `pellet` default: **0 wins**, **`pl_p5=113.65`**, **avgScore=884.26**
  (min pellets left 16).
- **Verdict:** ✅ the v9 federated pipeline trains, merges, and evaluates with
  the new default. The result does **not** prove better learning: the tie-break
  changes evaluation action selection, not training, and this from-scratch run
  used far less compute than the historical baseline. No training/reward
  defaults were changed. A full-duration v9 federated run remains necessary.

#### 2026-06-27 — `t4-eval-tiebreak` (eval-only A/B, no retrain)

- **Goal:** Roadmap T4 — does a deterministic greedy tie-break recover policy
  quality that `random` ties were discarding at eval time?
- **Config:** One fresh **v9** single-worker policy (3 min, seed 7, default preset,
  α=0.1, `endgameCurriculum=0.90`, `endgameEps=0.25`, ghosts=2 → 158k episodes,
  95k states, 39 train wins). Same policy + same eval seeds (`0xE0A1`, 200 games),
  only the `evaluate(..., tieBreak)` mode varies.
- **Result:**

  | tie-break | avgScore | avgLength | wins/200 |
  |---|---|---|---|
  | `random` (baseline) | 799.7 | 137.2 | 0 |
  | `visits` | 773.9 | 136.6 | 0 |
  | **`pellet`** | **1152.1** | 157.7 | 0 |

- **Verdict:** ✅ `pellet` tie-break = **+44% greedy avgScore** for free (no
  retrain). Confirms the eval-degradation diagnosis (Root cause B). 0 wins across
  all modes is expected — a 3-min policy is far too weak for a full clear; the
  score/length lift is the signal. See [Findings #11](#findings).
- **Next:** flip the eval default to `pellet`, then re-measure once a real
  federated policy is retrained to v9 (the old best-on-disk policies are v7/v8 and
  no longer load). Pair with T4(a) and T1.

#### 2026-06-17 22:10 — `linear-alpha-sweep` (6 × 5 min, seed 7)

- **Goal:** Finding #10 follow-up — does any learning rate make the linear agent (post-D5.9 continuous features) competitive?
- **Config:** 6 linear workers, `alpha ∈ {0.001, 0.003, 0.01, 0.03, 0.1, 0.3}`, seed 7, `stepPenalty=-0.02`, `endgameCurriculum=0.90`, `endgameEps=0.25`, `evalEpisodes=100`. (λ not swept — hard-coded 0 in the bench.)
- **Result (best eval row per worker):**

  | α | peak eval avgScore | fewest pelletsLeft | note |
  |---|---|---|---|
  | 0.001 | 153 | 246 | too slow |
  | 0.003 | 312 | 225 | viable |
  | 0.01 | 277 | **202** | viable (current default) |
  | 0.03 | **324** | 221 | viable |
  | 0.1 | 293 | 223 | viable |
  | 0.3 | 20 | 286 | **diverged** |
  | *tabular ref* | *961* | *94* | *(5-min compare run)* |

  All training-win counts were **0**.
- **Verdict:** ❌ α is not the lever. Viable band α∈[0.003,0.1] all cluster ~300 peak eval (single-seed noise); 0.001 too slow, 0.3 diverges. Best linear (~324) is still ~3× below tabular (~961) and never wins. Default α=0.01 left unchanged (in-band). See [Findings #10](#findings).
- **Next (deferred):** the linear ceiling is model-bound — richer features (raw distance maps, ghost edibility/heading) and/or L2 (needs a `lambda` CLI knob added to the bench) before the linear path is worth more time.

#### 2026-06-17 17:27 — `linear-vs-tabular` (5 min each, post-D5.9)

- **Goal:** Validate D5.9 (#19) — does giving the linear agent *continuous* pellet/ghost distances make it competitive with tabular?
- **Config:** `algorithm-compare.sh durationMin=5` (seed 7, `stepPenalty=-0.02`, `endgameCurriculum=0.90`, `endgameEps=0.25`; tabular α=0.1, linear α=0.01).
- **Result:** ❌ Linear still far behind.
  - Tabular: 178k episodes, 84 train wins, mean score (last 1k) **215**; greedy eval **avgScore 958**, avgLength 152, minPelletsLeft 133.
  - Linear: 243k episodes, **0** train wins, mean score **34**; greedy eval **avgScore 107**, avgLength **36**, minPelletsLeft 271, stdScore 3.3 (degenerate — barely moves).
- **Verdict:** Continuous features are a correct representation fix but not sufficient. See [Findings #10](#findings). Defaults unchanged — tabular stays the baseline.
- **Next (deferred):** a dedicated linear-tuning sweep (α, feature richness) before reconsidering the linear path.

#### 2026-05-16 22:43 — `2g-curric07` (45 min)

- **Goal:** Test if curriculum knob still has headroom past 0.5.
- **Config:** `-j 32 durationMin=45 ghosts=2 endgameCurriculum=0.7` loaded from `20260516-193418-2g-aggressive/policy-merged.json`
- **Result:** ✅ p5 dropped to **54.37** (chunk 10), meeting ≤55 threshold.
  - 1,225 greedy eval wins (**1,633/hr** — new high)
  - Best single eval: 5/200 wins, p5=12.8 (worker-01)
  - Q-states merged: 217,881
  - Wins/chunk declining 210 → 89 (interpretation: harder eval distribution under new training, not policy degradation)
- **Verdict:** Green on p5. Diminishing-but-real returns from curriculum (0.2→0.5→0.7 yielded −9, −4 pts each step).
- **Next:** 4-hour soak at curriculum=0.7 before pivoting to reward shaping.

#### 2026-05-16 19:34 — `2g-aggressive` (2 hr)

- **Goal:** Test if aggressive curriculum (0.5) breaks the 4h-baseline plateau at p5≈66.
- **Config:** `-j 32 durationMin=120 ghosts=2 endgameCurriculum=0.5` loaded from overnight-2g
- **Result:** 🟡 Yellow.
  - p5: 68 → 58 by chunk 2, plateau at 58-60 (improvement vs baseline ~66)
  - **2,434 greedy eval wins** (1,217/hr — 2.4× baseline rate)
  - Best single eval p5: **16.9** (huge improvement from baseline's 49)
  - Q-states: 216,239
- **Verdict:** Real progress (2.4× wins/hr, −7 pt p5) but plateaued mid-run.
- **Next:** Try curriculum=0.7 for 45 min to test if knob still has headroom.

#### 2026-05-16 13:13 — `overnight-2g` (4 hr)

- **Goal:** Long-soak from smoke-1h merged policy. The "let-it-cook" run.
- **Config:** `-j 32 durationMin=240 ghosts=2 endgameCurriculum=0.2` loaded from smoke-1h
- **Result:** 🟡 Solid baseline, plateaued.
  - 1,995 greedy eval wins across 4 hours (~500/hr)
  - p5 plateaued at ~66 (not actively decreasing)
- **Verdict:** Curriculum=0.2 is fully saturated. Try aggressive curriculum.

#### 2026-05-16 10:56 — `smoke-1h` (1 hr) — 🎯 **First greedy wins ever**

- **Goal:** 1-hour smoke test before overnight. Checking the new folder structure + script fixes.
- **Config:** `-j 32 durationMin=60 ghosts=2 endgameCurriculum=0.2` loaded from `20260516-101633-parallel`
- **Result:** 🟢 **Breakthrough run.** First time ever achieving non-zero greedy eval wins.
  - **40,247 training wins** (vs 1,896 prior)
  - **69 greedy eval wins** across 26 of 32 workers
  - 31 of 32 workers reached `minPelletsLeft ≤ 1`
  - p5: 91.6 → 75.3
  - Q-states merged: 175,611
- **Verdict:** Crossed the threshold. Greedy wins by chunk *accelerating* through the hour.
- **Next:** Overnight 8h.

#### 2026-05-16 10:16 — `parallel` (20 min) — first parallel test

- **Goal:** Smoke-test the new run-parallel.sh with 32 workers.
- **Config:** `-j 32 durationMin=20 endgameCurriculum=0.2` (note: `ghosts=2` by default — NOT directly comparable to the earlier 3-ghost ab tests)
- **Result:**
  - 4.55M episodes, **1,896 training wins**, 0 greedy wins
  - Best minPellets in an eval: 31
  - p5: 210 → 124 (40% reduction, monotonic descent across all 10 chunks)
  - Q-states merged: 116,805
- **Verdict:** Federated parallel training works. Curve still descending at the end of 20 min.
- **Next:** Continue to 1-hour smoke.

---

### 3-Ghost runs

#### 2026-05-16 ~09:51 — `ab-3ab` (60 min) — ⚠️ Combination *hurt*

- **Goal:** Test combining 3a + 3b.
- **Config:** Single-worker, `endgameCurriculum=0.2 endgameEps=0.4 endgameBucket=1` + ghosts=3
- **Result:** **Only 6 training wins** (vs 4,019 for 3a alone) — combining made things drastically worse.
- **Lesson:** `endgameEpsilon` forces 40% random actions in late-game, which destroys the policy the curriculum is teaching.
- **Action:** Do NOT enable both flags together. (Generalized into Findings #6.)

#### 2026-05-16 ~08:51 — `ab-3b` (60 min)

- **Goal:** Isolate Priority 3b (state-conditional ε floor).
- **Config:** Single-worker, `endgameEps=0.4 endgameBucket=1` + ghosts=3
- **Result:** **0 training wins**, p5=60.
- **Verdict:** 3b alone doesn't drive learning. Random thrashing in endgame ≠ learning.

#### 2026-05-16 ~07:51 — `ab-3a` (60 min) — 🎯 First training wins (single-worker)

- **Goal:** Isolate Priority 3a (endgame curriculum).
- **Config:** Single-worker, `endgameCurriculum=0.2` + ghosts=3
- **Result:** **4,019 training wins** (0.21% rate). Best eval p5: 35.
- **Verdict:** 3a is the real exploration knob. 3b is a distraction.
- **Note:** Current best 3-ghost policy lives at `bench-out/ab-3a-20260516/policy-latest.json`.

#### 2026-05-15 evening — `run1`/`run2`/`run3`/`run6` (sub-runs of initial overnight)

- **Goal:** First test of the 5 fixes from the "implement fixes" commit batch (commits `7260980` through `ac7c178`).
- **Config:** Single-threaded `run-overnight.sh` sequential runs. `ghosts=3` for run1/run2/run3/run6.
- **Result:** **0 training wins, 0 greedy wins**. Best minPelletsLeft 44 (run1), 61 elsewhere.
- **Verdict:** Initial fix batch wasn't enough on its own. Needed `1b53afb` (curriculum), `212e472` (state-conditional ε), and `6fa8952` (powerPelletsLeftBucket).
- **Note:** Archived under `bench-out/_archive/pre-ab-tests/`. Pre-curriculum, pre-powerPelletBucket.

#### Pre-2026-05-15 — Original 75-min run (the audit baseline)

- **Goal:** Understand why score plateaus at ~441 and win rate stays at 0%.
- **Config:** Single thread, `ghosts=3 epsDecay=0.9995 epsMin=0.05 maxSteps=400 winBonus=200` (original defaults).
- **Result:** 2.07M episodes, **0 wins**, mean score 441 (plateaued after first ~10k episodes).
- **Verdict triggered:** The full set of fixes described in the [Code Change Log](#code-change-log) section.

---

### 4-Ghost runs

#### 2026-05-15 evening — `run5-4ghosts` (25 min)

- **Goal:** Cross-ghost-count generalization test (4 ghosts vs a 3-ghost-trained policy).
- **Config:** Single-threaded, `ghosts=4` loading a 3-ghost policy → `numGhosts mismatch` warning.
- **Result:** 828k episodes, **0 wins**. Best minPelletsLeft 70.
- **Verdict:** Confirmed `numGhostsEncoded` mismatch matters — most observations were Q-table misses.
- **Note:** Archived under `bench-out/_archive/pre-ab-tests/run5-4ghosts/`. Not in active development.

---

### Mixed / Pre-fix runs

#### 2026-05-15 evening — `run4-2ghosts` (25 min) — first 2-ghost data point

- **Goal:** Cross-ghost-count generalization test (2 ghosts vs a 3-ghost-trained policy).
- **Config:** Single-threaded, `ghosts=2` loading a 3-ghost policy.
- **Result:** 817k episodes, **0 wins**. Best minPelletsLeft 69.
- **Verdict:** Like run5-4ghosts, cross-count loading was a miss-fest.
- **Note:** Archived. Predates `endgameCurriculum`. Not the same lineage as the current 2-ghost track.

---

## Open Questions

Things worth investigating, but not yet pursued.

1. **Will reward shaping (`winBonus=2500-5000`, `deathPenalty=-50`) break the current p5≈55 plateau?** Highest-leverage untested knob.
2. **Does federated Q-table averaging help or hurt vs each worker training in isolation?** We've always merged; never compared to a single-worker baseline at equivalent compute.
3. **Is there a single-worker test that reproduces the 2.5% eval win rate?** The federated training might be doing more work than the resulting policy reflects.
4. **What's the win-rate ceiling for the 2-ghost case?** We haven't pushed any single policy past 2.5% in eval. May be a fundamental limit of the state representation.
5. **How does the current policy transfer to 3 ghosts?** Loading a `numGhostsEncoded=2` policy with `ghosts=3` triggers a console warning but does load. Unknown if useful.

---

## Folder Layout Reference

```
bench-out/
├── <YYYYMMDD-HHMMSS>-<desc>/         # one top-level per experiment
│   ├── run1-baseline/                # ← run-overnight.sh sub-runs
│   │   ├── policy-latest.json
│   │   ├── episodes.csv
│   │   ├── evals.csv
│   │   └── summary.json
│   ├── run2-resume/  …  run6-overnight/
│   ├── worker-00/                    # ← run-parallel.sh sub-runs
│   │   ├── bench.log
│   │   ├── episodes.csv
│   │   ├── evals.csv
│   │   ├── policy-latest.json
│   │   └── summary.json
│   ├── worker-01/  …  worker-31/
│   ├── policy-merged.json            # Q-table averaged across workers
│   └── summary.txt                   # per-worker stats table
└── _archive/                         # pre-2026-05-16 layout (flat run*/ folders)
```

**CSV schemas:**
- `episodes.csv`: `episode,score,length,epsilon,qTableSize,stepsPerSec,pelletsLeft,termReason`
- `evals.csv`: `episode,avgScore,stdScore,avgLength,winRate,wins,minPelletsLeft,pl_p5,pl_p25,pl_p50,pl_p75,pl_p95`
- `summary.json`: includes `config` block, `trainingWins`/`trainingWinRate`, `qTableSize`, score stats.

**Key fields for analysis:**
- `wins` (eval) — raw greedy-eval win count. Use this, not `winRate`.
- `pl_p5` — 5th-percentile pelletsLeft across the 200 eval games. Tighter signal than `minPelletsLeft`.
- `trainingWins` — total wins during ε-greedy training. Leading indicator before greedy wins appear.
- `termReason` — `won` / `died` / `timeout`. Almost always `died`.

---

## Updating This File

After each significant run:
1. Update the matching [Current State](#current-state) sub-section (2-Ghost / 3-Ghost / 4-Ghost) if best policy / best p5 changed.
2. Append a new dated entry to the matching ghost-count section under [Test Runs](#test-runs) (reverse-chronological within section).
   - If you start a new ghost-count track, add a new sub-section header.
3. If a finding generalizes across ghost counts or to future agents, add to [Findings](#findings).
4. If a code change happened, add to [Code Change Log](#code-change-log) with the commit hash.
5. Move resolved items out of [Open Questions](#open-questions).

The point of this file: when picking up after a break, the answer to "what have we tried for N ghosts?" should be one section read, not a re-derivation from `git log` + `bench-out/`.

#### 2026-12-05 — Action-centered capture predictor

At 102,958 policy-training steps, five trained policies were evaluated on the
same 200 unseen game seeds in four panels. Model training and validation used
separate games. The threshold was selected separately for each policy on 50
other development games. See the December 5 engineering journal entry for
configuration, simulator costs, failure notes and artifact locations.

| Policy seed | Baseline wins by panel | Predictor wins by panel | Random wins by panel | Baseline wins lost to predictor |
|---:|---|---|---|---:|
| 7 | 20 / 24 / 19 / 18 | 23 / 24 / 17 / 17 | 20 / 22 / 18 / 15 | 4 |
| 11 | 20 / 24 / 20 / 18 | 22 / 23 / 18 / 17 | 20 / 22 / 18 / 16 | 6 |
| 23 | 20 / 24 / 19 / 18 | 23 / 24 / 17 / 17 | 20 / 22 / 18 / 15 | 4 |
| 47 | 20 / 24 / 20 / 18 | 22 / 23 / 18 / 17 | 20 / 22 / 18 / 16 | 6 |
| 71 | 20 / 24 / 20 / 18 | 22 / 23 / 18 / 17 | 20 / 22 / 18 / 16 | 6 |

The paired games are shared and several policies behave identically. Baseline,
predictor and random won 408, 402 and 378 of the 1,000 paired outcomes. These
are not independent observations. The hypothesis of improved whole-game wins
was not supported. Keep the current defaults.

#### 2026-12-05 — Strict and immediate-capture intervention

Five policies were screened on fresh shared development games, then tested on
four fresh panels of 50 games each. Selected danger and alternative safety
thresholds were 0.5 and 0.1. The combined variant additionally required a
one-step capture prediction below 0.1. Random overrides used each policy's
development intervention rate in expectation.

| Policy seed | Baseline wins by panel | Strict and combined wins by panel | Random wins by panel |
|---:|---|---|---|
| 7 | 24 / 21 / 16 / 16 | 24 / 21 / 16 / 16 | 24 / 21 / 16 / 16 |
| 11 | 24 / 21 / 17 / 16 | 22 / 21 / 17 / 16 | 23 / 20 / 17 / 16 |
| 23 | 24 / 21 / 16 / 16 | 24 / 21 / 16 / 16 | 24 / 21 / 16 / 16 |
| 47 | 24 / 21 / 17 / 16 | 22 / 21 / 17 / 16 | 23 / 20 / 17 / 16 |
| 71 | 24 / 21 / 17 / 16 | 22 / 21 / 17 / 16 | 23 / 20 / 17 / 16 |

Baseline won 388/1,000 paired outcomes, and strict, combined and random each
won 382/1,000. These outcomes are correlated across policies and games. The
strict and combined variants each lost six baseline wins and intervened 38
times. The extra immediate filter had no measured effect. No gain was observed.
See the journal for training labels, validation, budgets, and limitations.

#### 2026-12-05 — Short lookahead and student

The sampled teacher branches over legal actions for eight moves at risky
states, using three altered environment RNG continuations. Five policy seeds
share each panel's 50 game seeds. The action scorer student was trained on
separate teacher games, then frozen before these fresh test panels.

| Policy seed | Baseline wins by panel | Lookahead wins by panel | Student wins by panel | Equal-step trained baseline |
|---:|---|---|---|---|
| 7 | 24 / 15 / 22 / 18 | 25 / 17 / 27 / 19 | 21 / 15 / 22 / 16 | 24 / 15 / 22 / 18 |
| 11 | 24 / 17 / 21 / 16 | 25 / 20 / 26 / 17 | 22 / 17 / 23 / 16 | 24 / 15 / 22 / 18 |
| 23 | 24 / 15 / 22 / 18 | 25 / 17 / 27 / 19 | 21 / 15 / 22 / 16 | 18 / 16 / 18 / 13 |
| 47 | 24 / 17 / 21 / 16 | 25 / 20 / 26 / 17 | 22 / 17 / 23 / 16 | 17 / 19 / 20 / 15 |
| 71 | 24 / 17 / 21 / 16 | 25 / 20 / 26 / 17 | 22 / 17 / 23 / 16 | 24 / 15 / 22 / 18 |

Pooled wins were 392 baseline, 440 lookahead, 382 student and 373 for the
approximate equal-step trained baseline. Shared seeds and identical behavior
make outcomes dependent. Lookahead used roughly six to eight times as many
runtime simulator steps, including replay. The equal-step budget was calculated
from the preceding 200-game screen and omits risk-model training cost. Student
training required further teacher-generated data. See the journal for the
pilot, precise costs, replay checks and limitations.

### 2026-12-06 — Independent ghost futures, interactive distillation and direct Double-DQN

Five frozen linear parents share 200 game seeds within each split. Seeds
7/23 and 11/47/71 produced matching win patterns within their respective groups.
Gain/loss counts refer to paired policy-game outcomes. Intervals resample
the 200 seeds with all policies attached, conditional on the fits and planner
schedule. Each panel has 50 seeds. Times sum per-game elapsed time in concurrent
processes and exclude model loading. The four student rows ran zero search queries.
Linear-search and linear-student are linear policies trained from scratch to
the inclusive teacher and DAgger training-step totals. Inference calls are
charged separately. Each direct-control checkpoint used two training seeds.

**Screen on 200 shared games**

| Mode | Wins by policy 7/11/23/47/71 | Wins /1000 | Gain/loss | Paired Δ pp [95% CI] | Panel wins /250 | Live / branch / prefix steps | Summed game s |
|---|---|---|---|---|---|---|---|
| baseline | 74/76/74/76/76 | 376 | 0/0 | +0.0 [+0.0, +0.0] | 105/90/85/96 | 325706/0/0 | 15.27 |
| replay | 79/83/79/83/83 | 407 | 41/10 | +3.1 [+0.3, +6.1] | 121/93/88/105 | 332221/27569/1988061 | 56.09 |
| offset | 79/83/79/83/83 | 407 | 41/10 | +3.1 [+0.3, +6.1] | 121/93/88/105 | 332221/27569/0 | 15.80 |
| corrected | 81/85/81/85/85 | 417 | 41/0 | +4.1 [+1.8, +6.8] | 121/103/88/105 | 336264/29465/0 | 14.91 |
| teacher-local | 77/79/77/79/79 | 391 | 31/16 | +1.5 [-1.1, +4.2] | 115/87/88/101 | 333936/0/0 | 30.23 |
| teacher-board | 78/81/78/81/81 | 399 | 36/13 | +2.3 [-0.4, +5.1] | 123/87/88/101 | 337168/0/0 | 27.94 |
| dagger-local | 74/78/74/78/78 | 382 | 27/21 | +0.6 [-2.1, +3.3] | 115/80/88/99 | 333229/0/0 | 26.55 |
| dagger-board | 75/80/75/80/80 | 390 | 32/18 | +1.4 [-1.3, +4.3] | 123/80/88/99 | 336461/0/0 | 28.04 |
| linear-search | 74/66/66/74/74 | 354 | 41/63 | -2.2 [-5.1, +0.8] | 97/90/85/82 | 321903/0/0 | 14.41 |
| linear-student | 74/73/66/74/74 | 361 | 22/37 | -1.5 [-3.3, +0.3] | 101/90/85/85 | 322927/0/0 | 13.55 |

Direct paired comparisons across game seeds.

| Treatment minus control | Δ pp [95% CI] |
|---|---|
| corrected − offset | +1.0 [+0.0, +2.5] |
| dagger-local − teacher-local | -0.9 [-1.9, -0.2] |
| dagger-board − teacher-board | -0.9 [-1.9, -0.2] |
| dagger-board − dagger-local | +0.8 [+0.0, +2.1] |
| teacher-board − teacher-local | +0.8 [+0.0, +2.1] |
| corrected − linear-search | +6.3 [+2.8, +9.9] |
| dagger-board − linear-student | +2.9 [-0.2, +6.1] |

**From-scratch controls**

| Budget | Agent | Train steps 7/11 | Train seconds 7/11 | Updates 7/11 | Wins /200 by seed 7/11 | Worst pooled panel /100 | Δ pp vs matched linear [95% CI] | Eval live steps | Eval seconds |
|---|---|---|---|---|---|---|---|---|---|
| 512 | linear | 512/512 | 0.1/0.13 | 512/512 | 59/32 | 20 | +0.0 [+0.0, +0.0] | 105074 | 5.52 |
| 512 | cnn | 512/512 | 22.05/21.37 | 32/32 | 0/0 | 0 | -22.8 [-27.3, -18.5] | 24977 | 12.13 |
| 2048 | linear | 2048/2048 | 0.3/0.32 | 2048/2048 | 65/67 | 25 | +0.0 [+0.0, +0.0] | 130592 | 6.97 |
| 2048 | cnn | 2048/2048 | 80.82/73.3 | 128/128 | 0/0 | 0 | -33.0 [-37.5, -28.5] | 12362 | 5.06 |
| clock | linear | 1485105/1477714 | 45.0/45.01 | 1485105/1477714 | 66/74 | 32 | +0.0 [+0.0, +0.0] | 128530 | 6.40 |
| clock | cnn | 912/944 | 45.31/45.76 | 57/59 | 0/0 | 0 | -35.0 [-40.8, -29.2] | 10052 | 5.86 |

**Confirm on 200 shared games**

| Mode | Wins by policy 7/11/23/47/71 | Wins /1000 | Gain/loss | Paired Δ pp [95% CI] | Panel wins /250 | Live / branch / prefix steps | Summed game s |
|---|---|---|---|---|---|---|---|
| baseline | 62/63/62/63/63 | 313 | 0/0 | +0.0 [+0.0, +0.0] | 75/40/78/120 | 308505/0/0 | 13.85 |
| replay | 70/72/70/72/72 | 356 | 46/3 | +4.3 [+1.7, +7.3] | 75/68/93/120 | 323651/25290/1771728 | 57.25 |
| offset | 70/72/70/72/72 | 356 | 46/3 | +4.3 [+1.7, +7.3] | 75/68/93/120 | 323651/25290/0 | 18.24 |
| corrected | 71/72/71/72/72 | 358 | 48/3 | +4.5 [+1.8, +7.6] | 75/70/93/120 | 325310/26178/0 | 17.94 |
| teacher-local | 65/68/65/68/68 | 334 | 34/13 | +2.1 [-0.6, +5.1] | 70/59/88/117 | 323926/0/0 | 18.48 |
| teacher-board | 65/68/65/68/68 | 334 | 34/13 | +2.1 [-0.6, +5.1] | 70/59/88/117 | 325406/0/0 | 17.79 |
| dagger-local | 65/69/65/69/69 | 337 | 34/10 | +2.4 [-0.2, +5.3] | 70/59/88/120 | 325167/0/0 | 18.45 |
| dagger-board | 65/69/65/69/69 | 337 | 34/10 | +2.4 [-0.2, +5.3] | 70/59/88/120 | 326647/0/0 | 20.43 |
| linear-search | 62/56/56/62/62 | 298 | 42/57 | -1.5 [-4.3, +1.2] | 69/42/87/100 | 304478/0/0 | 13.13 |
| linear-student | 62/62/56/62/62 | 304 | 21/30 | -0.9 [-2.4, +0.5] | 72/41/81/110 | 305994/0/0 | 11.79 |

Direct paired comparisons across game seeds.

| Treatment minus control | Δ pp [95% CI] |
|---|---|
| corrected − offset | +0.2 [-1.3, +1.7] |
| dagger-local − teacher-local | +0.3 [+0.0, +0.9] |
| dagger-board − teacher-board | +0.3 [+0.0, +0.9] |
| dagger-board − dagger-local | +0.0 [+0.0, +0.0] |
| teacher-board − teacher-local | +0.0 [+0.0, +0.0] |
| corrected − linear-search | +6.0 [+2.4, +9.8] |
| dagger-board − linear-student | +3.3 [+0.4, +6.4] |

**From-scratch controls**

| Budget | Agent | Train steps 7/11 | Train seconds 7/11 | Updates 7/11 | Wins /200 by seed 7/11 | Worst pooled panel /100 | Δ pp vs matched linear [95% CI] | Eval live steps | Eval seconds |
|---|---|---|---|---|---|---|---|---|---|
| 512 | linear | 512/512 | 0.1/0.13 | 512/512 | 63/36 | 21 | +0.0 [+0.0, +0.0] | 102861 | 4.90 |
| 512 | cnn | 512/512 | 22.05/21.37 | 32/32 | 0/0 | 0 | -24.8 [-29.5, -20.2] | 25040 | 12.68 |
| 2048 | linear | 2048/2048 | 0.3/0.32 | 2048/2048 | 50/71 | 26 | +0.0 [+0.0, +0.0] | 125486 | 5.78 |
| 2048 | cnn | 2048/2048 | 80.82/73.3 | 128/128 | 0/0 | 0 | -30.2 [-34.8, -25.8] | 12400 | 8.88 |
| clock | linear | 1485105/1477714 | 45.0/45.01 | 1485105/1477714 | 56/62 | 17 | +0.0 [+0.0, +0.0] | 121492 | 5.10 |
| clock | cnn | 912/944 | 45.31/45.76 | 57/59 | 0/0 | 0 | -29.5 [-35.0, -24.2] | 10068 | 3.80 |

**Distillation data and training cost per fitted policy**

| Seed | Occupancy | Distinct queries / action rows | Best ties / zero margins | Disagreements played rounds 2/3 | Collection live / branch steps | Collection s | Total train steps incl. parent and risk |
|---|---|---|---|---|---|---|---|
| 7 | teacher | 384/797 | 147/147 | 0/0 | 109109/7997 | 8.93 | 1457713 |
| 7 | dagger | 384/796 | 145/145 | 16/20 | 103773/8001 | 7.05 | 1452381 |
| 11 | teacher | 384/800 | 139/139 | 0/0 | 89853/8985 | 6.79 | 1420563 |
| 11 | dagger | 384/800 | 140/140 | 12/19 | 88422/8835 | 6.26 | 1418982 |
| 23 | teacher | 384/797 | 147/147 | 0/0 | 109109/7997 | 7.29 | 1457713 |
| 23 | dagger | 384/796 | 145/145 | 16/20 | 103773/8001 | 8.54 | 1452381 |
| 47 | teacher | 384/800 | 139/139 | 0/0 | 89853/8985 | 6.76 | 1420563 |
| 47 | dagger | 384/800 | 140/140 | 12/19 | 88422/8835 | 6.62 | 1418982 |
| 71 | teacher | 384/800 | 139/139 | 0/0 | 89853/8985 | 6.40 | 1420563 |
| 71 | dagger | 384/800 | 140/140 | 12/19 | 88422/8835 | 7.28 | 1418982 |

**Latency and upstream training charges**

| Mode | Node p95 all decisions, ms (seed 7 / 11) | Node p95 triggered, ms (7 / 11) | Timed triggers (7 / 11) |
|---|---|---|---|
| Linear | 0.049 / 0.039 | — | 0 / 0 |
| Legacy replay | 0.069 / 0.066 | 76.25 / 67.43 | 55 / 67 |
| Legacy fork | 0.076 / 0.054 | 5.65 / 3.15 | 55 / 67 |
| Corrected fork | 0.069 / 0.054 | 4.31 / 2.68 | 52 / 64 |
| Teacher-local student | 0.060 / 0.063 | 0.54 / 0.47 | 62 / 67 |
| Teacher-board student | 0.064 / 0.062 | 1.11 / 0.99 | 62 / 67 |
| DAgger-local student | 0.070 / 0.063 | 0.62 / 0.47 | 58 / 67 |
| DAgger-board student | 0.064 / 0.061 | 1.10 / 0.96 | 58 / 67 |

Timing includes observation, legal mask, gate and action selection. It excludes
the subsequent live step, rendering and data loading. Five warmup games, then
50 measured per parent/method. No verified browser p95. WASM CNN inference in
Node on confirmation had p95 0.57–1.33 ms across the six models.

| Parent group | Parent train steps | Danger train / validation steps | Teacher training total | Parent historical s | Recollected train / validation / fit s |
|---|---:|---:|---:|---:|---:|
| 7, 23 (timed representative 7) | 102958 | 978033 / 259616 | 1340607 | 3.46 | 36.35 / 7.31 / 3.92 |
| 11, 47, 71 (timed representative 11) | 102958 | 959151 / 259616 | 1321725 | 3.92 | 35.19 / 7.85 / 4.11 |

The historical recipe fit 10 networks (two inputs × five starts), charging
all ten. Recollection and optimization subprocess timings include startup.
The parent timing includes its historical eval. Recreated danger-head
parameters matched exactly. The measured combined recipe was about 51 s per
representative; adding DAgger collection raises this to about 57–58 s. This
is a sum of component measurements on a shared host. These pipelines exceeded
the 45 s training cap on those measurements. Each k-nearest-neighbor fit stores
the labeled memory without optimizer updates. Per-variant costs charge the
shared bootstrap once; actual experimental execution reused it between arms.
See ENGINEERING_JOURNAL.md for the frozen protocol, artifacts, and commands.

| Inclusive linear training control | Elapsed seconds by training seed 7/11/23/47/71 |
|---|---|
| search | 60.35 / 56.91 / 61.78 / 59.68 / 57.56 |
| student | 57.35 / 58.10 / 59.11 / 56.72 / 57.81 |

### 2026-12-06 — Chrome artifacts and terminal-win disagreement correction

Linux HeadlessChrome 158 reported triggered p95 in milliseconds for policies
7/11: replay 21.1/20.2, offset fork 1.1/1.3, corrected fork 1.1/1.2, full-board
DAgger 0.5/0.4. Corrected all-decision p95 was 0.1 ms for both. Source files:
bench-out/2026-12-06-policy/browser-{7,11}-*.json.

| Split | Linear wins 7/11 | Search wins 7/11 | Frozen student wins 7/11 | Updated student wins 7/11 | Updated vs frozen, paired pp [95% CI] |
|---|---|---|---|---|---|
| Screen | 63/64 | 70/73 | 67/69 | 55/53 | −7.00 [−11.00, −3.50] |
| Confirmation | 75/76 | 79/85 | 72/73 | 53/53 | −9.75 [−14.25, −5.25] |

Each split uses 200 shared games, two policy fits. Updated vs baseline was
−4.75 pp [−8.75, −1.00] on screen, −11.25 [−16.00, −6.75] on confirmation.
256 queries each found 28/36 disagreements. Teacher move had more/equal/fewer
terminal wins than student in 10/10/8 (seed 7), 17/10/9 (11), on eight paired
futures per state. Additional live/short/terminal steps: 73011/5014/23061
and 63020/5511/33029 respectively. Raw paired results and frozen models in
bench-out/2026-12-06-disagreements/.

### 2026-12-06 — Frozen lookahead watch integration

Seed 7 frozen artifact provenance verified against frozen.sha256.
Fixed confirmation prefix 61000000–61000011: 12/12 identical full action
sequences to headless reference, all 12 archived action hashes and game
outcomes match, 17 triggered decisions, one changed move, two wins.
Live transition and copied RNG parity checked at every move.

| Timing path | Runtime | Decisions | Triggered | Triggered p95 ms | Triggered max ms |
|---|---|---:|---:|---:|---:|
| Existing standalone seed 7 | Linux HeadlessChrome 158 | 15776 | 52 | 1.1 | 2.3 |
| Existing standalone seed 11 | Linux HeadlessChrome 158 | 16032 | 64 | 1.2 | 2.8 |
| New browser-facing seed 7 player | Node v24.16.0 | 15776 | 52 | 2.132 | 3.376 |
| New integrated normal app | Browser blocked | — | — | — | — |

Timing includes observation, legal mask, danger gate and action selection,
excludes live step and rendering. New Node run used five warmup and 50
measured games; four changed actions. Reproduce:
`node_modules/.bin/vite-node scripts/frozen-player-latency.ts`.
Raw result: bench-out/2026-12-06-policy/browser-player-node-integration.json.
308 tests/31 files, typecheck, lint, production and isolated no-bench-out
build passed. Chrome and preview socket restrictions detailed in journal.

### 2026-12-06 — Native backend integration smoke

| Runtime | Result |
|---|---|
| JS CPU, 32 steps, batch/warmup/update interval 16, no eval | 2 updates, 23.5 steps/sec; bench-out/native-adapter-cpu-smoke/summary.json |
| Native GPU, user terminal Node 22.23.5 | RTX 3090 recognized, 21799 MB available, matrix multiply succeeded; not CNN throughput |
| Native GPU, agent sandbox Node 22 | CUDA_ERROR_NO_DEVICE; explicit failure, no CPU fallback |
| Native GPU, Node 24 | Rejected before native initialization |

Full CNN GPU throughput and equal-budget learning are unmeasured.

### 2026-12-08 — User-host CUDA benchmark (unmatched settings)

| Backend | Seed | Seconds | Steps | Updates | Steps/s | Updates/s | Batch | Replay | Target sync | Curriculum |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| JS CPU | 7 | 45.055 | 2448 | 153 | 54.33 | 3.40 | 8 | 512 | 64 | 0 |
| Native GPU | 7 | 45.013 | 27344 | 1709 | 607.47 | 37.97 | 16 | 50000 | 2000 | 0.9 |

Both used update interval 16, warmup equal to batch, zero evaluation episodes,
and zero training wins. Artifacts: bench-out/dec06-reproduction/cnn-7-clock/
summary.json and bench-out/gpu-7-clock/summary.json. Observed ratio 11.18x;
not a matched hardware comparison.

### 2026-12-08 — Million-step native GPU CNN

Artifact: bench-out/gpu-7-1m/summary.json; saved online.f32 and evals.csv.
1M steps, 62500 updates, training 1847.279 s, total 1905.418 s,
541.34 training steps/s, 12728 completed episodes, zero training wins.
Seed 7, batch 16, warmup 16, update interval 16, replay 50000,
target sync 2000, curriculum .9.

| Eval seed panel | Games | Wins | Mean score | Mean length | Min pellets left | Pellets left p5 |
|---|---:|---:|---:|---:|---:|---:|
| 1000000 | 100 | 0 | 118.70 | 146.37 | 190 | 241 |
| 2000000 | 100 | 0 | 99.44 | 133.48 | 220 | 241 |
| 3000000 | 100 | 0 | 120.34 | 177.33 | 190 | 241 |
| 4000000 | 100 | 0 | 109.78 | 169.17 | 184 | 241 |

### 2026-12-08 — Saved CNN checkpoint diagnostic (CPU inference)

12 new games per cell, seed range 5000000..5000011. All zero wins.
| Policy | Board | Steps | Pellets/game | Reversals | Revisits | Aggregate visited tiles |
|---|---|---:|---:|---:|---:|---:|
| Initial | Full | 1792 | 8 | 94.64% | 94.64% | 8 |
| Trained | Full | 1432 | 5.5 | 95.39% | 95.39% | 11 |
| Random | Full | 714 | 16.67 | 41.18% | 70.45% | 91 |
| Initial | Depleted | 921 | 0 | 77.96% | 82.74% | 16 |
| Trained | Depleted | 1221 | 20.92 | 43.57% | 54.46% | 53 |
| Random | Depleted | 568 | 0 | 40.85% | 67.25% | 77 |

Artifact bench-out/gpu-7-1m/diagnostic-cpu.json. Actual update fixture
expected/observed Huber 5.5, target isolation and sync passed.

### 2026-12-08 — Native GPU diagnostic parity

Artifact bench-out/gpu-7-1m/diagnostic-native-gpu.json, compared against CPU
artifact above. All six groups (72 games/backend) matched every recorded
behavioral metric; tensor fixture outputs identical. Maximum absolute
aggregate Q-statistic difference 0.0000286102; gap-statistic difference
0.0001220703. Not full training-trajectory parity.

### 2026-12-08 — Native GPU CNN curriculum screen

Seed 7, 100000 steps, 6250 updates each; 50 games per evaluation panel.
| Curriculum | Panel | Mean score | Mean length | Wins | Min pellets left | Pellets left p5 |
|---|---:|---:|---:|---:|---:|---:|
| .9 | 1000000 | 233.49 | 42.06 | 0 | 255 | 256.35 |
| .9 | 2000000 | 233.29 | 43.06 | 0 | 255 | 256.35 |
| .9 | 3000000 | 233.69 | 46.54 | 0 | 255 | 256.35 |
| .9 | 4000000 | 235.52 | 48.86 | 0 | 254 | 255 |
| 0 | 1000000 | 659.63 | 64.94 | 0 | 170 | 224 |
| 0 | 2000000 | 662.08 | 65.48 | 0 | 165 | 224 |
| 0 | 3000000 | 676.72 | 66.10 | 0 | 170 | 225 |
| 0 | 4000000 | 699.99 | 67.44 | 0 | 170 | 194.75 |

Training time .9: 603.113s; 0: 188.958s. Total time 624.701s and
201.460s. Both zero training wins. Artifacts bench-out/cnn-curriculum-{0.9,0}.

### 2026-12-08 — Seed-11 curriculum replication and checkpoint diagnostics

| Curriculum | Panel | Mean score | Wins |
|---|---:|---:|---:|
| .9 | 1000000 | 252.18 | 0 |
| .9 | 2000000 | 235.64 | 0 |
| .9 | 3000000 | 224.57 | 0 |
| .9 | 4000000 | 235.95 | 0 |
| 0 | 1000000 | 1278.89 | 0 |
| 0 | 2000000 | 1385.21 | 0 |
| 0 | 3000000 | 1279.24 | 0 |
| 0 | 4000000 | 1345.33 | 0 |

100k steps, 6250 updates, 50 games/panel. Training seconds 310.646 / 166.818
(.9 / 0). CPU diagnostic 12 games/cell, all zero wins:
| Curriculum | Eval board | Pellets/game | Reversal % | Revisit % | Visited tiles |
|---|---|---:|---:|---:|---:|
| .9 | Full | 26 | 41.44 | 47.65 | 26 |
| 0 | Full | 89.42 | 13.15 | 19.39 | 113 |
| .9 | Depleted | 8.33 | 13.58 | 32.30 | 109 |
| 0 | Depleted | 0 | 0 | 0 | 14 |

Artifacts bench-out/cnn-curriculum-seed11-{0.9,0}/summary.json, evals.csv,
online.f32, diagnostic-cpu.json. Both update fixtures passed.

### 2026-12-08 — Seed-11 full-board training duration screen

| Steps | Panel | Mean score | Mean length | Wins | Min pellets left | P5 pellets left |
|---:|---:|---:|---:|---:|---:|---:|
| 250000 | 1000000 | 1063.10 | 92.02 | 0 | 190 | 190 |
| 250000 | 2000000 | 1016.62 | 88.66 | 0 | 190 | 190 |
| 250000 | 3000000 | 922.20 | 82.24 | 0 | 190 | 190 |
| 250000 | 4000000 | 1107.40 | 94.64 | 0 | 190 | 190 |
| 1000000 | 1000000 | 1837.61 | 123.60 | 0 | 146 | 146 |
| 1000000 | 2000000 | 2022.84 | 132.50 | 0 | 146 | 146 |
| 1000000 | 3000000 | 1817.29 | 123.68 | 0 | 146 | 146 |
| 1000000 | 4000000 | 1850.14 | 124.70 | 0 | 146 | 146 |

50 games/panel. Training seconds 438.617/1774.594; total seconds
455.234/1798.438. Updates 15625/62500, training wins both zero.
CPU checkpoint diagnostics (12 games/cell, zero wins):
| Steps | Board | Pellets/game | Reversal % | Revisit % | Visited tiles | Mean legal Q |
|---:|---|---:|---:|---:|---:|---:|
| 250000 | Full | 81.25 | 1.20 | 1.50 | 101 | 68.63 |
| 1000000 | Full | 132.67 | 5.28 | 5.87 | 145 | 408.20 |
| 250000 | Depleted | 1.92 | 50.92 | 50.92 | 64 | 45.07 |
| 1000000 | Depleted | 0 | 55.11 | 55.53 | 26 | -104.33 |

Artifacts bench-out/cnn-full-seed11-{250000,1000000}/summary.json,
evals.csv, online.f32, diagnostic-cpu.json. Both update fixtures passed.

### 2026-12-08 — CNN greedy-return/capture diagnostic

CPU, seed-11 full-board checkpoints, 24 matched new games each
(seeds 6000000–6000023), gamma .997, greedy legal actions.

| Steps | Mean score | Mean length | Captures | Wins | Timeouts | Initial Q | Initial G | Fatal Q | Fatal G |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100000 | 1264.73 | 123.42 | 24 | 0 | 0 | 18.37 | 983.07 | 21.23 | -40.70 |
| 250000 | 1075.25 | 92.63 | 24 | 0 | 0 | 44.19 | 865.36 | 57.53 | -41.27 |
| 1000000 | 1708.71 | 118.75 | 24 | 0 | 0 | 250.83 | 1316.59 | 470.64 | -41.16 |

| Steps | Terminal Q-G | 1–4 moves before terminal | 5–19 | 20+ | Exact immediate alternative survives | Exact four-move alternative survives | Better sampled four-move survival |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 100000 | 61.92 | 38.98 | -14.31 | -548.57 | 24 | 2 | 2 |
| 250000 | 98.80 | 72.02 | -63.08 | -583.46 | 24 | 18 | 17 |
| 1000000 | 511.79 | 480.66 | 326.57 | -668.65 | 19 | 8 | 7 |

Exact chosen actions reproduced all captures. Sampled comparisons use three
common futures per legal action; four-move continuations are greedy.
Raw artifacts: bench-out/cnn-curriculum-seed11-0/calibration-cpu.json and
bench-out/cnn-full-seed11-{250000,1000000}/calibration-cpu.json.

### 2026-12-08 — Gamma comparison runner smoke

CPU smoke only, seeds 7/11 × gamma .997/.99, 32 steps/cell,
2 updates/cell, 4 evaluation games and 24 calibration games/cell.
All four runs and artifact loads completed. Full 250k/cell GPU comparison
not run: CUDA_ERROR_NO_DEVICE in agent context. Artifacts:
bench-out/gamma-smoke-1796766335. No learning conclusion.

### 2026-12-09 — Matched CNN gamma comparison

Native GPU, fresh 250k steps/cell, 15625 updates, 200 evaluation games/cell.
All cells zero training and evaluation wins.

| Seed | Gamma | Panel 1 score | Panel 2 | Panel 3 | Panel 4 | Mean | Mean length | Min pellets left |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 7 | .997 | 1212.85 | 1244.38 | 1290.05 | 1299.71 | 1261.75 | 100.37 | 171 |
| 7 | .99 | 2089.04 | 2068.60 | 2092.78 | 2103.52 | 2088.49 | 151.70 | 126 |
| 11 | .997 | 1268.85 | 1280.79 | 1235.77 | 1296.55 | 1270.49 | 109.15 | 176 |
| 11 | .99 | 1653.17 | 1590.82 | 1508.44 | 1768.48 | 1630.23 | 153.87 | 158 |

CPU calibration: 24 captures/cell, zero wins/timeouts.
| Seed | Gamma | Fatal Q | Fatal reward | Terminal bias | Immediate alternative | Exact four-move alternative | Sampled better four-move |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 7 | .997 | 80.36 | -40.11 | 120.47 | 24 | 10 | 7 |
| 7 | .99 | 55.29 | -48.22 | 103.51 | 24 | 12 | 11 |
| 11 | .997 | 81.10 | -43.89 | 124.99 | 21 | 0 | 1 |
| 11 | .99 | 44.56 | -48.47 | 93.03 | 24 | 5 | 2 |

Artifacts: bench-out/2026-12-08-cnn-gamma/{seed-7,seed-11}-gamma-{0.997,0.99}/.

### 2026-12-09 — Natural CNN observation alias audit

CPU, gamma .99 seed 7/11 250k checkpoints, 24 new game seeds per checkpoint
(7000000–7000023). First non-step hidden-different pair per identical
encoded observation; eight shared futures/legal action; four-move greedy continuation.

| Metric | Seed 7 | Seed 11 |
|---|---:|---:|
| Visits | 3575 | 3455 |
| Unique observation groups | 2045 | 2062 |
| Repeated visits | 1530 | 1393 |
| Repeated visits differing from first in tracked fields incl step | 75 | 85 |
| Groups differing incl step | 66 | 47 |
| Non-step pairs tested | 66 | 33 |
| Heading differs | 34 | 15 |
| Identity-indexed position differs | 59 | 27 |
| Timers differ | 2 | 0 |
| Previous action differs | 0 | 1 |
| Different next observation | 37 | 23 |
| Different immediate reward | 0 | 5 |
| Different immediate capture | 0 | 4 |
| Different four-move capture | 0 | 6 |
| Four-move sampled risk gap >= .5 | 0 | 3 |
| Greedy action four-move capture differs | 0 | 3 |

All six capture-divergent pairs from seed 7000011 (not independent games).
Artifacts: bench-out/2026-12-08-cnn-gamma/seed-{7,11}-gamma-0.99/alias-audit-cpu.json.

### 2026-12-09 — CNN observation layouts smoke

CPU, seed 7, 32 steps and two gradient updates per layout, one evaluation
game per layout and 24 calibration games per saved checkpoint. The 16-step
episode cap was chosen for a short pipeline check.

| Layout | Planes | Parameters per network | Checkpoint calibration |
|---|---:|---:|---|
| Legacy | 6 | 235540 | Passed |
| Heading | 10 | 236116 | Passed |
| Heading-identity | 20 | 237556 | Passed |

Artifacts in bench-out/cnn-observation-smoke.1ha1ko. The historical
seed-7 gamma .99 checkpoint with layout metadata absent produced exactly
the previously saved calibration JSON. Full suite 312/312, typecheck,
lint and build passed. Learning impact remains unmeasured.

### 2026-12-09 — CNN observation layout screen

Native GPU. Each checkpoint trained for 250,000 steps and 15,625 updates at
gamma .99 on the classic full board with two ghosts. All six checkpoints used
the same four 50-game evaluation panels. The six-plane checkpoints are saved
controls from the earlier gamma screen. All six had zero training wins.

| Training seed | Layout | Eval wins | Mean score | Mean moves | Best pellets left |
|---:|---|---:|---:|---:|---:|
| 7 | Legacy | 0/200 | 2088.49 | 151.70 | 126 |
| 7 | Heading | 0/200 | 725.86 | 68.37 | 175 |
| 7 | Heading + identity | 0/200 | 693.48 | 184.51 | 222 |
| 11 | Legacy | 0/200 | 1630.23 | 153.87 | 158 |
| 11 | Heading | 0/200 | 330.38 | 98.28 | 252 |
| 11 | Heading + identity | 0/200 | 642.60 | 91.30 | 162 |

CPU replay on seeds 6000000–6000023 per checkpoint. Every episode ended in
capture. Reversal rate counts consecutive opposite actions per step. Revisit
rate counts repeated pre-action tiles within each episode per step.

| Training seed | Layout | Mean moves | Reversal % | Revisit % | Terminal mean Q−G |
|---:|---|---:|---:|---:|---:|
| 7 | Legacy | 132.79 | 10.45 | 10.86 | 103.51 |
| 7 | Heading | 67.46 | 0.62 | 0.62 | 101.07 |
| 7 | Heading + identity | 205.96 | 63.42 | 66.01 | 59.14 |
| 11 | Legacy | 156.12 | 10.09 | 23.65 | 93.03 |
| 11 | Heading | 97.71 | 60.09 | 60.09 | 96.18 |
| 11 | Heading + identity | 91.88 | 29.93 | 30.75 | 104.92 |

New artifacts in bench-out/cnn-observations.EQsIAT. Saved controls in
bench-out/2026-12-08-cnn-gamma/seed-{7,11}-gamma-0.99.

### 2026-12-09 — CNN reward runner validation

The six-preset CPU check completed 12 cells and 48 evaluation episodes
with 16 training steps and one update per cell. Results in
bench-out/cnn-rewards.teb40a/results.tsv. The staged quick check completed
seven 16-step CPU jobs and produced rankings and confirmation output in
bench-out/cnn-rewards-quick.umpcrb. GPU smoke stopped before training
because CUDA could not see a device in the agent context.

### 2026-12-09 — Two concurrent CNN jobs on one RTX 3090

GPU smoke artifacts are in bench-out/cnn-parallel-smoke.8LGsOn. Both
25k-step legacy/default jobs completed with 1,562 updates each and the
native GPU backend. Seed 7 trained in 55.92 s (447.0 steps/s), seed 11 in
56.25 s (444.4 steps/s). From the earliest native startup log to the last
summary write the pair took about 57.1 s, or 875 combined steps/s. Earlier
single-job progress was 25k steps in 39 s, about 641 steps/s. The implied
37% throughput gain is approximate because timing scopes differ and no
matched sequential pair was run. Evaluation was disabled for this smoke.

### 2026-12-09 — Overnight CNN reward sweep on one RTX 3090

Two workers completed 136 jobs, 23.8M environment steps, and 22,400
greedy evaluations in 480.75 minutes. No evaluation game cleared the board.
Artifacts: bench-out/cnn-rewards-overnight.99Imwy/{plan,runs,rankings,result}.json
and per-run summaries and checkpoints. Common default evaluation rewards.

| Stage | Steps per job | Training seeds per arm | Ghost-hunting pellets left | Default pellets left | Wins per arm |
|---|---:|---:|---:|---:|---:|
| Screen | 100000 | 2 | 187.97 | 210.17 | 0/200 |
| Shortlist | 500000 | 3 | 158.60 | 220.64 | 0/600 |
| Confirmation | 1000000 | 3 | 116.37 | 161.70 | 0/600 |
| Additional pairs | 100000 | 35 | 212.83 | 224.36 | 0/7000 |

Confirmation score was 3442.48 vs 2096.80, and reversal rate was 3.84%
vs 10.79%. All 1,200 confirmation games ended in capture. The finalist
left fewer pellets on each of the three confirmation training seeds. Its
best game left 57 pellets versus 104 for the default. Among the 35
additional seed pairs it led on mean pellets in 24, tied in one, and
trailed in 10. The training-seed comparisons share evaluation games
within each stage.

### 2026-12-10 — Completed five-factor CNN reward sweep

The native-GPU factorial run finished 86 jobs, 15.4M training steps and
6,320 greedy evaluation games in 308.19 minutes. All games ended in capture.
See `bench-out/cnn-rewards-factorial.NioQMV/{plan,runs,effects,rankings,result}.json`
for the full matrix and individual summaries. Each stage used fresh training
seeds and a new common game panel set. The 50k winner by observed coverage
was factor-005 (215.33 pellets left). The two-factor model proposed factor-007
(predicted 216.84, observed 215.58), with pellet reward 2, ghost reward 30,
escalation cap 4, gamma .997, and learning rate .001.

| Stage | Steps per arm/seed | Ghost-hunting pellets left | Factor-007 pellets left | Factor-007 minus ghost-hunting |
|---|---:|---:|---:|---:|
| Screen | 50,000 | 236.35 | 215.58 | −20.78 |
| Shortlist | 500,000 | 170.34 | 147.44 | −22.90 |
| Confirmation | 1,000,000 | 126.06 | 143.26 | +17.21 |

| Confirmation training seed | Ghost-hunting pellets left | Factor-007 pellets left | Delta | Mean ticks, control / finalist | Training seconds, control / finalist | Clears, control / finalist |
|---|---:|---:|---:|---:|---:|---:|
| 37 | 139.32 | 140.16 | +0.83 | 172.56 / 172.76 | 2378.2 / 2406.3 | 0/200 / 0/200 |
| 43 | 132.03 | 177.98 | +45.95 | 165.62 / 121.98 | 2359.8 / 2372.1 | 0/200 / 0/200 |
| 53 | 106.81 | 111.65 | +4.84 | 200.88 / 187.76 | 2371.1 / 2370.9 | 0/200 / 0/200 |

Each 1M cell made 62,469 gradient updates. Seed 43 contributed 89% of
the pooled pellet regression, with a loss on all four of its game panels.
At 500k, the finalist's paired deltas were −4.55, −128.28 and +64.15
on seeds 17, 23 and 31. The reversal tests the whole selection procedure.
Training length, training seeds and evaluation seeds changed together.

Screen main effects for high minus low levels, in pellets left, were +9.45
for pellet reward (2 to 5), −1.39 for ghost reward (30 to 80), +7.64 for
escalation cap (4 to 10), +1.12 for gamma (.990 to .997), and −11.43 for
learning rate (.0005 to .001). Below are the pairwise contrasts, half the
difference between the two simple effects of a factor. All win contrasts
were zero.

| Interaction | Pooled | Seed 7 | Seed 11 |
|---|---:|---:|---:|
| Pellet reward × ghost reward | −2.34 | −2.84 | −1.84 |
| Pellet reward × escalation cap | −4.67 | −3.43 | −5.92 |
| Pellet reward × gamma | +0.05 | −3.34 | +3.43 |
| Pellet reward × learning rate | +9.40 | +10.72 | +8.08 |
| Ghost reward × escalation cap | +3.76 | +2.76 | +4.75 |
| Ghost reward × gamma | +9.91 | +14.01 | +5.81 |
| Ghost reward × learning rate | +8.25 | +14.65 | +1.86 |
| Escalation cap × gamma | +2.92 | +2.60 | +3.24 |
| Escalation cap × learning rate | +6.04 | +8.69 | +3.39 |
| Gamma × learning rate | +0.18 | +1.51 | −1.16 |

Raising gamma changed mean pellets from 254.76 to 245.97 at ghost reward
30 and from 243.46 to 254.49 at ghost reward 80. Raising learning rate
improved coverage by 20.83 pellets at pellet reward 2 and only 2.03 at
pellet reward 5. Both contrasts had the same sign across screen seeds.
These describe outcomes at 50k training steps. The confirmation evaluated
the joint setting and cannot isolate which term caused the regression.

### 2026-12-10 — Ghost-hunting CNN capture replays

Replayed the first five game seeds of each of the four original confirmation
panels with each saved ghost-hunting checkpoint, for 20 distinct game seeds
and 120 policy-games. All replays used the six-plane greedy CNN and original
evaluation settings. The simulator fork copied the recorded RNG state.
For each of the last eight decisions, evaluate every legal first move for
immediate capture and whether any legal continuation survives four ticks.

| Sweep | Training seed | Captures / games | Median capture tick | Mean pellets left | Most frequent capture tile (x, y) | Final move had a four-tick alternative |
|---|---:|---:|---:|---:|---|---:|
| Overnight | 37 | 20/20 | 223.5 | 86.45 | (21, 4), (14, 5), 2 each | 20/20 |
| Overnight | 43 | 20/20 | 186.5 | 126.45 | (21, 13), 10 | 20/20 |
| Overnight | 53 | 20/20 | 179.0 | 130.05 | (18, 7), 10 | 20/20 |
| Factorial | 37 | 20/20 | 171.5 | 132.90 | (12, 26), (18, 8), 5 each | 20/20 |
| Factorial | 43 | 20/20 | 171.0 | 129.30 | (6, 5), (18, 5), 3 each | 20/20 |
| Factorial | 53 | 20/20 | 213.0 | 93.10 | (9, 23), 6 | 20/20 |

Pooled captures occurred at ticks 94–293 (median 192.5) with 57–198
pellets left (mean 116.38). At the last decision, the nearest non-edible,
out-of-box ghost was one Manhattan tile away in 62 games and two tiles
away in 58. There were two legal moves in 100 cases, three in 18, and
four in two. The chosen move captured the agent immediately in all 120
cases. Every case had a legal alternative that survived the first tick and
allowed at least one four-tick continuation. Across all 840 earlier decisions
in the eight-tick windows, the chosen move still allowed four-tick survival.
The alternative paths use simulator state and a known RNG trajectory.
They neither establish policy-following survival nor rule out earlier
coverage or positioning mistakes.

For example, on game seed 21000000, overnight checkpoint 37 moved from
(18, 26) to the ghost at (17, 26) on tick 293 with 57 pellets left. The
chosen move scored Q=63.66. Both alternatives, Q=60.92 and Q=41.09, had a
four-tick continuation. The exact-state fork reproduced the collision.

The replay used 23,105 trajectory steps plus 10,880 branch steps, taking
11.26 s on WASM. Raw branch outcomes, Q values, coordinates and checkpoint
hashes are in `bench-out/2026-12-10-cnn-capture/replays.json` (gitignored).
Regenerate from repo root with:

```sh
node ./node_modules/vite-node/dist/cli.mjs scripts/cnn-capture-replays.ts -- \
  bench-out/2026-12-10-cnn-capture/replays.json \
  bench-out/cnn-rewards-{overnight.99Imwy,factorial.NioQMV}/confirm/*ghost-hunting
```

A backend cross-check replayed all 200 original games for overnight seed
37 using WASM. Capture count, mean pellets left and mean length matched
the four saved GPU panel summaries exactly. The cross-check used 61,344
simulator steps in 16.91 s (`replay-parity.json` in the same directory).

### 2026-12-10 — One-step capture replay examples, matched CNN screen

The candidate adds terminal Q-learning transitions for unchosen legal moves
that cause capture in one simulator tick. It probes only when an out-of-box
ghost is within two Manhattan tiles. The fork preserves the live RNG state
without advancing the real environment. Training uses the simulator's actual
terminal reward. Evaluation uses unmodified greedy action selection and
default scoring.

Both arms used the ghost-hunting preset, legacy six-plane observation, two
ghosts on the classic board, 1,000-step game cap and no curriculum. Each
cell ran 25,000 trajectory steps, 1,531 updates, batch size 16, train every 16,
warm-up 512, replay size 50,000, sync interval 2,000, gamma .99, learning rate
.001 and initial epsilon .3 (decay .9995, floor .05). Fresh CNN training seeds
61/67/71 faced 30 consecutive games on each shared panel starting at
41,000,000 and 42,000,000. Both arms used TensorFlow.js 4.22.0 native CPU on
the i9-10900K with Node 22.23.5. Run two jobs at a time, one matched seed
pair, with two intra-op threads and one inter-op thread per job.

| Seed | Wins, control / candidate | Mean pellets left, control / candidate | Mean ticks, control / candidate | Added probe steps | Added capture transitions | Training seconds, control / candidate | Train + eval seconds, control / candidate |
|---|---:|---:|---:|---:|---:|---:|---:|
| 61 | 0/60 / 0/60 | 208.53 / 228.55 | 116.22 / 111.22 | 1,513 | 726 | 52.84 / 53.26 | 59.43 / 59.36 |
| 67 | 0/60 / 0/60 | 207.25 / 234.28 | 150.27 / 112.33 | 2,468 | 1,358 | 54.98 / 55.06 | 63.68 / 61.90 |
| 71 | 0/60 / 0/60 | 265.00 / 239.28 | 26.90 / 63.42 | 2,616 | 1,438 | 46.09 / 46.10 | 47.50 / 49.12 |
| Pooled | 0/180 / 0/180 | 226.93 / 234.04 | 97.79 / 95.66 | 6,597 | 3,522 | 153.91 / 154.42 | 170.61 / 170.38 |

All 360 games ended in capture. Simulator costs for control and candidate
were 75,000 / 81,597 training steps including probes, and 17,603 / 17,218
evaluation steps. Total simulator calls were 92,603 / 98,815. The added
training steps cost 8.8% more simulation at essentially the same measured
job time. The concurrent screen took 193 seconds wall clock including
startup and all six evaluations. Job times in the final row are summed.

The screen gate required a net win advantage on at least two seeds, or
at least five fewer pellets on average and improvement on at least two
seeds, without a reduction in total wins. The candidate regressed by
20.02 and 27.03 pellets on seeds 61 and 67 and improved by 25.72 on 71.
The pooled 7.11-pellet regression failed the gate. No confirmation was
launched. The screen makes no measurement of longer-budget performance.

The preregistration, exact launcher, source fingerprints and preflight
are in `bench-out/2026-12-10-cnn-capture`. Each cell wrote its log,
checkpoint, per-panel results and summary under `screen`. Aggregated results
are in `screen/report.json`, with the validation script in `report.py`.
The underlying commit is `3c932a2` on a dirty working tree. These raw
artifacts are gitignored. This ledger preserves the metrics and configuration.

### 2026-12-12 — Natural-endgame CNN experiment preflight

The native CPU smoke completed both arms at 320 live training steps with
10 checkpoint evaluations per arm and six trailing-five windows. The
control used zero fixture starts and the treatment used three. A repeat
control without periodic evaluations produced identical final weights and
final full-board CSV. These runs validate the experiment and do not measure
learning effects. Artifacts are in `bench-out/2026-12-12-cnn-endgame-ready`
and `bench-out/2026-12-12-cnn-endgame-fixture-check`.

Full screen fixture preflight found 40 cases in each of the four prespecified
seed ranges. The frozen player cleared 34/40 held-out starts with 30
pellets left and 38/40 with 10 remaining. Generating and calibrating the
fixture bank used 118,266 live steps and 8,014 lookahead branch steps in
6.57 seconds. The separate confirmation bank also generated successfully.
The 250k-step CNN screen and gated confirmation have not run.

### Natural-endgame CNN GPU screen result

The native-GPU screen completed in 40m 53s. The planned six jobs each
used 250,000 training steps and 15,594 updates, with all ten scheduled
checkpoints present. See `bench-out/cnn-endgame-screen-node22/{plan,report}.json`
and the per-job checkpoint logs. The planned gate used checkpoints at
150k, 175k, 200k, 225k and 250k steps.

| Training seed | Clears from 10, control / treatment | Clears from 30, control / treatment | Full-board clears, control / treatment |
|---|---:|---:|---:|
| 89 | 0/200 / 2/200 | 0/200 / 0/200 | 0/300 / 0/300 |
| 97 | 0/200 / 16/200 | 0/200 / 1/200 | 0/300 / 0/300 |
| 139 | 0/200 / 1/200 | 0/200 / 0/200 | 0/300 / 0/300 |
| Pooled | 0/600 / 19/600 | 0/600 / 1/600 | 0/900 / 0/900 |

The pooled 10-pellet clear rate rose 3.17 percentage points, below the
five-point gate. The 19 clears came from 10 of 40 distinct held-out
positions. Mean pellets left fell from 8.45 to 6.55 on the 10-pellet panel
and from 26.36 to 22.96 on the 30-pellet panel. Seed 97 peaked at 7/40
10-pellet clears at 150k and fell to 1/40 at 250k. The final checkpoint
alone pooled to 3/120 across the three treatment seeds. All ten checkpoints
had zero games reach 30 pellets from a full board in 1,800 evaluations
per arm. The same fixed games repeat across checkpoints.

Per arm, training used 750,000 simulator steps and fixture reconstruction
used 191,586. Full evaluation cost 608,557 control and 575,338 treatment
steps. Summed training time was 1,728.58 s for control and 1,740.68 s for
treatment. The treatment spent 277,777 steps (37.0%) in late-game starts
and cleared 14 of 1,709 such training starts. Shared fixture generation
used 118,266 live steps and 8,014 search steps. Confirmation did not run.

### CNN teacher-finish screen result

The RTX 3090 screen took 38m 50s. All six jobs completed 250,000 training
steps, 15,594 updates and ten checkpoints. The trailing-five window gave
200 evaluations per arm/seed on each fixed natural endgame panel.

| Training seed | Clears from 10, control / teacher training | Gain | Clears from 30, control / teacher training |
|---|---:|---:|---:|
| 163 | 0/200 / 28/200 | +14.0 pp | 0/200 / 3/200 |
| 167 | 14/200 / 43/200 | +14.5 pp | 0/200 / 6/200 |
| 173 | 3/200 / 45/200 | +21.0 pp | 0/200 / 3/200 |
| Pooled | 17/600 / 116/600 | +16.5 pp | 0/600 / 12/600 |

Neither arm reached 30 pellets from a full board in 1,800 evaluations per
arm across all checkpoints. Both arms used 750,000 live training steps
and 188,622 fixture reconstruction steps. Evaluation used 455,423
control steps and 553,587 teacher-arm steps. The teacher arm replayed
927 successful finishes over 48,841 steps. Raw logs and the passing
report are in `bench-out/cnn-endgame-demo-screen`.

### 2026-12-13 — Overnight CNN teacher-finish confirmation

The run completed in 5h 5m 28s. All 12 jobs used 1M training steps,
62,469 updates and 20 checkpoints. Results use the trailing five fixed-panel
evaluations at each listed step. Each endgame window has 1,200 evaluations
per arm, with repeated games across checkpoints and training seeds.

| Window through | 10-pellet clears, control / teacher | Gain | 30-pellet clears, control / teacher | Full-board mean pellets left, control / teacher |
|---|---:|---:|---:|---:|
| 500k | 37/1,200 / 120/1,200 | +6.92 pp | 0/1,200 / 32/1,200 | 177.85 / 183.50 |
| 1M | 76/1,200 / 183/1,200 | +8.92 pp | 0/1,200 / 41/1,200 | 169.88 / 156.73 |

| Training seed | 10-pellet gain at 500k | 10-pellet gain at 1M |
|---|---:|---:|
| 179 | +7.0 pp | +15.5 pp |
| 181 | +8.0 pp | +9.0 pp |
| 191 | +9.0 pp | +11.0 pp |
| 193 | 0.0 pp | +10.0 pp |
| 197 | +10.0 pp | −1.5 pp |
| 199 | +7.5 pp | +9.5 pp |

There were no full-board clears or games that reached 30 pellets left
among 12,000 evaluations per arm across all checkpoints. The best control
and teacher-trained games left 67 and 53 pellets, respectively. The gain
passed the endgame gate but the full-board promotion gate failed.

Training used 6M simulator steps per arm. The teacher trained on 4,806
demonstrations covering 293,651 steps. Late-start transitions, including
demonstrations, were 26.2% of actual control training steps and 18.5% of
teacher-arm steps. Evaluation steps were 3,351,649 control and 3,138,743
teacher. Each arm spent 373,938 steps reconstructing fixtures. Raw
data are in `bench-out/cnn-endgame-demo-confirm-overnight`.

The no-training handoff reused the same 40 solved teacher trajectories
at all thresholds and across the six final 1M checkpoint pairs.
Each cell contains 240 policy-games per arm.

| Pellets at handoff | Next threshold | Reached next, control / teacher-trained | Cleared, control / teacher-trained |
|---:|---:|---:|---:|
| 150 | 100 | 9 / 2 | 0 / 0 |
| 100 | 60 | 44 / 16 | 0 / 0 |
| 60 | 30 | 9 / 10 | 0 / 0 |
| 30 | 10 | 74 / 67 | 0 / 6 |
| 10 | 0 | 21 / 31 | 21 / 31 |

This is a diagnostic on teacher-solvable full trajectories, with the
checkpoints taking control at the specified position. The completed
run is in `bench-out/cnn-endgame-demo-confirm-overnight/handoff.json`.

### 30-to-10 teacher handoff screen

The GPU screen took 1h 17m 59s. All six jobs completed 500,000 training
steps and ten checkpoints. Each trailing-five window used 600
evaluations per arm on each endgame panel.

| Last five through | Reach 10 from 30, control / bridge | Clear from 30, control / bridge | Clear from 10, control / bridge | Full-board mean pellets left, control / bridge |
|---|---:|---:|---:|---:|
| 250k | 55/600 / 44/600 | 3/600 / 2/600 | 66/600 / 95/600 | 194.77 / 208.91 |
| 500k | 198/600 / 125/600 | 8/600 / 1/600 | 86/600 / 89/600 | 168.30 / 199.61 |

At 500k the reach-rate change on seeds 211/223/227 was −14.0,
−12.0 and −10.5 percentage points. The pooled regression was 12.17
points. The 10-pellet clear-rate gain shrank from +4.83 to +0.50 points.
Neither arm reached 30 pellets or cleared in 2,400 full-board games per
arm across all checkpoints. The best control and bridge games left 99
and 89 pellets, respectively.

The treatment completed 640 handoffs and generated 32,500 bridge steps
within 1.5M matched training steps per arm. Control and candidate
used 702,986 and 618,669 evaluation steps, respectively. Each arm
replayed 188,361 fixture setup steps. The screen gate failed. Raw
outputs: `bench-out/cnn-endgame-bridge-screen`.

### Frozen full-board one-tick capture diagnostic

Paired 40 new full-board seeds per final teacher-trained policy, across
all six 1M seeds. The oracle uses exact simulator forks only to reject
an immediate fatal move when another legal action survives.

| Metric | Greedy | With oracle |
|---|---:|---:|
| Mean pellets left | 151.07 | 80.73 |
| Mean ticks | 152.87 | 499.49 |
| Reached 100 | 50/240 | 191/240 |
| Reached 60 | 3/240 | 78/240 |
| Reached 30 | 0/240 | 4/240 |
| Reached 10 | 0/240 | 0/240 |
| Clears | 0/240 | 0/240 |
| Captures | 240/240 | 211/240 |
| Timeouts | 0/240 | 29/240 |

The matched frozen audit took 39.38 seconds, with 156,565 trajectory
steps, 131,504 simulator probe steps and 9,274 replaced moves. Raw
results are in
`bench-out/cnn-endgame-demo-confirm-overnight/full-board-capture-audit.json`.

### 2026-12-14 — Resumed full-board demonstration screen

The resumed jobs took 1h 25m 30s and reused the completed seed-229 pair.
All six cells ultimately finished 500,000 steps, 31,219 updates and ten
checkpoints. Each trailing-five window has 600 evaluations per arm per
endgame start and 1,200 per arm on full boards.

| Last five through | Reached 60 from spawn, control / full demos | Cleared from 30 | Cleared from 10 | Full-board mean pellets left |
|---|---:|---:|---:|---:|
| 250k | 0/1,200 / 0/1,200 | 5/600 / 18/600 | 117/600 / 115/600 | 221.19 / 219.30 |
| 500k | 0/1,200 / 0/1,200 | 25/600 / 9/600 | 162/600 / 74/600 | 178.17 / 182.14 |

The 500k deltas in 10-pellet clears were −7.5, −15.5 and −21.0
percentage points for seeds 229, 233 and 239. The 30-pellet deltas were
+2, −7 and −3 points. Neither arm reached 60 pellets or won any of
2,400 full-board evaluations per arm over the ten checkpoints. Best games
left 91 pellets for control and 101 for the full demonstration arm.

The candidate replayed 505 successful full boards over 235,862 training
steps, or 15.7% of its total training budget. Control and treatment each
used 1.5M training steps and 190,107 fixture reconstruction steps.
Evaluation took 644,910 and 668,209 simulator steps, respectively. Raw
artifacts and the failed gate are in `bench-out/cnn-endgame-full-demo-screen`.

### Direct teacher-action supervision screen

The GPU run took 5m 44s. All three seeds completed 2,400 updates and
eight checkpoints. Training collected 14,707 action labels and held out
463 decisions for agreement. Final teacher agreement by clone seed was
91.79%, 93.30% and 92.22%. The teacher cleared 17/40 full boards on the
same panel. The six frozen DQN checkpoints cleared 0/240, with 7/240
reaching 60. Across all eight clone checkpoints, all 960 full boards
ended in capture, with zero reaches at 60 and a best game of 144 pellets
left.

| Evaluation | Clone trailing five | Frozen DQN |
|---|---:|---:|
| Full-board clears | 0/600 | 0/240 |
| Full-board mean pellets left | 263.92 | 152.36 |
| Clears from 30 pellets | 0/300 | 3/120 |
| Clears from 10 pellets | 15/300 | 16/120 |

These panels repeat across checkpoints and seeds. The clone failed the
full-board and endgame-retention gates. Raw results are in
`bench-out/cnn-teacher-clone-screen`. The screen used 71,836 simulator
steps for teacher data collection and 284,057 for evaluation, plus
5,195 collection and 760 evaluation lookahead branch steps.

### Clone-state recovery diagnostic

The frozen policies ran on WASM for 5.13 seconds. There were 40 fresh
game seeds and three clone checkpoints, giving 120 clone-games. The
teacher cleared 21/40 when playing from spawn. The clones were
captured in all 120 original games.

| Handoff | Matched cases | Clone clears | Teacher clears | Teacher clears among seed/checkpoint pairs where it won from spawn |
|---|---:|---:|---:|---:|
| After first disagreement when still alive | 66 | 0 | 26 | 15/37 |
| Four moves before capture | 120 | 0 | 49 | 37/63 |
| Final decision before capture | 120 | 0 | 50 | 37/63 |

In 54 clone-games the first disagreement caused immediate capture,
so there was no live state to hand off after it. On those games the
pre-capture branches remained eligible. All replayed clone continuations
matched their original outcomes. The teacher survived past the clone's
capture tick in every matched case. Its final-decision clears covered
25 distinct game seeds. Results are paired and the same 40 seeds
repeat across clone checkpoints.

The diagnostic used 2,785 original clone steps, 2,313 clone-branch
steps, 90,009 teacher-branch steps, 13,460 teacher-from-spawn steps,
5,382 prefix reconstruction steps and 9,276 teacher search steps.
Raw outputs, including checkpoint hashes and per-seed outcomes, are
in `bench-out/cnn-teacher-clone-screen/recovery.json`.

### Teacher corrections on learner-visited states

The GPU screen took 10m 44s. All six arms used 2,400 updates and eight
checkpoints. Results below use the last five checkpoints for the trained
arms. The frozen references each ran once on the same panels.

| Outcome | Teacher-only | Learner-state corrections | Starting clones | Frozen DQN |
|---|---:|---:|---:|---:|
| Full-board clears | 0/600 | 0/600 | 0/120 | 0/240 |
| Clears from 30 | 1/300 (0.33%) | 2/300 (0.67%) | 1/60 (1.67%) | 4/120 (3.33%) |
| Clears from 10 | 27/300 (9%) | 36/300 (12%) | 6/60 (10%) | 13/120 (10.83%) |

All 960 full-board evaluations per trained arm ended in capture. Neither
arm reached 60 pellets. At the final trailing window, mean survival
increased from 24.95 to 33.39 moves while mean pellets left increased
from 269.32 to 273.20. From 10 pellets, paired clear-rate changes were
+3, −2 and +8 points for seeds 241, 251 and 257.

The correction arm collected 1,482 near-capture and 1,602 strided
corrections over 29,041 live rollout steps, 9,222 probes and 1,671
search steps. Across batches it used 57,600 near-capture, 48,000
strided and 124,800 teacher-state samples, totaling 230,400 samples.
The 48,000 strided samples reflect fallbacks to teacher-state samples
in four empty rounds. The evaluator used 488,092 trajectory steps.
Raw outputs: `bench-out/cnn-teacher-correction-screen`.

### 2026-12-15 — Successful teacher recovery sequences

The GPU screen took 55m 44s. All six cells completed 2,400 updates and
eight checkpoints. The two trained arms use the last five checkpoints.
Frozen references each ran once on the same panels.

| Outcome | First-action control | Recovery sequences | Starting clones | Frozen DQN |
|---|---:|---:|---:|---:|
| Full-board clears | 0/600 | 0/600 | 0/120 | 0/240 |
| Clears from 30 pellets | 3/300 (1.00%) | 23/300 (7.67%) | 0/60 | 1/120 (0.83%) |
| Clears from 10 pellets | 15/300 (5.00%) | 47/300 (15.67%) | 1/60 (1.67%) | 17/120 (14.17%) |

| Seed | Clears from 30, first / sequence | Clears from 10, first / sequence |
|---|---:|---:|
| 241 | 1/100 / 13/100 | 6/100 / 24/100 |
| 251 | 2/100 / 6/100 | 9/100 / 15/100 |
| 257 | 0/100 / 4/100 | 0/100 / 8/100 |

All 960 full-board evaluations per arm ended in capture and none reached
60 pellets left. Over the last five checkpoints mean pellets left fell
from 267.48 to 249.55 and mean survival rose from 44.48 to 68.44 moves.
Best full boards left 172 control and 68 candidate pellets. The teacher
cleared 14/40 full boards on the same panel. The fixed panels repeat
across checkpoints and seeds.

Both arms used 230,400 training samples. Control used 57,600 successful
recovery first actions. The candidate used 52,800 follow-up actions
and 4,800 fallback labels. Collection got 239/767 successful teacher
recoveries in control and 190/749 in the candidate, taking 202,242 and
163,945 recovery continuation moves, respectively. Raw reports and
checkpoints are in `bench-out/cnn-teacher-recovery-sequence-screen`.

### 2026-12-15 — Frozen recovery takeover pilot

Three final recovery-sequence checkpoints, four common full-board seeds
starting at 107000000 per checkpoint. Artifact
`bench-out/cnn-recovery-handoff-pilot.json`. WASM wall time 2.90 seconds.

| Intervention | Clears | Reached 60 | Reached 30 | Teacher moves |
| --- | ---: | ---: | ---: | ---: |
| CNN alone | 0/12 | 0/12 | 0/12 | 0 |
| One teacher move per trigger | 0/12 | 2/12 | 2/12 | 176 |
| Up to 16 teacher moves per trigger | 1/12 | 4/12 | 3/12 | 932 |
| Teacher through termination | 3/12 | 3/12 | 3/12 | 2398 |

### 2026-12-15 — Linear route guard

All artifacts below are relative to `bench-out/route-study/`. Node 22.23.5,
full density, two classic ghosts at 0.95, player speed 1, tile capture, 1,000
steps, default rewards, no curriculum. Linear training used α=.02, γ=.997,
ε=.3 decaying by .9995 per episode to .05, target sync 2,000, one-step TD.
Game seeds are panel base plus game index, with independent tie RNG seeded
by game seed XOR 0xE0A1. Older panels used a continuous tie stream.

**Development.** At 250k steps, seed 7, panel 121000000, the first ten-step
mask and control cleared 0 and 37 of 100. Mask without dead-end reversal
at depths 1/2/3/4/5/6/8 cleared 35/4/7/2/0/0/0 games respectively.
With dead-end returns, depths 2/4/6/8/10 cleared 50/69/80/90/91. Early
prototypes capped the depth ranking at the stated depth. See `*-7.json`
and `reverse-*.json`. The 300-game panel below includes the first 100.

| Chase depth | Same depth in scatter | Six in scatter |
|---|---:|---:|
| 10 | 279 | — |
| 12 | 286 | 285 |
| 14 | — | 291 |
| 16 | 271 | 292 |
| 18 | — | 300 |
| 20 | 211 | 299 |

Files `extended-*.json` and `phase-*.json`. Fixed 20 had zero captures but
89 timeouts. Freeze 18/6. The first, unclipped seed-7 checkpoint cleared
983/1,000 (six captures, 11 timeouts) at 141000000, but both 2,000-episode
smoke runs scored 0/200 (`seed7/`, `smoke/`). The unclipped final weight
on pellet direction was −38.15. Bounding the update residual at ±100
gave the following results at 250-episode intervals through 2,500, on
40 repeated evaluation games at 122000000 (`stability/clip100-*/evals.csv`).

| Seed | α | Clears per checkpoint, earliest first |
|---|---:|---|
| 7 | .02 | 40 39 40 39 40 40 39 40 40 40 |
| 11 | .02 | 39 37 39 39 40 40 40 40 40 40 |
| 13 | .02 | 37 40 40 40 40 40 40 40 40 40 |
| 7 | .002 | 36 36 40 36 40 40 40 40 40 40 |
| 7 | .005 | 40 36 36 36 40 40 40 40 36 40 |

**Matched linear comparison.** Each cell uses 250,000 environment steps
and 200 games each at 131000000 and 132000000. Unclipped and control
are `confirm/<seed>-1` and `confirm/<seed>-0`. Bounded runs are
`final/<seed>`. The bounded comparison reuses the initial confirmation
panels. Counts across training seeds share 400 games, with many similar
policies. Do not treat them as 2,000 independent game seeds.

| Seed | Control clears | Guard only | Guard + clip | Final captures | Final timeouts |
|---|---:|---:|---:|---:|---:|
| 31 | 156 | 395 | 397 | 1 | 2 |
| 43 | 156 | 397 | 397 | 1 | 2 |
| 59 | 156 | 395 | 396 | 2 | 2 |
| 71 | 159 | 397 | 379 | 4 | 17 |
| 89 | 156 | 395 | 397 | 1 | 2 |
| Total | 783 | 1,979 | 1,966 | 9 | 25 |

**Fresh seed-7 comparison.** The bundled `policies/linear-route-seed7.json`
matches `final/seed7/policy-latest.json`. Training cleared 383/397 exploratory
episodes vs control 16/3,538 at equal step budget. For the 1,000 seeds from
151000000, `final/check.json` reproduced both production evaluations.

| Training | Guard at play | Clears | Captures | Timeouts | Mean left |
|---|---|---:|---:|---:|---:|
| Conventional | Off | 362 | 638 | 0 | 66.582 |
| Conventional | On | 989 | 3 | 8 | 0.356 |
| Guard + clip | Off | 0 | 1,000 | 0 | 277.493 |
| Guard + clip | On | 995 | 2 | 3 | 0.099 |

Relative to the original control, 636 losses became clears and three
clears became losses. Exact offline replays (`final/failures.jsonl`) showed
all legal moves fatal at ticks 359 and 416 on seeds 151000181 and 151000342.
Timeouts on 151000016, 151000721 and 151000938 had 4, 17 and 8 pellets
left and last collected at ticks 826, 747 and 856.

**Independent ablations.** Five policies per arm across 200 shared games
from 155000000 (`final/ablation.json`) cleared 258/1,000 control and
990/1,000 control with guard at inference. Bounded training cleared
0/1,000 without the guard and 989/1,000 with it. Untrained random ties
with the guard cleared 0/200 (191 timeouts). Earlier unclipped comparison
at 134000000 (`paired-*.json`, `zero.json`) gave 341/1,000 and 973/1,000
for control off/on and 190/1,000 and 988/1,000 for guarded training off/on.
Frozen recovery CNNs 241/251/257 at 133000000 on WASM (`recovery.json`)
lost all 120 to capture unassisted. With guard they had four captures,
116 timeouts and mean remaining pellets 28.075, 27.25 and 30.95 respectively.

**Stability.** At 1,000 and 2,000 episodes seed 7 scored 197 and 198/200
on four 50-game panels starting at 1M, 2M, 3M, 4M. The extra evaluation
did not change training or final results (`final/smoke`). Seed 107 at
500-episode intervals through 5,000 scored 49,49,49,49,48,48,49,48,48,48
of 50 at 154000000 (`final/long`). The GUI controller reproduced all nine
seed-7 weights and 383 training wins, then 50/50 on the default GUI panel
(`final/parity.log`).

Reproduce the production runs with `scripts/overnight-bench.ts` using
`trainingSteps=250000 evalEvery=100000 snapshotEvery=0`, the seed, panel
bases and game count above, plus a fresh `outDir`. Use `routeGuard=0`
for control, `tdClip=0` for unbounded guarded training. The independent
runner accepts saved policies or the existing recovery study directory.

```sh
node ./node_modules/vite-node/dist/cli.mjs scripts/route-study.ts -- bench-out/guard-check.json 151000000 1000 bench-out/route-study/final/seed7-control/policy-latest.json policies/linear-route-seed7.json
node ./node_modules/vite-node/dist/cli.mjs scripts/route-study.ts -- bench-out/guard-cnn.json 133000000 40 --recovery bench-out/cnn-teacher-recovery-sequence-screen
```

### 2026-12-15 — Survival planners, endgame routing and controlled arms

Node 22.23.5 on the classic two-ghost board at full density, with standard
rules and the 1,000-step cap. Greedy evaluation uses ties seeded with
`seed ^ 0xE0A1`. All paths are relative to `bench-out/planner/` unless
stated.

**Failure forensics** (`bench-out/forensics/phase1/`): seed-7 policy, panel
151000000.

| Game | Outcome | Point of no return | Repeated states | Guard removed pellet direction (per 1,000) | Independent replays cleared |
|---|---|---:|---:|---:|---:|
| 181 | capture at 359 | 355 | 0 | 21 of 359 decisions | 20/20 |
| 342 | capture at 416 | 412 | 0 | 35 of 416 decisions | 20/20 |
| 016 | timeout | — | 107 | 326 | 2/20 |
| 721 | timeout | — | 120 | 326 | 2/20 |
| 938 | timeout | — | 111 | 319 | 4/20 |

**Planner study** (`fresh152/*/merged.json`): seed-7 policy, untouched panel
152000000, 1,000 games. Search used 2 samples, depth 12 and radius 6.

| Planner | Clears | Captures | Timeouts | Latency p95 µs (contended) |
|---|---:|---:|---:|---:|
| escape | 995 | 2 | 3 | 90 |
| verified, override | 714 | 286 | 0 | 3,140 |
| verified, restrict | 995 | 2 | 3 | 150 |
| verified, rescue | 996 | 1 | 3 | 10,800 |
| endgame | 999 | 1 | 0 | 100 |
| verified-endgame, rescue | 999 | 1 | 0 | 10,730 |

**Controlled arms** (`arms/`; `scripts/planner-arms.sh` and
`scripts/planner-arms-report.ts`): five training seeds (31, 43, 59, 71, 89),
250k steps each, tdClip 100. Every arm used the same games.

| Arm | Training planner | Play planner | Training s / 250k | Training wins (all seeds) |
|---|---|---|---:|---:|
| A | escape | escape | 31 | 1873/1963 |
| B | verified | verified | 716 | — |
| C | endgame | endgame | 31 | 1952/2007 |
| D | verified-endgame | verified-endgame | 711 | — |
| E | C weights | verified-endgame | 31 | 1952/2007 |

Clears / captures / timeouts across 5,000 games (5 seeds × 1,000):

| Arm | 153000000 (development) | 159000000 (confirmation 1) | 171000000 (confirmation 2) |
|---|---|---|---|
| A | 4909 / 24 / 67 | 4926 / 27 / 47 | 4917 / 28 / 55 |
| B | 4894 / 13 / 93 | — | — |
| C | 4972 / 23 / 5 | 4971 / 24 / 5 | 4966 / 28 / 6 |
| D | 4982 / 11 / 7 | 4983 / 7 / 10 | — |
| E | 4990 / 5 / 5 | 4992 / 3 / 5 | 4985 / 9 / 6 |

Per training seed (31 / 43 / 59 / 71 / 89), as clears/captures/timeouts:

| Panel | Arm | 31 | 43 | 59 | 71 | 89 |
|---|---|---|---|---|---|---|
| 153M | A | 988/3/9 | 988/3/9 | 990/4/6 | 955/11/34 | 988/3/9 |
| 153M | C | 996/3/1 | 996/3/1 | 996/3/1 | 996/4/0 | 988/10/2 |
| 153M | E | 999/0/1 | 999/0/1 | 999/0/1 | 999/1/0 | 994/4/2 |
| 159M | A | 994/3/3 | 994/3/3 | 996/3/1 | 948/15/37 | 994/3/3 |
| 159M | C | 997/3/0 | 997/3/0 | 997/3/0 | 997/3/0 | 983/12/5 |
| 159M | E | 1000/0/0 | 1000/0/0 | 1000/0/0 | 1000/0/0 | 992/3/5 |
| 171M | A | 992/4/4 | 992/4/4 | 991/4/5 | 950/12/38 | 992/4/4 |
| 171M | C | 995/4/1 | 995/4/1 | 995/4/1 | 995/4/1 | 986/12/2 |
| 171M | E | 998/1/1 | 998/1/1 | 998/1/1 | 998/1/1 | 993/5/2 |

Paired differences use a game-seed cluster bootstrap (4,000 resamples).
"Wins" counts games the arm cleared and the reference lost; "losses" the
reverse.

| Comparison | Panel | Wins / losses | Δ clear rate | 95% CI |
|---|---|---|---:|---|
| C vs A | 153M | 81 / 18 | +.0126 | [.0084, .0170] |
| C vs A | 159M | 65 / 20 | +.0090 | [.0060, .0124] |
| C vs A | 171M | 69 / 20 | +.0098 | [.0066, .0132] |
| E vs A | 153M | 90 / 9 | +.0162 | [.0112, .0216] |
| E vs A | 159M | 74 / 8 | +.0132 | [.0090, .0176] |
| E vs A | 171M | 78 / 10 | +.0136 | [.0094, .0182] |
| E vs C | 153M | 18 / 0 | +.0036 | [.0012, .0068] |
| E vs C | 159M | 21 / 0 | +.0042 | [.0016, .0074] |
| E vs C | 171M | 19 / 0 | +.0038 | [.0014, .0070] |
| B vs A | 153M | — | −.0030 | [−.0072, .0014] |
| D vs C | 153M, 159M | — | +.0020, +.0024 | not significant |

E was designed after seeing the 159M results. 171M had not been opened
before that.

**Stability** (`arms/C-long`): C, seed 107, 5,000 episodes (2,758,890
steps, 289 s). Every 500 episodes it scored on 154000000, out of 50:
50, 48, 48, 48, 50, 48, 48, 48, 48, 48.

**Bundled-policy candidates** (`bundle/`): play with `verified-endgame`
unless stated.

| Policy | 152M | 153M | 159M | 171M | 172M |
|---|---|---|---|---|---|
| linear-endgame-seed31 (C-31) | 999/0/1 | 999/0/1 | 1000/0/0 | 998/1/1 | 995/1/4 |
| seed 7 retrained with endgame | 992/6/2 | — | — | 993/5/2 | — |
| linear-route-seed7 | 999/1/0 | — | — | — | 995/3/2 |
| linear-route-seed7, escape | 995/2/3 | — | — | 992/1/7 | 992/5/3 |

**Latency per decision** (observe, route, greedy action):

| Setting | Planner | p50 | p95 | p99 | Max |
|---|---|---:|---:|---:|---:|
| Chromium 156, timer 0.1 ms | escape | 0 ms | 0.1 ms | 0.1 ms | 0.9 ms |
| Chromium 156, timer 0.1 ms | endgame | 0 ms | 0.1 ms | 0.1 ms | 1.8 ms |
| Chromium 156, timer 0.1 ms | verified-endgame | 0 ms | 0.7 ms | 1.8 ms | 16.7 ms |
| Node, idle, 200 games, seed31 | escape | 10 µs | 50 µs | 80 µs | 3.0 ms |
| Node, idle, 200 games, seed31 | endgame | 10 µs | 50 µs | 90 µs | 4.1 ms |
| Node, idle, 200 games, seed31 | verified-endgame | 30 µs | 1.35 ms | 5.7 ms | 17.8 ms |

With 20–30 processes running in parallel, Node p95 for verified rose to
5–18 ms. Those contended numbers appear only in the arms reports.

Reproduce the comparison with these commands:

```sh
scripts/planner-arms.sh bench-out/planner/arms 153000000
node ./node_modules/vite-node/dist/cli.mjs scripts/planner-arms-report.ts -- bench-out/planner/arms bench-out/planner/arms/report.md eval
scripts/planner-panel.sh OUT policies/linear-endgame-seed31.json verified-endgame 171000000 1000 8
```

### 2026-12-15 — Gate 1: escape-route features with the planner disabled

Node 22.23.5 on the classic two-ghost board at full density, with standard
rules and the 1,000-step cap. Linear Q,
`routeGuard=0 trainingSteps=250000 evalEvery=0 snapshotEvery=0`, with bench
defaults otherwise. Training seeds are 31, 43, 59, 71 and 89. Arms:

- `f0`: control, `escapeFeatures=0`;
- `f1`: `escapeFeatures=1`.

Frozen greedy evaluation, 1,000 games per seed. Paths are relative to
`bench-out/indep/gate1/`.

**Training** (`f{0,1}-<seed>/summary.json`):

| Arm | Seed | Episodes | Training wins | Wall s / 250k | Final ε |
|---|---|---:|---:|---:|---:|
| f0 | 31 | 3,577 | 14 | 7.9 | .050 |
| f0 | 43 | 3,498 | 15 | 8.2 | .052 |
| f0 | 59 | 3,628 | 12 | 7.8 | .050 |
| f0 | 71 | 3,572 | 18 | 7.9 | .050 |
| f0 | 89 | 3,566 | 15 | 8.0 | .050 |
| f1 | 31 | 2,860 | 14 | 24.0 | .072 |
| f1 | 43 | 2,872 | 31 | 23.8 | .071 |
| f1 | 59 | 2,893 | 19 | 23.8 | .071 |
| f1 | 71 | 2,850 | 23 | 23.4 | .072 |
| f1 | 89 | 2,937 | 19 | 23.9 | .069 |

**Evaluation.** Clears / captures / timeouts per training seed. Latency is per
decision, measured with about 20 evaluation processes running at once.

| Play | Panel | Arm | 31 | 43 | 59 | 71 | 89 | Total | Mean left | p50/p95/p99 µs |
|---|---|---|---|---|---|---|---|---|---:|---|
| none (G0) | 153M | f0 | 350/650/0 | 350/650/0 | 350/650/0 | 350/650/0 | 350/650/0 | 1750/3250/0 | 67.1 | 20/50/110 |
| none (G0) | 153M | f1 | 918/82/0 | 853/147/0 | 851/149/0 | 951/45/4 | 930/70/0 | 4503/493/4 | 6.4 | 80/180/500 |
| none (G0) | 174M | f0 | 346/654/0 | 346/654/0 | 346/654/0 | 341/659/0 | 346/654/0 | 1725/3275/0 | 70.0 | 20/60/140 |
| none (G0) | 174M | f1 | 920/80/0 | 841/158/1 | 827/173/0 | 949/49/2 | 927/73/0 | 4464/533/3 | 7.3 | 80/290/7230 |
| escape | 153M | f0 | 992/1/7 | 992/1/7 | 992/1/7 | 984/1/15 | 992/1/7 | 4952/5/43 | 0.11 | 30/100/3160 |
| escape | 153M | f1 | 989/2/9 | 902/5/93 | 989/7/4 | 913/3/84 | 913/2/85 | 4706/19/275 | 0.66 | 90/340/7280 |
| verified-endgame | 153M | f0 | 999/1/0 | 999/1/0 | 999/1/0 | 999/0/1 | 999/1/0 | 4995/4/1 | 0.05 | 70/8500/20010 |
| verified-endgame | 153M | f1 | 995/1/4 | 998/2/0 | 996/2/2 | 997/1/2 | 994/1/5 | 4980/7/13 | 0.08 | 250/11290/20010 |

The verified-endgame latencies were measured with a load average of about 60,
which included other projects' benchmarks. They are not comparable with the
idle figures in the planner entry above.

Panel 174000000 had not been opened before this run.

**Paired against f0** (game-seed cluster bootstrap, 4,000 resamples). "Wins"
counts games f1 cleared and f0 lost; "losses" the reverse.

| Play | Panel | Wins / losses | Δ clear rate | 95% CI |
|---|---|---|---:|---|
| none (G0) | 153M | 2917 / 164 | +.5506 | [.5196, .5812] |
| none (G0) | 174M | 2916 / 177 | +.5478 | [.5174, .5784] |
| escape | 153M | 43 / 289 | −.0492 | [−.0584, −.0406] |
| verified-endgame | 153M | 5 / 20 | −.0030 | [−.0056, −.0004] |
| verified-endgame, f0 vs arm E | 153M | 10 / 5 | +.0010 | [−.0014, .0032] |
| verified-endgame, f1 vs arm E | 153M | 10 / 20 | −.0020 | [−.0046, .0006] |

Arm E is the production recipe: arm C weights (`bench-out/planner/arms/eval/E-<seed>`)
played with `verified-endgame`. Its per-seed results are in the planner entry
above; the paired report is `report-ve-vs-E.md`.

**Escape-feature timeouts with the escape guard** (f1, 153M):

| Seed | Timeouts | Median pellets left (max) | Median longest pellet gap, steps |
|---|---:|---|---:|
| 43 | 93 | 8 (18) | 427 |
| 71 | 84 | 8 (21) | 427 |
| 89 | 85 | 8 (20) | 399 |

The control's seven timeouts on seed 31 left 3–12 pellets.

**Learned weights** (`policy-latest.json`, `weights[0]`):

| Arm | Seed | Ghost ≤1 | Ghost ≤2 | Ghost distance | Depth | Tie for best | Breadth | Threat time | Pellet distance |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| f0 | 31 | −680 | −219 | 6.8 | | | | | |
| f0 | 43 | −777 | −214 | 3.4 | | | | | |
| f0 | 59 | −717 | −220 | 13.7 | | | | | |
| f0 | 71 | −744 | −207 | −2.2 | | | | | |
| f0 | 89 | −730 | −187 | 15.2 | | | | | |
| f1 | 31 | −1009 | −66 | −40.3 | 157.6 | −25.4 | −5.6 | −8.0 | −5.7 |
| f1 | 43 | −859 | −63 | −40.8 | 134.8 | −32.4 | −15.8 | −13.5 | 21.6 |
| f1 | 59 | −900 | −36 | −33.3 | 122.7 | −43.1 | −2.2 | −31.3 | −6.8 |
| f1 | 71 | −910 | −66 | −25.1 | 147.2 | −11.0 | −5.6 | −5.7 | 12.4 |
| f1 | 89 | −797 | −65 | −28.9 | 156.6 | −15.5 | −10.6 | −2.2 | 4.8 |

Reproduce with these commands:

```sh
O=bench-out/indep/gate1
for e in 0 1; do for s in 31 43 59 71 89; do
  node ./node_modules/vite-node/dist/cli.mjs scripts/overnight-bench.ts -- algorithm=linear routeGuard=0 \
    escapeFeatures=$e seed=$s trainingSteps=250000 evalEvery=0 snapshotEvery=0 outDir=$O/f$e-$s
  scripts/planner-panel.sh $O/eval/f$e-$s $O/f$e-$s/policy-latest.json none 153000000 1000 2
done; done
node ./node_modules/vite-node/dist/cli.mjs scripts/paired-arms-report.ts -- $O/report-153M.md 31,43,59,71,89 \
  "control=$O/eval/f0-{s}:$O/f0-{s}" "escapeFeatures=$O/eval/f1-{s}:$O/f1-{s}"
```

For the other rows, change the planner argument (`escape`, `verified-endgame`)
or the panel (`174000000`), and the output directory to match.

## 2026-12-15 — Guard-free training vs arm E on the unopened panel 175M

Panel 175000000 had not been opened before this run. Both arms were played
with `verified-endgame`, 1,000 games per training seed, two shards each,
under contention (load average about 45). Guard-free is the Gate 1 control
`f0`: linear, `routeGuard=0`, 250k steps, bench defaults. Arm E is the
arm C weights (`bench-out/planner/arms/C-<seed>`).

| Arm | 31 | 43 | 59 | 71 | 89 | Total (clears/captures/timeouts) | Mean left |
|---|---:|---:|---:|---:|---:|---|---:|
| arm E | 996/3/1 | 996/3/1 | 996/3/1 | 993/4/3 | 988/8/4 | 4969/21/10 | 0.394 |
| guard-free f0 | 996/3/1 | 996/3/1 | 996/3/1 | 994/3/3 | 996/3/1 | 4978/15/7 | 0.253 |

Paired against arm E (game-seed cluster bootstrap): 22 wins, 13 losses,
Δ +.0018 [−.0020, +.0056]. Both margins were set before the run:

- non-inferiority (lower bound > −0.005): **passes**;
- equivalence (CI within ±0.005): **not shown**, because the upper bound is
  0.0056.

Failure sets are identical across training seeds within each arm. Arm E
seeds 31, 43 and 59 all fail games 663, 910, 978 and 986. Guard-free seeds
31, 43, 59 and 89 all fail games 97, 479, 663 and 978. With
`verified-endgame`, the planner settles most outcomes, so the effective
number of distinct policies is smaller than five. Artifacts:
`bench-out/indep/gate1/eval175-ve/{E,f0}-<seed>`, report
`bench-out/indep/gate1/report-175M-ve-vs-E.md`.

```sh
O=bench-out/indep/gate1
for s in 31 43 59 71 89; do
  scripts/planner-panel.sh $O/eval175-ve/f0-$s $O/f0-$s/policy-latest.json verified-endgame 175000000 1000 2
  scripts/planner-panel.sh $O/eval175-ve/E-$s bench-out/planner/arms/C-$s/policy-latest.json verified-endgame 175000000 1000 2
done
node ./node_modules/vite-node/dist/cli.mjs scripts/paired-arms-report.ts -- $O/report-175M-ve-vs-E.md 31,43,59,71,89 \
  "armE=$O/eval175-ve/E-{s}:bench-out/planner/arms/C-{s}" "guardFree=$O/eval175-ve/f0-{s}:$O/f0-{s}"
```

## 2026-12-17 — Escape decision replay

Revision `28c8da4`, Node 22.23.5, default Classic, two ghosts, 1,000 steps.
Gate 1 f1, training seeds 31/43/59/71/89. Frozen greedy, full legal action set,
ties seeded with game seed XOR 0xE0A1. Panels previously opened. The 153M
replay covered captures only. The 174M replay covered all 5,000 outcomes.
All selected outcomes matched the recorded step, terminal class and pellets left.

A disagreement is a selected move outside the tied maximum-depth set. The
windows include the capture decision. A survival counts a capture once if
any disagreement in the window admitted a maximum-depth alternative that
survived through the original capture tick. Branches copy the exact environment
and post-decision tie stream, then continue the original greedy learner.
The final alternative column tests any other legal move on the last tick.
No inference uses the replayed future.

| Panel | Train seed | Captures | Final alternative | Survive 4 | Survive 8 | Survive 16 |
|---|---:|---:|---:|---:|---:|---:|
| 153M | 31 | 82 | 8 | 32 | 47 | 79 |
| 153M | 43 | 147 | 28 | 70 | 102 | 144 |
| 153M | 59 | 149 | 19 | 63 | 99 | 144 |
| 153M | 71 | 45 | 6 | 18 | 24 | 37 |
| 153M | 89 | 70 | 9 | 16 | 39 | 59 |
| 153M | All | 493 | 70 | 199 | 311 | 463 |
| 174M | 31 | 80 | 11 | 30 | 55 | 74 |
| 174M | 43 | 158 | 36 | 83 | 119 | 153 |
| 174M | 59 | 173 | 29 | 89 | 123 | 163 |
| 174M | 71 | 49 | 11 | 14 | 23 | 42 |
| 174M | 89 | 73 | 12 | 21 | 45 | 63 |
| 174M | All | 533 | 99 | 237 | 365 | 495 |

| Panel | Unique game seeds captured | Disagreement in last 1 / 4 / 8 / 16 | Median left at capture | Captures with ≤20 left |
|---|---:|---|---:|---:|
| 153M | 400 | 0 / 233 / 367 / 476 | 52 | 34 |
| 174M | 423 | 0 / 265 / 430 / 514 | 53 | 18 |

| 174M outcome | Games | Games with disagreement | Disagreements | Steps |
|---|---:|---:|---:|---:|
| Clear | 4,464 | 4,426 | 62,436 | 2,217,684 |
| Capture | 533 | 533 | 7,192 | 168,482 |
| Timeout | 3 | 3 | 202 | 3,000 |

On 174M, the numbers of games cleared by 0/1/2/3/4/5 of the five policies
were 0/2/12/80/332/574. The archived 153M f1 rows, joined by training and
game seed, gave the following changes when enabling the simple escape filter.

| Unfiltered outcome | Filtered clear | Filtered capture | Filtered timeout |
|---|---:|---:|---:|
| Clear | 4,237 | 16 | 250 |
| Capture | 467 | 3 | 23 |
| Timeout | 2 | 0 | 2 |

Separate bundled seed-31 rerun on the same 153M range with planner `none`
gave 0 clears, 1,000 captures, 0 timeouts. Steps 12/13/14/15 accounted for
532/448/19/1 captures. Matched weights and seeds against archived
`bench-out/planner/arms/eval/E-31/merged.json` (verified-endgame, 999/0/1).

Reproduce with the saved Gate 1 artifacts. Use a fresh output directory
when repeating. Each JSON contains counts for one training seed.

```bash
set -eu
source scripts/lib/node22.sh
G=bench-out/indep/gate1
O=bench-out/review-20261217
mkdir -p "$O"
for s in 31 43 59 71 89; do
  for p in eval eval174; do
    opts=()
    if [[ $p == eval ]]; then opts=(captures-only); fi
    node ./node_modules/vite-node/dist/cli.mjs scripts/review-escape-replay.ts -- \
      "$G/f1-$s/policy-latest.json" "$G/$p/f1-$s/merged.json" "${opts[@]}" > "$O/$p-$s.json"
  done
done
scripts/planner-panel.sh "$O/bundled-none" policies/linear-endgame-seed31.json none 153000000 1000 2
```

## 2026-12-23 — Opponent replays and mechanics

[Review](CORE_REVIEW_2026-12-23.md) · master `e7f8755` plus review changes · Node 22.23.5.
Classic board, 290 collectibles, one Pac, two ghosts, full starts, default speeds and tile rules, 1,000-step cap. Frozen greedy policies, random ties from `gameSeed ^ 0xE0A1`, 100 shared development games 153000000–153000099 per row and opponent. The 3,600 outcomes reuse those 100 seeds.

| Classic control | Play set | Clears | Captures | Timeouts | Steps | Filter narrowed | Filter forced |
|---|---|---:|---:|---:|---:|---:|---:|
| All weights zero | none | 0 | 100 | 0 | 4,630 | 0 | 0 |
| All weights zero | verified-endgame | 0 | 4 | 96 | 99,168 | 52,189 | 43,156 |
| Bundle 31 | none | 0 | 100 | 0 | 1,253 | 0 | 0 |
| Bundle 31 | verified-endgame | 100 | 0 | 0 | 50,612 | 22,165 | 17,221 |

For the same bundle without filters, Heatmap had 3 clears and 97 captures, Hybrid had 100 captures. The ten Gate 1 policies were trained for 250k steps against Classic, default reward, alpha 0.02, gamma 0.997, target sync 2,000, n-step 1, clip 0, epsilon 0.30 × 0.9995 per episode with floor 0.05. No training or play filter. F0 uses nine features. F1 adds five search-derived inputs. Cells give clears / captures / timeouts.

| Policy | Classic | Heatmap | Hybrid |
|---|---:|---:|---:|
| F0-31 | 35 / 65 / 0 | 80 / 20 / 0 | 37 / 63 / 0 |
| F0-43 | 35 / 65 / 0 | 80 / 20 / 0 | 37 / 63 / 0 |
| F0-59 | 35 / 65 / 0 | 80 / 20 / 0 | 37 / 63 / 0 |
| F0-71 | 35 / 65 / 0 | 80 / 20 / 0 | 36 / 64 / 0 |
| F0-89 | 35 / 65 / 0 | 80 / 20 / 0 | 37 / 63 / 0 |
| F1-31 | 93 / 7 / 0 | 100 / 0 / 0 | 94 / 6 / 0 |
| F1-43 | 80 / 20 / 0 | 95 / 2 / 3 | 90 / 10 / 0 |
| F1-59 | 85 / 15 / 0 | 99 / 1 / 0 | 82 / 18 / 0 |
| F1-71 | 95 / 5 / 0 | 100 / 0 / 0 | 94 / 6 / 0 |
| F1-89 | 93 / 7 / 0 | 96 / 1 / 3 | 97 / 3 / 0 |

| F1 minus F0 | Gained clears | Lost clears | Difference, percentage points | Paired 95% interval |
|---|---:|---:|---:|---:|
| Classic | 286 | 15 | +54.2 | +44.4 to +63.6 |
| Heatmap | 95 | 5 | +18.0 | +10.6 to +26.0 |
| Hybrid | 290 | 17 | +54.6 | +44.6 to +64.4 |

For each opponent, sum the five paired clear-indicator differences per game seed. Draw 100 seed clusters with replacement from the sorted list using Python `random.Random(23).choices`, reinitializing per opponent. Divide each sum by five to obtain percentage points. Sort 10,000 estimates and take ranks 250 and 9,750 (one-based). Intervals condition on these policies and do not capture retraining variance or selection on this panel.

Reproduce from the repo root using the local Gate 1 archives. Without those archives, omit the ten paths to replay just the bundled policy. The original training commands are in [the independence plan](ML_INDEPENDENCE_PLAN.md).

```bash
source scripts/lib/node22.sh
out=$(mktemp -d)
node_modules/.bin/vite-node scripts/review-opponents.ts -- \
  bench-out/indep/gate1/f{0,1}-{31,43,59,71,89}/policy-latest.json > "$out/replays.jsonl"
node_modules/.bin/vite-node scripts/review-opponents.ts -- zero > "$out/zero.jsonl"
wc -l "$out"/*.jsonl
```

Local artifacts in `bench-out/review-20261223/` (ignored by Git) include 3,400 rows in `replays.jsonl`, 200 in `zero.jsonl`, `SHA256SUMS`, the 20k-step controller check in `compare.ts`, `compare.log` and `parity/`, and tabular merge/reload runs in `tabular/` and `reloaded/`. The seed-7 controller and bench matched nine weights, epsilon, 28 episode lengths and scores, 24 training wins and 5/5 assisted greedy wins at 1M (519.2 moves, 9,374.67 score). Smoke only. No tuning or default promotion.

## 2026-12-25 — Paired legacy and strict rule replays

Frozen Gate 1 F1 policies, Classic ghosts, all legal actions, 100 shared
development games per training seed (153000000–153000099). `planner-eval.ts`
uses ties from the game seed XOR `0xE0A1`. Cells give clears / captures /
timeouts. Reproduce by passing each policy under
`bench-out/indep/gate1/f1-<seed>/policy-latest.json` to
`vite-node scripts/planner-eval.ts -- OUT POLICY none 153000000 100`.
Add `--rules 2` for the strict run. Artifacts are in
`/tmp/pac-phase2-rules.hIgUQF/`.

| Training seed | Legacy v1 | Strict v2 |
|---|---:|---:|
| 31 | 93 / 7 / 0 | 90 / 10 / 0 |
| 43 | 80 / 20 / 0 | 87 / 12 / 1 |
| 59 | 85 / 15 / 0 | 83 / 17 / 0 |
| 71 | 95 / 5 / 0 | 98 / 2 / 0 |
| 89 | 93 / 7 / 0 | 94 / 6 / 0 |
| Total | 446 / 54 / 0 | 452 / 47 / 1 |

42 capture-to-clear, 36 clear-to-capture, one capture-to-timeout, and 421
unchanged outcomes. No strict capture in this panel had zero pellets
remaining. All 500 legacy F1 rows and 100 separate assisted bundled-policy
rows matched the core review archives on seed, outcome, steps and pellets
remaining. These are repeated development seeds and the combined rules change.

## 2026-12-29 — Independent play controls

Current main checkout e7f8755 with local changes. Arm A from the observation-reuse worktree, 250k steps, training seeds 31/43/59/71/89. All legal moves, no escape inputs. Same 100 development seeds starting at 153000000 and tie seed XOR 0xE0A1. Cells are clears/captures/timeouts. First four columns of results count 500 plays each. The deterministic local rule with seeded ties runs once per board (100). Pellet-only repeats the same rule across all five members.

| Opponent and rules | Learned | Ghost weights zero | Pellet only | Both pellet terms zero | Fixed local |
|---|---|---|---|---|---|
| Classic v1 | 163/337/0 | 0/500/0 | 0/500/0 | 3/496/1 | 35/65/0 |
| Classic v2 | 169/331/0 | 0/500/0 | 0/500/0 | 0/493/7 | 36/64/0 |
| Heatmap v1 | 357/143/0 | 15/485/0 | 15/485/0 | 3/59/438 | 80/20/0 |
| Heatmap v2 | 399/101/0 | 20/480/0 | 20/480/0 | 9/59/432 | 82/18/0 |
| Hybrid v1 | 163/337/0 | 0/500/0 | 0/500/0 | 0/493/7 | 37/63/0 |
| Hybrid v2 | 183/317/0 | 0/500/0 | 0/500/0 | 0/477/23 | 37/63/0 |

Classic learned clears by training seed were 29/35/35/29/35 under v1 and 30/36/36/31/36 under v2. Learned minus local differences by opponent (v1, v2) in points with paired 95% intervals were Classic −2.4 [−6.2, 1.4], −2.2 [−7.6, 3.0], Heatmap −8.6 [−12.6, −4.8], −2.2 [−5.6, 1.2], Hybrid −4.4 [−9.0, 0.4], −0.4 [−5.0, 4.4]. Average the five learned indicators per seed and subtract the local indicator. Resample 100 seed differences with replacement 10,000 times using Python random.Random(29).choices per comparison. Take ranks 250 and 9750 of their sums.

Run on Node 22.23.5 from the main checkout with the local archives available.

```bash
node_modules/.bin/vite-node scripts/review-natural.ts -- .claude/worktrees/observation-reuse/bench-out/arms-2b/250k
```

Local evidence under `bench-out/natural-20261229/` includes protocol.txt, rows.jsonl (first 12,000), controls.jsonl (repeat plus 600 local controls), summary.txt and full.log. The repeat matched every original row. Count those games once.

## 2026-12-29 — Fresh strict v2 baseline for independent play

Run scripts/overnight-bench.ts via vite-node with seed per row and
`rulesVersion=2 trainingSteps=250000 epsSteps=250000 epsEnd=0.07 eps=0.30 epsMin=0.05 splitStreams=1 trainActions=none playActions=none tdClip=0 evalPanels=153000000 evalEpisodes=200 evalEvery=999999 snapshotEvery=0`.
Two Classic ghosts, default rewards, nine inputs. Development panel 153000000–153000199.

| Seed | Random branch % | Single candidate | Clears | Captures | Timeouts |
|---|---:|---:|---:|---:|---:|
|31|15.8728|206|69|131|0|
|43|15.6692|206|69|131|0|
|59|15.8232|215|69|131|0|
|71|15.7632|210|69|131|0|
|89|15.7608|186|69|131|0|
|Fixed local rule|—|—|68|132|0|

Each learned policy gained three boards and lost two against the rule. Each had identical per-board outcome, length and pellets remaining to seed 31. Artifacts in bench-out/natural-strict-1798601633/full, with compare.ts and rows.jsonl in its parent.

## 2026-12-30 — Motion inputs under strict rules

Same flags as the preceding strict baseline plus motionFeatures=1. Three 50k screens (31, 43, 89) cleared 74, 72 and 73 games. Fresh 250k runs used the same five training seeds as A. Two Classic ghosts and 200 shared development games starting at 153000000. No action filter, corridor or escape graph, simulator labels or rollout during play. Nearest pellet BFS remains.

| Training seed | Motion clears | Captures | Timeouts | Gained vs A | Lost vs A |
|---|---:|---:|---:|---:|---:|
|31|67|133|0|29|31|
|43|70|130|0|29|28|
|59|68|132|0|30|31|
|71|67|133|0|30|32|
|89|69|131|0|28|28|

Frozen replay via scripts/eval-motion.ts followed by scripts/compare-motion.mjs on rows.jsonl. A and motion each use 5 × 200 rows, fixed uses 200. Motion 34.1%, A 34.5%, fixed 34.0%. Mean paired differences in points with 95% intervals from 20,000 game-cluster resamples conditional on members were −0.40 [−7.20, 6.30] vs A and +0.10 [−6.70, 7.00] vs fixed. See bench-out/motion-1798662819/{run.sh,50000,250000,rows.jsonl,results,probe.ts,probe-results} and bench-out/natural-strict-1798601633/full.

## 2026-12-30 — Strict 50k search-feature and clipping screen

Clean source `e906fbe`, Node 22.23.5, Linux x86-64. Classic ghosts, strict
v2, full boards, all legal train and play actions, 50,000 environment steps
and five matched training seeds. Each policy played games 153000000–153000199
with random ties from game seed XOR `0xE0A1`. All bench clear and capture
counts matched the subsequent frozen replays. Counts are clears / captures /
timeouts.

| Seed | A, nine features clip 0 | F, 14 features clip 0 | Fclip, 14 features clip 100 |
|---|---:|---:|---:|
| 31 | 69/131/0 | 172/28/0 | 126/42/32 |
| 43 | 69/131/0 | 184/16/0 | 178/21/1 |
| 59 | 80/120/0 | 170/30/0 | 180/20/0 |
| 71 | 69/131/0 | 180/19/1 | 166/34/0 |
| 89 | 69/131/0 | 161/39/0 | 179/21/0 |
| Total | 356/644/0 | 867/132/1 | 829/138/33 |

The fixed local rule cleared 68/200, and uniform and pellet-only both
cleared 0/200. A led the fixed rule by 1.6 points (paired 95% interval
−0.9 to +4.0). F gained 561 and lost 50 clears versus A (+51.1 points,
paired 95% interval +44.6 to +57.4). Fclip gained 101 and lost 139 versus F
(−3.8 points, interval −6.7 to −0.8). Intervals use 10,000 game-cluster
bootstrap resamples conditional on these policies. Median pellets remaining
at capture were 82 for A and 53 for both F arms. Every run requested 26.029%
exploration. Observed random branches ranged from 25.786% to 26.312%.

`bench-out/phase3-20261230-screen/` contains the preregistered hypothesis,
exact flags, logs, checkpoints, manifests, per-game rows, controls, and
`report.py`. Reproduce via `vite-node scripts/overnight-bench.ts` with the
recorded flags and via `scripts/planner-eval.ts` with `none` on the resulting
policies. F and Fclip use search-derived observations. The games are from the
shared development panel.

## 2026-12-31 — Reward-only neural motion experiment

[Checkpoints and replay](experiments/neural-20261230/README.md). Run on Dec 30, Node 22.23.5, five concurrent CPU processes, working tree at e906fbe with local motion changes. Strict v2 Classic, two ghosts, 1,000-step cap, all legal moves, same rewards as motion with a uniform 0.01 multiplier. Each seed ran 250k steps, ε from 0.30 to 0.07 exponentially, floor 0.05. Seed s drives exploration and the first episode. Further episode draws use s XOR 0x5eed. Initialization uses s XOR 0x12345, replay s XOR 0xbadc0de and evaluation ties game seed XOR 0xe0a1. Shared 15→32 ReLU→1 DQN, γ 0.997, Adam 0.001, squared TD error, uniform replay of 16,384 transitions, batch 8 every 4 steps from step 512, hard target sync every 2,000 environment steps.

| Seed | Clears | Captures | Timeouts | Clear rate |
|---|---:|---:|---:|---:|
|31|70|130|0|35.0%|
|43|1|188|11|0.5%|
|59|0|185|15|0%|
|71|0|194|6|0%|
|89|1|190|9|0.5%|
|Total|72|887|41|7.2%|

Frozen checkpoints on 153000000–153000199. Paired changes in points with 95% game-cluster bootstrap intervals (20,000 draws conditional on the five members) were −27.30 [−33.80, −21.00] vs A, −26.90 [−32.30, −21.60] vs linear motion, and −26.80 [−33.30, −20.50] vs fixed. Versus motion, 33 gained and 302 lost. Local raw evidence in bench-out/neural-1798663480/{protocol.txt,source.tgz,run.sh,neural-*/rows.jsonl,report,probe.ts,probe.jsonl}, references in bench-out/motion-1798662819/rows.jsonl.

## 2026-12-31 — Neural motion checkpoint replay

Replayed the 25 saved checkpoints at five intervals on the same 200 strict v2
Classic development boards per seed with greedy legal moves and the original
tie RNG. Each seed's 50k checkpoint was its baseline. Reversals count changes
to the opposite action. Stalls count decisions at least 32 steps after the
last pellet pickup. Both rates use all decisions as the denominator.

| Training steps | Clears | Captures | Timeouts | Decisions | Reversals | Stall decisions | Median pellets left |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 50,000 | 231 | 754 | 15 | 357,006 | 26,350 (7.38%) | 39,022 (10.93%) | 42 |
| 100,000 | 107 | 871 | 22 | 353,443 | 39,050 (11.05%) | 63,335 (17.92%) | 80.5 |
| 150,000 | 17 | 949 | 34 | 387,029 | 56,149 (14.51%) | 98,056 (25.34%) | 87 |
| 200,000 | 82 | 896 | 22 | 381,575 | 48,778 (12.78%) | 77,683 (20.36%) | 71 |
| 250,000 | 72 | 887 | 41 | 407,482 | 58,317 (14.31%) | 90,449 (22.20%) | 65 |

| Seed | Clears at 50k / 100k / 150k / 200k / 250k | Reversal change, 50k → 250k (pp) | Stall change, 50k → 250k (pp) |
|---:|:---|---:|---:|
| 31 | 45 / 62 / 1 / 70 / 70 | +0.53 | +0.40 |
| 43 | 20 / 1 / 2 / 2 / 1 | +12.88 | +6.09 |
| 59 | 70 / 42 / 0 / 0 / 0 | +8.19 | +27.74 |
| 71 | 85 / 0 / 0 / 0 / 0 | +11.39 | +23.04 |
| 89 | 11 / 2 / 14 / 10 / 1 | +2.16 | +0.44 |

The archived final outcomes matched byte for byte. The final first-20-board
subset also matched all three diagnostic counts from the original probe.
Local raw evidence, model hashes, commands and the analysis script are under
`bench-out/neural-intervals-20261231/`. The development games were already
used for comparisons. These are observed trajectories, so rates can change as
policies visit different states and play games of different lengths.

## 2026-12-24 — Phase 2B: vote and arms A-F

Revision `d525ea2` plus the phase 2B changes, Node 22.23.5, Classic, two ghosts,
1,000 steps. Greedy play, 1,000 games per training seed. Cells are
clears/captures/timeouts. Arms are defined in the journal entry of this date.

Vote of the five Gate 1 f1 policies (equal votes go to the earliest member):

| Policy | 153M none | 174M none | 153M verified-endgame | 174M verified-endgame |
|---|---:|---:|---:|---:|
| Vote | 909/91/0 | 909/91/0 | 997/2/1 | 995/0/5 |
| Seed 71 (chosen on 153M) | 951/45/4 | 949/49/2 | - | 997/0/3 |

Vote against each member on 174M, points: 31 -1.1, 43 +6.8, 59 +8.2, 71 -4.0, 89 -1.8.

Arms, 250,000 steps, 153M:

| Arm | Play filter | 31 | 43 | 59 | 71 | 89 |
|---|---|---:|---:|---:|---:|---:|
| A | none | 309/691/0 | 350/650/0 | 350/650/0 | 310/690/0 | 350/650/0 |
| B | none | 907/87/6 | 511/442/47 | 422/578/0 | 904/93/3 | 880/120/0 |
| C | none | 921/78/1 | 959/41/0 | 971/27/2 | 905/95/0 | 918/82/0 |
| D | none | 911/89/0 | 913/83/4 | 894/106/0 | 910/88/2 | 911/83/6 |
| E | none | 985/10/5 | 992/6/2 | 989/10/1 | 989/7/4 | 989/9/2 |
| F | none | 0/1000/0 | 0/1000/0 | 0/1000/0 | 0/1000/0 | 0/1000/0 |
| A | verified-endgame | 994/3/3 | 999/1/0 | 999/1/0 | 994/3/3 | 999/1/0 |
| B | verified-endgame | 989/5/6 | 992/1/7 | 990/4/6 | 997/1/2 | 995/1/4 |
| C | verified-endgame | 998/0/2 | 999/0/1 | 995/3/2 | 995/3/2 | 995/3/2 |
| D | verified-endgame | 999/1/0 | 998/2/0 | 996/4/0 | 1000/0/0 | 996/1/3 |
| E | verified-endgame | 992/4/4 | 995/4/1 | 994/6/0 | 996/3/1 | 993/5/2 |
| F | verified-endgame | 998/0/2 | 998/0/2 | 998/0/2 | 998/0/2 | 998/0/2 |
| A | escape | 955/7/38 | 992/1/7 | 992/1/7 | 934/7/59 | 992/1/7 |
| B | escape | 897/11/92 | 761/6/233 | 858/11/131 | 922/2/76 | 993/3/4 |
| C | escape | 986/5/9 | 984/1/15 | 990/4/6 | 966/6/28 | 966/6/28 |
| D | escape | 952/2/46 | 910/6/84 | 988/8/4 | 911/6/83 | 900/4/96 |
| E | escape | 985/10/5 | 992/6/2 | 989/10/1 | 989/7/4 | 989/9/2 |
| F | escape | 985/5/10 | 985/5/10 | 985/5/10 | 985/5/10 | 985/5/10 |

Screen, 50,000 steps, seeds 31/43/89, first 200 games, totals of 600:

| Arm | none | verified-endgame | escape |
|---|---:|---:|---:|
| A | 211/389/0 | 600/0/0 | 594/0/6 |
| B | 346/180/74 | 595/2/3 | 411/1/188 |
| C | 544/56/0 | 600/0/0 | 599/0/1 |
| D | 556/40/4 | 598/1/1 | 551/2/47 |
| E | 595/1/4 | 598/1/1 | 595/1/4 |
| F | 0/600/0 | 598/0/2 | 589/2/9 |

Training cost and exploration. CPU is the median of four alternating
100,000-step runs, seed 31. Fractions are of all 250,000-step decisions, five seeds;
the requested random fraction was 0.158 for every arm.

| Arm | Steps per CPU s | Random with a choice | One allowed move | Episodes | Training clears |
|---|---:|---:|---:|---:|---:|
| A | 40,005 | 0.158 | 0.001 | 21,559 | 12 |
| B | 21,464 | 0.158 | 0.001 | 16,329 | 79 |
| C | 35,695 | 0.158 | 0.001 | 15,125 | 85 |
| D | 21,301 | 0.158 | 0.001 | 16,181 | 57 |
| E | 19,774 | 0.103 | 0.351 | 2,212 | 2,177 |
| F | 31,932 | 0.102 | 0.355 | 2,194 | 2,156 |

Browser time per action choice, microseconds, seed-31 policies on E's states, no
filter, three rounds of four games, 64 copies per timing, load average about 12:

| Arm | Mean | p50 | p95 |
|---|---:|---:|---:|
| A | 6.5-7.0 | 3.1 | 25.0-26.6 |
| B | 14.7-15.5 | 10.9 | 37.5-42.2 |
| C | 8.4-8.8 | 6.2 | 26.6-28.1 |
| E | 14.7-15.2 | 10.9 | 37.5-40.6 |
| F | 6.4-6.8 | 3.1 | 25.0-26.6 |

With the verified-endgame filter, p95 was 0.55-0.60 ms for C and 0.60-0.65 ms for
B: route search dominates.

```bash
scripts/arms-2b.sh screen bench-out/arms-2b
scripts/arms-2b.sh full bench-out/arms-2b
```

## 2026-12-25 — Phase 2B: arm G (depth only, endgame training filter, clip 100)

Revision `f7aa0f3` plus the arm G line in `scripts/arms-2b.sh`. Setup and cells as
in the 2026-12-24 entry: 250,000 steps, 153M, clears/captures/timeouts.

| Arm | Play filter | 31 | 43 | 59 | 71 | 89 |
|---|---|---:|---:|---:|---:|---:|
| G | none | 989/3/8 | 992/4/4 | 991/3/6 | 984/7/9 | 985/9/6 |
| G | verified-endgame | 998/1/1 | 998/0/2 | 998/0/2 | 998/0/2 | 998/0/2 |
| G | escape | 982/6/12 | 985/5/10 | 985/5/10 | 984/5/11 | 985/5/10 |

Behind each filter, two of G's five policies play identically.

Exploration, all 250,000-step decisions: random with a choice 0.102, one allowed
move 0.356, 2,190 episodes, 2,159 training clears.

Training cost, seed 31, median of four alternating 100,000-step runs, steps per CPU
second: B 28,218, C 44,106, E 24,588, G 34,933. Compare these only with each other;
the 2026-12-24 figures were taken under a different load.

```bash
scripts/arms-2b.sh full bench-out/arms-2b
```

## 2026-12-29 — Phase 3 cost pilot (risk labels)

Revision `9b86d88` plus the collector. Policies `bench-out/arms-2b/250k/{B,G}-*`, 100
shared games from 181000000, no play filter, 16-step horizon, up to four decisions of
each kind per game. Risk figures: futures 32–63 of 64. "Avoidable" means the move
chosen on futures 0–31 cuts capture risk by at least 25 points; 95% intervals resample games.

| Arm | Kind | Decisions | Labelled | Risk at 4 / 8 / 16 steps | Avoidable | Mean cut: 8 futures / 32 / longest escape |
|---|---|---:|---:|---|---|---|
| B | risky | 9,333 | 1,982 | 0.55 / 2.59 / 5.02% | 4.57% (3.43–5.84) | 3.14 / 3.35 / 1.99 |
| B | stall | 20,542 | 1,150 | 0.13 / 0.32 / 0.70% | 0.51% (0.03–1.51) | 0.14 / 0.24 / 0.00 |
| B | junction | 42,470 | 2,000 | 0.03 / 0.14 / 0.43% | 0.54% (0.26–0.86) | 0.28 / 0.30 / 0.00 |
| B | ordinary | 162,351 | 2,000 | 0.09 / 0.27 / 0.57% | 0.27% (0.08–0.51) | 0.17 / 0.18 / 0.00 |
| B | all, weighted | 234,696 | 7,132 | 0.10 / 0.35 / 0.73% | 0.51% (0.32–0.75) | 0.30 / 0.33 / 0.08 |
| G | risky | 404 | 391 | 1.24 / 1.24 / 1.46% | 1.49% (0.00–3.89) | 1.36 / 1.36 / 1.36 |
| G | all, weighted | 254,243 | 5,922 | 0.01 / 0.01 / 0.05% | 0.01% (0.00–0.03) | 0.01 / 0.01 / 0.00 |

```bash
source scripts/lib/node22.sh
mkdir -p bench-out/risk-pilot/f8 bench-out/risk-pilot/f64
for n in 8 64; do for p in {B,G}-{31,43,59,71,89}; do
  node node_modules/vite-node/dist/cli.mjs scripts/collect-risk-data.ts -- \
    bench-out/arms-2b/250k/$p/policy-latest.json bench-out/risk-pilot/f$n/$p.jsonl 181000000 100 $n 4
done; done
python3 scripts/risk-pilot-report.py bench-out/risk-pilot
```

## 2026-12-29 — B playing from its own risk labels (upper bound for phase 3)

Revision `7a3926c` plus `scripts/risk-label-play.ts`. 100 shared games from 182000000,
eight futures of 16 steps, no other play filter. Clears/captures/timeouts per seed:

| Mode | 31 | 43 | 59 | 71 | 89 |
|---|---:|---:|---:|---:|---:|
| none | 93/7/0 | 49/41/10 | 42/58/0 | 96/4/0 | 87/13/0 |
| escape | 88/2/10 | 79/0/21 | 89/2/9 | 93/0/7 | 99/0/1 |
| lowest | 98/2/0 | 88/2/10 | 98/2/0 | 99/0/1 | 100/0/0 |
| margin | 99/1/0 | 81/2/17 | 97/3/0 | 99/1/0 | 99/1/0 |
| random | 91/9/0 | 34/63/3 | 26/74/0 | 93/7/0 | 89/11/0 |

Random rates per seed: 0.0732%, 0.4602%, 0.6203%, 0.0543%, 0.1048%. Label play cost about
7 s per game with 12 jobs on a busy machine; the whole run took 118 CPU minutes.

```bash
source scripts/lib/node22.sh
# MODE: none, escape, lowest, margin, or random followed by the rate above
node node_modules/vite-node/dist/cli.mjs scripts/risk-label-play.ts -- \
  bench-out/arms-2b/250k/B-31/policy-latest.json bench-out/risk-play/B-31-MODE-182000000.json 182000000 100 MODE
python3 scripts/risk-play-report.py bench-out/risk-play
```

## 2026-12-29 — A playing from its own risk labels, with G alone as reference

Same script, settings and games as the B entry above. Clears/captures/timeouts:

| Policy and mode | 31 | 43 | 59 | 71 | 89 |
|---|---:|---:|---:|---:|---:|
| A none | 32/68/0 | 33/67/0 | 33/67/0 | 34/66/0 | 33/67/0 |
| A escape | 97/0/3 | 98/0/2 | 98/0/2 | 91/1/8 | 98/0/2 |
| A lowest | 98/2/0 | 98/2/0 | 98/2/0 | 98/2/0 | 98/2/0 |
| A margin | 95/5/0 | 95/5/0 | 95/5/0 | 95/5/0 | 95/5/0 |
| A random | 13/87/0 | 17/83/0 | 17/83/0 | 12/88/0 | 17/83/0 |
| G none | 99/1/0 | 99/1/0 | 100/0/0 | 100/0/0 | 99/1/0 |

Random rates: 1.2242%, 1.1692%, 1.1692%, 1.2434%, 1.1692%. A's seeds 43, 59 and 89 share
a rate; the five A policies play three different ways. Label play cost 1.8 s per game
with ten jobs; the main batch took 3m13s and 35 CPU minutes. Data: `bench-out/risk-play-a/`.

## 2026-12-29 — Risk dataset on arm A (phase 3)

A policies 31, 43, 71; games 183000000–183000999; eight futures of 16 steps; up to 20
decisions of each kind per game. Checked by `scripts/risk-data-check.py`.

| Source, split | Games | Clears / captures | States | 2+ fewer captures possible |
|---|---:|---:|---:|---:|
| own, training | 1,800 | 545 / 1,255 | 100,581 | 5,351 |
| own, calibration | 600 | 164 / 436 | 33,661 | 1,888 |
| own, development | 600 | 193 / 407 | 33,737 | 1,680 |
| guided, training | 1,800 | 1,726 / 74 | 116,606 | 1,741 |
| guided, calibration | 600 | 578 / 22 | 38,273 | 657 |
| guided, development | 600 | 581 / 19 | 38,262 | 591 |

```bash
source scripts/lib/node22.sh
# add "guided" as the last argument for guided games; 100 games per file
node node_modules/vite-node/dist/cli.mjs scripts/collect-risk-data.ts -- \
  bench-out/arms-2b/250k/A-31/policy-latest.json bench-out/risk-data-a/A-31-own-183000000.jsonl 183000000 100 8 20
python3 scripts/risk-data-check.py bench-out/risk-data-a 183000000 1000
```

## 2026-12-29 — Confirmation of arm G against the default (184000000–184004999)

Clears / captures / timeouts per training seed, 5,000 games each. The panel is now opened.

| Player | 31 | 43 | 59 | 71 | 89 |
|---|---:|---:|---:|---:|---:|
| Default, verified-endgame | 4979/13/8 | 4979/13/8 | 4979/13/8 | 4985/11/4 | 4967/16/17 |
| G, verified-endgame | 4976/19/5 | 4981/15/4 | 4981/15/4 | 4981/15/4 | 4981/15/4 |
| Default + depth, verified-endgame | 4981/15/4 | 4977/18/5 | 4977/18/5 | 4974/21/5 | 4977/18/5 |
| G, no filter | 4933/37/30 | 4929/36/35 | 4937/32/31 | 4931/35/34 | 4932/33/35 |
| Default + depth, no filter | 4944/25/31 | 4919/51/30 | 4928/44/28 | 4927/37/36 | 4917/54/29 |

Paired games won / lost against the default: G 84/73, default + depth 99/102, G without a
filter 93/320, default + depth without a filter 99/353. With the filter, 58 distinct games
were lost by at least one default policy (37 by one, 10 by three, 11 by four, none by all
five) and 41 by at least one G policy (22 by one, 17 by four, 2 by all five).

Browser move choice, seed-31 policies. Each row is one run in which the named policy drives
and all three are timed on its states. Mean/p50/p95/p99/max.

| Filter | Driver | Default | G | Default + depth |
|---|---|---:|---:|---:|
| verified-endgame, µs | Default | 155/0/500/2800/5000 | 164/50/500/2800/4500 | 157/50/500/2800/3950 |
| verified-endgame, µs | G | 150/0/450/2700/4100 | 144/50/450/2500/4250 | 152/50/450/2750/4700 |
| verified-endgame, µs | Default + depth | 141/0/450/2650/4700 | 144/50/450/2750/4550 | 142/50/500/2600/4350 |
| none, µs | Default + depth | 4.7/3.1/17.2/37.5/56.3 | 6.1/4.7/18.8/40.6/59.4 | 6.1/4.7/18.8/39.1/59.4 |
| none, µs | G | 6.3/3.1/31.3/57.8/65.6 | 7.6/4.7/32.8/59.4/67.2 | 7.6/4.7/32.8/59.4/67.2 |
| none, µs | Default + depth | 4.6/3.1/15.6/51.6/70.3 | 6.0/3.1/17.2/54.7/71.9 | 6.1/3.1/18.7/54.7/71.9 |

```bash
source scripts/lib/node22.sh
# escapeFeatures=0 for the default, depth for default + depth
node node_modules/vite-node/dist/cli.mjs scripts/overnight-bench.ts -- escapeFeatures=depth seed=31 \
  trainingSteps=250000 evalEvery=0 snapshotEvery=0 outDir=bench-out/confirm-184/run/depth-31
scripts/planner-panel.sh bench-out/confirm-184/eval/depth-ve-31 \
  bench-out/confirm-184/run/depth-31/policy-latest.json verified-endgame 184000000 5000 5
```

## 2026-12-29 — Filter losses and the ghost-door pocket (opened panel 184000000–184004999)

Default policies, clears / captures / timeouts per training seed, 5,000 games each, verified-endgame.

| Maze | 31 | 43 | 59 | 71 | 89 | Won / lost |
|---|---:|---:|---:|---:|---:|---:|
| Current | 4979/13/8 | 4979/13/8 | 4979/13/8 | 4985/11/4 | 4967/16/17 | |
| Pocket closed | 4983/17/0 | 4983/17/0 | 4983/17/0 | 4985/15/0 | 4969/31/0 | 111/97 |

Stall delay on the same 25,000 games with the endgame filter, paired against delay 40.

| Delay | Clears / captures / timeouts | Won / lost |
|---:|---:|---:|
| 8 | 24,836 / 118 / 46 | 114 / 97 |
| 15 | 24,813 / 118 / 69 | 78 / 84 |
| 25 | 24,819 / 121 / 60 | 39 / 39 |
| 40 (current) | 24,819 / 136 / 45 | |

Verified-endgame variants on the 111 lost games only (66 captures, 45 timeouts). These counts
ignore new losses, so do not use them to choose a setting.

| Variant | Captures saved | Timeouts saved |
|---|---:|---:|
| 8 samples | 6 | 0 |
| Budget 1000 | 0 | 0 |
| Depth 24 | 5 | 0 |
| Depth 24, 8 samples | 11 | 0 |
| Radius 10 | 0 | 0 |
| Stall delay 15 | 15 | 31 |
| Stall delay 80 | 8 | 7 |

Artifacts: `bench-out/filter-losses/` (`door/closed.ts` patches the maze in memory,
`door/sum.py` prints the paired totals, `trace/loop.ts` counts door loops).

```bash
source scripts/lib/node22.sh
node node_modules/vite-node/dist/cli.mjs scripts/filter-loss-trace.ts -- \
  bench-out/confirm-184/run/default-89/policy-latest.json bench-out/confirm-184/eval/default-ve-89/merged.json
```

## 2026-12-30 — Default recipe retrained on the closed maze (185000000–185004999)

*Later the same day the closed maze became the classic maze. `closed.ts` patches the old
board, so the commands below need commit `1ec371c`. On the new board the ordinary scripts
give the same policies and games without it.*

Clears / captures / timeouts per training seed, 5,000 games each, verified-endgame. The panel
is now opened.

| Arm | 31 | 43 | 59 | 71 | 89 | Distinct games lost |
|---|---:|---:|---:|---:|---:|---:|
| Current | 4980/13/7 | 4980/13/7 | 4980/13/7 | 4975/13/12 | 4968/22/10 | 64 |
| Old player, closed maze | 4982/18/0 | 4982/18/0 | 4982/18/0 | 4982/18/0 | 4964/36/0 | 59 |
| Retrained | 4980/20/0 | 4982/18/0 | 4974/26/0 | 4980/20/0 | 4982/18/0 | 47 |

Paired games won / lost: retrained against current 112/97, retrained against old player on
the closed maze 68/62, old player on the closed maze against current 110/101.

`closed.ts` changes tiles (13,12) and (14,12) in memory, then runs the named script.

```bash
source scripts/lib/node22.sh
CLOSED_SCRIPT=overnight-bench node node_modules/vite-node/dist/cli.mjs bench-out/closed-185/closed.ts -- \
  seed=31 trainingSteps=250000 evalEvery=0 snapshotEvery=0 outDir=bench-out/closed-185/run/31
bench-out/closed-185/eval.sh retrained 31 0   # arm, training seed, 250-game shard 0-19
```

## 2026-12-31 — Matched junctions and neural learning rate on closed Classic

[Final checkpoints and commands](experiments/neural-stability/README.md).
Fresh training on the closed board, strict v2, two Classic ghosts, all legal
actions, no escape search. Seeds 31/43/59/71/89, 250k steps each. Same settings
as Dec 30 with only Adam rate varied between networks. Same 200 open development
games from 153000000. Final results are clears/captures/timeouts.

| Seed | Original .001 | Reduced .00025 | Linear motion | Reduced gained/lost vs linear |
|---|---|---|---|---|
|31|0/188/12|97/103/0|77/123/0|56/36|
|43|0/194/6|80/120/0|79/121/0|45/44|
|59|0/192/8|83/117/0|82/118/0|43/42|
|71|2/190/8|42/156/2|82/118/0|25/65|
|89|86/114/0|85/115/0|79/121/0|36/30|
|Total|88/878/34|387/611/2|399/601/0|205/217|

Paired 95% percentile intervals with 20,000 game-cluster draws, conditional on these
members. Reduced vs original +29.90 points [26.20, 33.60] with 341 gains and 42
losses. Reduced vs linear −1.20 [−7.50, 5.20]. Final on-policy reversals fell
from 78,645/411,191 to 30,668/356,654 and decisions at least 32 steps since
pellet collection fell from 89,256 to 21,331.

Original rate. Independent greedy clears at 50k and 100k, followed by statistics
from the same junction visits on the 50k trajectory. Margin is mean Q(reverse)
minus best non-reverse Q in network units. Displaced means a strictly better
move than the 50k choice under the 100k network.

|Seed|Clears 50k→100k|Visits|Strict reverse % 50k→100k|Mean margin 50k→100k|Displaced %|
|---|---|---:|---|---|---:|
|31|57→1|14826|1.17→1.44|−0.873→−1.271|6.80|
|43|23→7|23580|0.99→1.41|−0.525→−0.841|2.55|
|59|98→1|15363|0.57→0.97|−0.565→−0.900|3.82|
|71|94→0|14572|0.49→0.88|−0.491→−0.897|5.02|
|89|6→4|20776|1.92→2.00|−0.615→−1.046|2.60|

## 2027-01-01 — Initial weights, stalls and neural consistency

[Models, commands and controls](experiments/motion-consistency/README.md).
Strict closed Classic, two ghosts, 250k training steps, same streams and
hyperparameters as the December 31 slower network unless varied below.
No action filters. First 200 games from 153000000 for development. Entries
are clears. EMA averages parameters only for scoring. All arms other than
the neutral start retained random initial output weights.

|Member|Linear|Previous neural|EMA|Discount .95|Neutral|
|---|---:|---:|---:|---:|---:|
|31|77|97|93|74|73|
|43|79|80|80|87|94|
|59|82|83|72|87|71|
|71|82|42|35|32|82|
|89|79|85|68|98|85|
|Total|399|387|348|378|405|
|Captures|601|611|652|622|595|
|Timeouts|0|2|0|0|0|

Against previous neural, mean paired changes in points with 95% intervals
were −3.90 [−6.90, −0.90] for EMA, −0.90 [−5.70, 3.80] for the shorter
horizon and +1.80 [−1.90, 5.60] for neutral. Seed 71 lost 65 boards and
gained 25 against linear under the old neural policy. At the first different
move the neural policy reversed in a corridor on 4 losses and 1 gain,
and at a junction on 19 losses and 7 gains. Other seeds combined had corridor
reversals on 22 of 152 losses and 48 of 180 gains. Full replay for seed 71
showed 10,118 corridor reversals and 7,211 junction reversals against 1,846
and 57 for linear. Stalled decisions fell from 18,478 to 1,283 under neutral.

|Initialization exchange partner|71 using partner|Partner using 71|
|---|---:|---:|
|31|87|69|
|43|86|12|
|59|87|81|
|89|92|76|

Frozen confirmation on 721000000 through 721000499, 500 shared games.
The same training members were retained. Only the neutral candidate advanced.

|Member|Previous neural|Neutral|Linear|Neutral gained/lost vs previous|
|---|---:|---:|---:|---|
|31|211|178|200|85/118|
|43|194|239|198|108/63|
|59|203|189|201|97/111|
|71|109|212|189|155/52|
|89|196|231|189|129/94|
|Total|913|1049|977|574/438|
|Captures|1585|1451|1523| |
|Timeouts|2|0|0| |

Neutral gained 5.44 points [3.00, 7.88] against previous neural and
2.88 [−1.44, 7.12] against linear. Intervals resample entire game
clusters 20,000 times with RNG seed 0x15300000, conditional on five members.

## 2027-01-01 — Independent neural initialization validation

500 frozen full boards per training seed and arm, starting at game seed
836000000. Counts are clears / captures / timeouts.
[Protocol and per-game archive](experiments/motion-validation/README.md).

| Training seed | Neutral neural | Random neural | Linear motion |
| ---: | ---: | ---: | ---: |
| 103 | 191 / 309 / 0 | 216 / 284 / 0 | 204 / 296 / 0 |
| 107 | 232 / 268 / 0 | 248 / 252 / 0 | 201 / 299 / 0 |
| 109 | 26 / 469 / 5 | 215 / 285 / 0 | 190 / 310 / 0 |
| 113 | 209 / 291 / 0 | 230 / 270 / 0 | 181 / 319 / 0 |
| 127 | 191 / 309 / 0 | 203 / 297 / 0 | 207 / 293 / 0 |
| 131 | 241 / 259 / 0 | 190 / 310 / 0 | 194 / 306 / 0 |
| 137 | 178 / 322 / 0 | 207 / 293 / 0 | 201 / 299 / 0 |
| 139 | 192 / 308 / 0 | 225 / 275 / 0 | 197 / 303 / 0 |
| 149 | 219 / 281 / 0 | 266 / 234 / 0 | 191 / 309 / 0 |
| 151 | 215 / 285 / 0 | 173 / 327 / 0 | 201 / 299 / 0 |
| Total | 1894 / 3101 / 5 | 2173 / 2827 / 0 | 1967 / 3033 / 0 |

## 2027-01-01 — Motion and neural policies replayed on the closed Classic board

Frozen policies trained on the open-doorway board, games 153000000–153000199, strict v2,
two ghosts, no filter, Node 22.23.5, `a3b9c3f` plus the `transfer` option of
`eval-motion.ts`. Counts are clears / captures / timeouts.

| Player | Games | Open doorway | Closed doorway | Change in clears, points [95% interval] |
|---|---:|---:|---:|---:|
|A (linear)|1,000|345 / 655 / 0|420 / 580 / 0|+7.50 [−2.50, 17.50]|
|Linear motion|1,000|341 / 659 / 0|403 / 597 / 0|+6.20 [−1.80, 14.00]|
|Neural motion|1,000|72 / 887 / 41|93 / 878 / 29|+2.10 [0.10, 4.00]|
|Fixed weights|200|68 / 132 / 0|85 / 115 / 0|+8.50 [−1.00, 18.00]|

On the closed board, paired: neural −32.70 [−39.30, −26.30] vs A, −31.00 [−36.70, −25.60]
vs motion and −33.20 [−39.70, −26.70] vs fixed; motion −1.70 [−8.70, 5.30] vs A and
−2.20 [−9.40, 5.00] vs fixed. Intervals resample the 200 games and hold the five members
fixed. All five A members scored 84/200.

```bash
O=bench-out/closed-motion-20270101; A=bench-out/natural-strict-1798601633/full
node node_modules/vite-node/dist/cli.mjs scripts/eval-motion.ts -- \
  $A bench-out/motion-1798662819/250000 153000000 200 --transfer > $O/linear.jsonl
# neural rows: the loop in experiments/neural-20261230/README.md with out=$O
node scripts/compare-motion.mjs $O/linear.jsonl $O/neural-*/rows.jsonl
```
