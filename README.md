# 👾 AI Pac-Man Lab

Browser-based Pac-Man + in-browser Q-learning training lab. No backend, no
build-time dependencies beyond Node 22.12+ (pinned in `.nvmrc`).

Engineering decisions, failed experiments, and lessons learned are recorded in
[`ENGINEERING_JOURNAL.md`](ENGINEERING_JOURNAL.md). Detailed metrics remain in
[`test_history.md`](test_history.md), with current priorities in
[`ROADMAP.md`](ROADMAP.md).

## Clear a full board

Choose **Linear FA** and **AI watch · current agent** with the default
two-ghost Classic settings. Click **Load** and select
[`linear-endgame-seed31.json`](policies/linear-endgame-seed31.json). The
status line should read **Route guard active (train endgame, play
verified-endgame)**. The most recent game result stays on screen as the
next game starts. **Evaluate 50 full-board games** reports greedy clears,
captures and timeouts separately from exploratory training wins.

The learner ranks moves, but a hand-written route planner chooses which
moves it may rank. **Without the planner the same weights clear 0 of 1,000
games.** The planner has three layers:

1. **Escape guard.** It estimates ghost arrival times. It keeps the moves
   with the longest escape path, capped at 18 moves in chase and six in
   scatter.
2. **Endgame routing.** After 40 ticks without a pellet, it follows the
   shortest ghost-safe path to the nearest reachable pellet.
3. **Verified play** (greedy play only). When a ghost is within six tiles or
   the guard reports danger, it samples two possible ghost futures for each
   candidate move. It never reads the game's own random stream.

Training uses layers 1–2, and play adds layer 3. The bundled weights were
trained from zero for 250,000 steps. Five training seeds with this recipe
cleared 4,985 of 5,000 games on an untouched panel. That is 99.7%, short of
the 99.9% target. The old escape-only recipe cleared 4,917. Browser decision
time was p95 0.7 ms and p99 1.8 ms. The slowest single decision took 16.7 ms.

On 2026-12-30 the two tiles in the Classic ghost-house doorway were closed, as
in the arcade maze. Earlier scores, including those above, are from the old
board. On the new one the bundled weights cleared 4,982 of 5,000 games, with no
timeouts. Training from scratch now gives slightly different weights.

[`linear-route-seed7.json`](policies/linear-route-seed7.json) is the earlier
escape-only baseline. It still loads with its original planner. Older
unguarded policies keep their original action set. Changes to the maze or
dynamics can turn the guard off. Use **Reset Q** to start fresh after
changing settings.

To train from scratch, use **Runtime → Max** and start **Training**. Or run
the following with Node 22 and a new output directory.

```bash
node ./node_modules/vite-node/dist/cli.mjs scripts/overnight-bench.ts -- \
  seed=31 trainingSteps=250000 evalEvery=0 snapshotEvery=0 \
  outDir=bench-out/endgame-reproduction
```

There are two ways to train further:

- **Resume** (`resume=<outDir>`) continues a stopped run exactly, in the same
  directory. The result matches a run that never stopped. After Ctrl-C it picks
  up where it stopped; after a crash, at the last snapshot (`snapshotEvery=0`
  takes none). Step, episode and
  time limits count from the start of the run, so raise the one that ended it:
  `resume=bench-out/endgame-reproduction trainingSteps=500000`. Training
  settings cannot change.
- **Warm start** (`loadPolicy=<policy.json>`) begins a new run from saved
  weights, with fresh exploration, random numbers and counters. Use it to change
  settings. In the app, **Load** and starting again after **Pause** also begin a
  new game from the learned weights.

Evaluate a saved policy on 1,000 fresh games with the following command. Its
final argument is the shard count.

```bash
scripts/planner-panel.sh bench-out/my-eval \
  bench-out/endgame-reproduction/policy-latest.json verified-endgame 171000000 1000 8
```

Options:

- `trainActions=<none|escape|verified|endgame|verified-endgame>` sets the
  candidate actions for training (exploration and the Bellman target).
  `none` means every legal move.
- `playActions=<same|none|planner>` sets the candidate actions for greedy
  evaluation, independently of training.
- `trainActions=none playActions=none` is the unassisted control.
  `trainActions=escape playActions=escape` reproduces the earlier recipe.
- The legacy flags `routeGuard`, `routePlanner` and `playPlanner` still work,
  with their old meaning, but cannot be combined with the new pair.

`scripts/planner-arms.sh` reruns the controlled comparison. Then
`scripts/planner-arms-report.ts` produces the paired tables. See
[test history](test_history.md) and [`ML_INDEPENDENCE_PLAN.md`](ML_INDEPENDENCE_PLAN.md),
the plan for learning these behaviors without the planner.

## Browser modes and custom tunings

- **Configuration → Environment → Mode** offers human play, AI watch with the
  active learner, and **AI watch · 8-move lookahead** with a frozen seed-7
  policy. Lookahead uses the validated classic full-board settings with two
  ghosts. If settings differ, the UI lists what to restore.
- **Configuration → Tuning → Custom tunings** stores up to three reward and
  learning configurations in this browser. Use **Save policy** for learned
  weights. The top-bar **Reset** restarts exploration at the configured starting
  epsilon. **Reset Q** also clears learned values.

## 📋 Recent updates

### ✅ Development-toolchain security refresh (2026-07-31)

- Upgraded Vite, Vitest, Vite Node, ESLint, and TypeScript-ESLint to patched,
  mutually compatible releases.
- `npm audit` now reports zero production and development dependency findings.

### ✅ Correctness review follow-up (2026-07-21)

- Centralized algorithm-specific hyperparameter defaults so GUI and headless runs agree
- Made policy loading validate compatibility before synchronizing the configured ghost count
- Resolved pellet collection and collisions after every tile at movement speeds above 1
- Recorded the full findings and evidence in [`CODE_REVIEW_2026-07-21.md`](CODE_REVIEW_2026-07-21.md)

### 🎨 UI Refactoring & Component Extraction (A5 initiative)
- Extracted reusable React components: **EnvironmentPanel**, **ConfigurationPanel**, **TelemetryPanel**
- Extracted custom hooks: **useGameEnv** (environment setup), **useTrainingLoop** (training state)
- Added React Testing Library infrastructure + App smoke tests for component reliability
- Improved code maintainability and reusability across the UI

### 🛡️ Type Safety & Code Quality
- Promoted `Action` to a nominal (branded) type for compile-time safety (D1.5)
- Added ESLint with flat config + automated CI lint checks (D9.2)
- Proper validation in `TrainingController.evaluate()` — now throws on invalid episode counts instead of returning NaN

### 🎮 Gameplay & Rendering Enhancements

- **Vertical tunnel support** — mazes can now opt-in to tunnel navigation top-to-bottom
- **Aspect ratio tile sizing** — canvas rendering now scales tiles to fit both container axes for better responsive design
- **Action-conditioned linear features + target network** (D8/D9) — the
  2026-07-26 five-seed confirmation averaged 27.55% eval wins
- **Agent-specific greedy evaluation** — tabular exact ties steer toward
  pellets; linear exact ties stay random because a controlled A/B measured a
  6.1-point regression from deterministic tie-breaking
- **Tunnel-correct observations** — the local wall mask now agrees with legal
  movement at tunnel mouths
- **Held-out evaluation panels and resilient soak reporting** — headless runs
  can report per-panel results, tie rates, and recover summaries after a kill
- **Far-pellet direction fallback** — the radius-12 BFS now continues only
  when necessary, removing reachable endgame sentinel states; matched
  five-seed/four-panel runs improved mean greedy wins from 25.54% to 35.17%
- **T2 reward/discount defaults** — linear γ=0.997, death penalty −50, and a
  10× late-pellet multiplier improved a matched five-seed mean from 33.25% to
  37.17%
- **T1 n-step return screen** — n=3, 5, and 10 did not beat the promoted
  one-step baseline at equal compute, so `nStep=1` remains the default
- **T3 potential-based shaping screen** — scales 25, 100, and 250 did not
  improve mean greedy wins, so shaping remains disabled by default
- **T5 coarse-position screen** — a 3×3 tabular key reduced the pellet tail
  but produced no greedy wins and increased table size 72%, so it remains off

The far-pellet fallback leaves the existing distance-feature normalization
capped at 13, so its gain comes from restoring the missing action direction
rather than rescaling the linear value feature. The next research item is
a separate full-grid CNN Double-DQN research track; the promoted linear agent
remains the baseline. See [the roadmap](ROADMAP.md) for its architecture and
acceptance gates.

The T6 runtime is [`@tensorflow/tfjs`](https://www.tensorflow.org/js): the same
pure-JavaScript package is bundled for browser training and used by the
headless bench. Native `tfjs-node` is intentionally not required.

T6 started with a six-plane classic-board encoder,
fixed-capacity replay, legal-masked Double-DQN bootstrap, and a two-block CNN
agent. Both convolutions use stride 2, reducing the dense input from 27,776 to
1,792 activations and each legacy network from 3,561,492 to 235,540 parameters. Replay
batches are packed into contiguous typed arrays; Double-DQN target selection
and selected-action Huber loss stay on the GPU with one scalar loss readback.
The agent remains isolated from the production trainer until a learning curve
validates throughput and policy quality.

CNN observation layouts are selectable with `observation=heading` (default),
`observation=heading-identity` (opt-in, up to two ghosts), or `observation=legacy`
(the original six planes). Heading adds four shared direction planes. Identity
adds occupancy and four direction planes for each ghost ID. Each checkpoint
summary records its layout, and diagnostic tools treat older summaries as legacy.
The layout is selected for each new training run.

The headless runner is available as `npm run bench:cnn -- key=value`. Its first
CPU update smoke measured only ~1.1 environment steps/sec, so T6 learning
curves were paused pending a separately measured portable acceleration option.
WASM still cannot train the convolution because its filter-gradient kernel is
absent. The corrected development-only benchmark at
`?cnnWebglBenchmark=1` separates first-update latency from 30 warmed updates at
batches 1, 16, and 64, reports updates/sec and samples/sec, profiles kernels and
the scalar readback, checks the GPU renderer, and can repeat the complete update
on experimental WebGPU. On an RTX 4080 Laptop GPU, warmed WebGL sustained about
8.3 updates/sec at every batch and 533.8 samples/sec at batch 64; the remaining
~100–132 ms scalar readback dominated 3–15 ms of profiled kernels.

Open **Configuration → Runtime → Open CNN trainer smoke** in the browser
(or open the app with `?cnnTrainerSmoke=1`). Choose a backend, leave **Ghost
identity** unchecked for the 10-plane heading baseline, or check it for the
20-plane per-ghost layout. Click **Run end-to-end smoke**. Each run starts a
fresh CNN on the classic board with two ghosts. Results show the layout and
input-plane count. The main **Training** button still controls the selected
linear or tabular learner.

The smoke runs a bounded seed-7, batch-64 loop and reports encoding, inference,
environment, replay, update, kernel, and scalar-readback time together. In the
measured three-episode comparison, WebGL reached 7.2 steps/sec and projected an
optimistic 4.7-hour floor for the 2k gate; per-step inference consumed 91.9% of
wall time. Launching Chrome through `scripts/open-webgpu-chrome.sh` fixed the
previous null adapter and completed a real WebGPU gradient update, but reached
only 1.3 steps/sec and a 25.6-hour floor. The seed-7 2k/10k/50k curves and
five-seed confirmation remain stopped. A final bounded in-app WebGL profile
made the synchronization cost explicit: 128 steps took 100.0s; inference was
96.0% of wall time, while the profiled update reported 52.2ms of kernels,
998.4ms of scalar loss readback, and 3,997.7ms total wall. A native or external
training runtime needs a separate decision before T6 continues.
The 2026-08-13 warm-up correction makes the smoke invoke inference directly;
the earlier exploratory `act()` warm-up could skip prediction for seed 7.
Re-run the browser smoke before treating the recorded absolute throughput and
gate projections as corrected runtime evidence.
The production app loads the smoke panel on demand and loads TensorFlow.js
when a run starts. The standalone kernel benchmark remains development-only.
Linear remains the production default. In the matched 250k-step native GPU CNN
screen, gamma 0.99 improved mean score by 46.9% across two training seeds.
Both gamma settings recorded zero wins. At gamma 0.99 and 250k steps per
checkpoint, the saved six-plane control averaged 1,859 points across seeds 7
and 11, versus 528 with shared headings and 668 with headings plus identity.
Each layout went 0/400 on the same full-board evaluation panels. The six-plane
layout is the strongest measured CNN control at this budget. The heading
default and opt-in identity remain available for experiments.

### CNN reward preset screen

Previous CNN runs inherited the default environment rewards. Use
`bash scripts/cnn-reward-screen.sh` on the GPU host under Node 22 to train
fresh six-plane CNNs under each GUI preset and two research candidates.
The script runs 100,000 steps per preset on seeds 7 and 11 with gamma 0.99
and the classic full board with two ghosts. It writes checkpoints, logs,
panel results and `results.tsv` under a fresh `bench-out/cnn-rewards.*`
directory. An optional first argument sets the output directory.

- `less-ghost-bonus` sets the ghost-eat reward to 0 using the default preset
  as its starting point. Eating ghosts still removes the threat temporarily.
- `capture-penalty-120` changes the default capture penalty from −50 to −120.

Each policy plays the same 200 greedy evaluation games using default scoring.
Compare wins first, mean pellets remaining second, then capture and timeout
counts, reversal rate and common-scale score. A short CPU check can use
`BACKEND=cpu TRAINING_STEPS=16 EVAL_EPISODES=1`. The CNN bench also accepts
`preset=<name>` for a single run and records both training and evaluation
reward values in its summary. The candidates are available in the CNN bench.

#### 30-minute GPU smoke and overnight sweep

On the GPU host, run the smoke first and inspect `result.json` before starting
the overnight run:

```bash
nvm use 22
node scripts/cnn-overnight-rewards.mjs smoke
# After the smoke passes:
node scripts/cnn-overnight-rewards.mjs overnight
```

For two independent jobs on one GPU, use
`CUDA_VISIBLE_DEVICES=0 TF_FORCE_GPU_ALLOW_GROWTH=true PAC_CNN_WORKERS=2 node scripts/cnn-overnight-rewards.mjs overnight`.
The default is one worker. Run the short concurrent GPU check first and verify
both jobs complete and combined throughput improves. Each stage waits for its
jobs before ranking them. Faster jobs can fit more matched pairs into the
eight-hour minimum.

The smoke walks all 24 configurations at reduced budgets and exercises
shortlisting and confirmation. It runs for at least 30 minutes on a working
GPU, with additional matched control/finalist pairs if the stages finish early.
Its rankings are useful for checking the pipeline. The overnight run uses the
following fresh training jobs and disjoint evaluation panels for each stage:

| Stage | Configurations | Training seeds | Steps per job |
|---|---:|---:|---:|
| Screen | 24 | 2 | 100,000 |
| Shortlist | Default + 3 candidates | 3 | 500,000 |
| Confirmation | Default + 1 finalist | 3 new seeds | 1,000,000 |

The screen includes all GUI reward presets, reward changes for capture,
pellets, power pellets, ghost combos, steps, reversals, escalation and
potential shaping, plus gamma, learning rate, exploration floor and target
network sync. The overnight run completes at least eight hours of active
benchmarking, finishing each matched pair before it checks the time again.
Both modes save `plan.json`, `runs.json`, `rankings.json`, `result.json`,
and per-job logs, exact arguments and checkpoints. Follow an individual run
with `tail -f` on the log printed by the runner. Use `quick` for a short CPU
check of the stage and output wiring.

#### Factorial CNN sweep

```bash
nvm use 22
CUDA_VISIBLE_DEVICES=0 TF_FORCE_GPU_ALLOW_GROWTH=true PAC_CNN_WORKERS=2 \
  node scripts/cnn-overnight-rewards.mjs factorial
```

The first pass fully crosses five factors at two levels each:

| Factor | Low | High |
|---|---:|---:|
| Base pellet reward | 2 | 5 |
| Ghost-eating reward | 30 | 80 |
| Late-pellet multiplier | 4× | 10× |
| Discount factor | 0.99 | 0.997 |
| Learning rate | 0.0005 | 0.001 |

The 32 combinations use ghost-hunting for the remaining reward terms.
Two fresh controls (default and ghost-hunting) run alongside them.
Screening runs 50,000 steps on each of two training seeds, for 68 jobs.
The full factorial separates five main effects and ten pairwise effects.
`plan.json` lists the exact settings. `effects.json` reports effects
on pellets remaining and win rate.

The shortlist runs four configurations at 500,000 steps on three fresh
training seeds: both controls, the best measured combination, and the top
combination from the effects model. If the model and observed rankings agree
on the top row, the observed runner-up fills the fourth slot. The strongest
factorial candidate then faces ghost-hunting at 1M steps on three new
training seeds and evaluation panels. The fixed budget is 15.4M training
steps plus evaluation. Compare clears first and pellet coverage second.

The board, six-plane encoder, curriculum, warm-up and remaining optimizer
settings are held fixed. Use the confirmation results to pick an anchor for
a separate fine-tuning run and test intermediate values of influential
factors. Use `factorial-quick` for the reduced CPU pipeline check.

### 📖 Documentation Improvements
- Recorded linear α sweep findings — α is not the main learning lever (Finding #10)
- Added linear vs. tabular learning comparison analysis
- Archived deep-dive audit logs as historical records

## 🚀 Quick start

```bash
npm install
npm run dev
```

Open the local Vite dev URL (usually `http://localhost:5173`).

---

## 🎮 Playing the game (Human mode)

1. Select **Human** in the Mode dropdown.
2. Use **arrow keys** to move Pac-Man.
3. Click **Reset** at any time to restart the current episode with the selected seed.

### 📋 Game rules

- 🟡 **Pellets** — eat all pellets to win the level and earn a win bonus.
- ⭐ **Power pellets** — larger, pulsing orange orbs in the maze corners. Eating one makes all ghosts edible (they turn blue) for a limited time.
- 👻 **Ghosts** — each ghost has a distinct color (red, pink, blue, orange, purple, green). Contact with a non-edible ghost kills Pac-Man and ends the game.
- 😋 **Eating ghosts** — while ghosts are edible, Pac-Man can eat them for bonus points. A combo multiplier rewards eating multiple ghosts per power pellet (1x, 2x, 3x, 4x).
- 📊 **Scoring** — points come from pellets (+5), power pellets (+20), eating ghosts (+30 x combo), and clearing all pellets (win bonus +1000). All values are configurable.

### 🎨 Canvas legend

| Symbol | Meaning |
|--------|---------|
| Colored outlines | Walls (color varies per maze) |
| 🟡 Small yellow dots | Regular pellets |
| ⭐ Pulsing orange orbs | Power pellets |
| 👻 Colored ghost shapes with eyes | Ghosts (flash white near timer expiry) |
| 💛 Yellow wedge | Pac-Man |

Score, pellets remaining, and current step count are displayed below the canvas.

---

## 🗺️ Mazes

### 🖼️ Static mazes

Four hand-designed mazes are included:

| Maze | Size | Wall color |
|------|------|------------|
| Classic | 28×31 | 🔵 Blue |
| Arena | 21×17 | 🟣 Purple |
| Corridors | 17×13 | 🟢 Green |
| Vertical Loop | 13×13 | 🟦 Teal |

### ✨ Procedural mazes

Five procedurally generated mazes are available out of the box (`Procedural #100` through `#104`). Each is built with a recursive-backtracker algorithm with extra loop-opening passes to create Pac-Man-friendly layouts, plus a central ghost house. Wall colors are randomly assigned per seed.

The generator can produce unlimited unique mazes — see `generateMaze(seed)` in `src/mazes/mazes.ts`.

---

## 🤖 Watching the AI play (AI controlled mode)

1. Select **AI controlled** in the Mode dropdown.
2. The current Q-table policy runs at ~120 ms/step.
3. If no policy has been trained or loaded yet, the agent acts randomly.

Switching to AI mode automatically stops any running training loop.

---

## 🎓 Training workflow

1. **⚙️ Configure** environment parameters in the right-hand panel (maze, ghost count, speeds, rewards, etc.).
2. **🌱 Set seed** — determines pellet layout and ghost/pac start positions for each episode.
3. Click **▶️ Training** — launches a `requestAnimationFrame` training loop.
   - Adjust **steps/frame** at any time; the loop picks up changes immediately.
   - Adjust **renderEveryNSteps** to control how often the canvas refreshes during training (higher = faster throughput).
   - The green **● TRAINING — episode N** badge in the header shows training is active.
4. Click **⏸️ Pause** to stop the loop without resetting the Q-table or stats. Starting again keeps both but begins a new game.
5. **💾 Save policy** downloads the current policy as JSON (`policy-<timestamp>.json`).
6. **📂 Load** restores a compatible policy and synchronizes its encoded ghost count.
7. **🗑️ Reset Q** clears the policy and stats.

New browser sessions and the bare headless bench use linear Q-learning with
full-board starts, two classic ghosts, and the default rewards. The browser
keeps saved algorithm selections. Parallel Q-table merge workers explicitly
use tabular Q-learning and their historical endgame curriculum.

Telemetry shows exploratory training wins and can evaluate the current policy
on 50 full-board games without interrupting the training episode. The bench
scores exact episode checkpoints and the final saved policy when evaluation
is enabled. Set `evalEvery=0` to disable evaluation.

Opponent, movement, pellet, and reward edits take effect on the next board.
Telemetry starts a new statistics segment when those settings take effect and
shows the active opponent, requested and effective train/play filters, and
TD clip. The route guard runs only within its validated settings. The default
clip follows the requested training filter, so opponent changes preserve it
when a filter becomes unavailable. For headless comparisons across settings,
pass the same `trainActions`, `playActions`, and `tdClip` to each run.

**Episode rules** selects legacy v1 or strict v2. Under v2, pickup applies
before contact and a clear takes priority over timeout only after contact
has resolved. A frightened or release timer of 1 remains in effect until
the end of that tick. Legacy v1 is the default for old policies and replays.
Select v2 in the headless bench with `rulesVersion=2`. An explicit
`--rules 2` in `scripts/planner-eval.ts` evaluates the same frozen weights
under v2 with `none` as the planner. The legacy route guard is unavailable
under v2. Strict observations include per-ghost timing, and the optional
CNN `heading-timers` layout adds frightened and release planes.

### Bench checkpoints and run reuse

`resume=<outDir>` restores the saved board, random streams, exploration,
weights, pending updates, and counters from `training-state.bin` inside that
directory. The bench writes it at each snapshot and at exit. You can extend
the original run's total `trainingSteps`, `episodes` or `durationMin` and
change the reporting and snapshot intervals. Use one writer per output directory.
The state file is local to the recorded training implementation and Node runtime.

```bash
node_modules/.bin/vite-node scripts/overnight-bench.ts -- outDir=bench-out/example trainingSteps=2500
node_modules/.bin/vite-node scripts/overnight-bench.ts -- resume=bench-out/example trainingSteps=5000
node_modules/.bin/vite-node scripts/check-run.ts -- bench-out/example trainingSteps=5000
```

Pass the same training and evaluation options to `check-run.ts` that you would
pass to a fresh run. The check requires a completed run, a matching resolved
recipe, and the policy recorded in its manifest. Older manifests without the
full recipe can still document archived results.

`loadPolicy=<file>` starts a new run from portable weights. Use
`transferPolicy=<file>` with an explicit `maze=<id>` to train those weights
on a different layout. New policy files record their maze geometry and rules
version. Legacy policies for the repaired `proc-102` and `proc-104` mazes
require explicit transfer because their geometry cannot be verified.

### 🧪 Reproducible learning smoke

Run the deterministic regression check locally.

```bash
npm run test:learning-smoke
```

It trains the shipped preset twice for 2,000 episodes. One run adds a
mid-training evaluation. The smoke compares the episode data, final weights,
and final evaluation, then checks four-panel win-rate and pellet-tail floors.
CI runs the same smoke on every change.

### 💡 Tips for faster learning

- Start with 2 ghosts, Classic maze, default rewards.
- Set **steps/frame** to 50–200 and raise **renderEveryN** for higher throughput.
- Track full-board greedy wins. High moving-average score can coexist with zero clears.
- The tabular default uses **epsilonDecay** = 0.999997; the linear default uses
  0.9995 with a lower exploration floor.

### 🧵 Parallel training + merge smoke test

Run a short two-worker local smoke test to verify independent training outputs can be merged:

```bash
npm run test:parallel-merge
```

For real runs, launch multiple workers and merge their `policy-latest.json` outputs into one policy:

```bash
./scripts/run-parallel.sh -j 8 durationMin=60 desc=overnight-parallel
```

Outputs are written under `bench-out/<timestamp>-<desc>/`, with one `worker-*` folder per worker and a final `policy-merged.json` at the top level.

Your 4-worker 420-minute run is a good sign: training wins were about 1.2% per worker, and 87% of merged states were shared by at least two workers. The next likely bottleneck is greedy-policy quality/generalization, not raw throughput. Run a short sweep before another overnight job:

```bash
npm run sweep:short -- durationMin=20 desc=short-learning-sweep
```

This compares the current baseline against lower exploration floor, lighter endgame curriculum, lighter step penalty, and lighter reverse penalty variants. Sort `bench-out/<timestamp>-short-learning-sweep/report.tsv` by `bestEvalWinRate`, then rerun the best one with `./scripts/run-parallel.sh -j 4 durationMin=420 ...`.

---

## ⚙️ Environment parameters

| Parameter | Default | Description |
|-----------|---------|-------------|
| `numGhosts` | 2 | 👻 Number of ghosts (1–6) |
| `numPacmen` | 1 | 💛 Number of Pac-Man clones (extra clones move randomly) |
| `ghostSpeed` | 0.95 | ⚡ Fractional tiles/step. 0.5 = moves every other step; 2 = 2 tiles/step |
| `pacmanSpeed` | 1.0 | ⚡ Same scale as `ghostSpeed` |
| `pelletDensity` | 1.0 | 🟡 Fraction of open cells that spawn a pellet |
| `enablePowerPellets` | true | ⭐ Spawn power pellets at maze-defined corner positions |
| `powerPelletDuration` | 20 | ⏱️ Steps ghosts remain edible after power pellet |
| `captureRules` | tile | 🎯 `tile` = same cell; `touch` = manhattan distance ≤ 1 |
| `maxEpisodeSteps` | 1000 | ⏰ Hard episode timeout |
| `illegalMoveMode` | stay | 🚫 `stay` = ignore illegal key; `noop` = take random legal move |

### 💰 Reward shaping

| Key | Default | Notes |
|-----|---------|-------|
| `pelletReward` | 5 | 🟡 Per pellet eaten |
| `powerPelletReward` | 20 | ⭐ Per power pellet eaten |
| `deathPenalty` | -50 | 💀 Captured by a non-edible ghost |
| `stepPenalty` | -0.1 | ⏱️ Per-step cost to discourage idling |
| `survivalReward` | 0 | 💚 Per-step bonus while alive |
| `ghostEatReward` | 30 | 😋 Base reward for eating an edible ghost (multiplied by combo) |
| `winBonus` | 1000 | 🏆 Bonus for clearing all pellets |
| `pelletEscalationMax` | 10 | 📈 Final-pellet reward multiplier (ramps from 1×) |
| `potentialShapingScale` | 0 | 🧭 Optional policy-invariant pellet-progress potential (off by default) |
| `potentialShapingGamma` | 0.997 | 🧭 Discount in the potential equation; match learner γ when enabled |

---

## 📦 Build for production

```bash
npm run build
```

Output lands in `dist/`. Host on any static server (GitHub Pages, Netlify, Cloudflare Pages, etc.).

```bash
npm run preview   # local preview of the built dist
```

---

## ✅ Running tests

```bash
npm test
```

Three test suites: maze collision, observation determinism, Q-value update.

---

## 🏗️ Architecture

```
src/
  engine/       Core types (Direction, Vec2) and seeded PRNG
  env/          PacmanEnvironment (reset/step/observe) + observation encoding
  ghosts/       Ghost AI strategies: classic, heatmap, hybrid
  rl/           QLearningAgent + TrainingController
  render/       CanvasRenderer (walls, pellets, ghosts, Pac-Man, heatmap overlay)
  ui/           LineChart component
  mazes/        Static maze definitions + procedural maze generator
```

---

## 🔧 Extending the project

### 👻 Add a ghost AI type
1. Add a new literal to `GhostAIType` in `src/ghosts/ghostAi.ts`.
2. Add a branch in `chooseGhostMove`.
3. The UI dropdown will pick it up automatically.

### 🗺️ Add a maze
1. Define a string grid in `src/mazes/mazes.ts` (1 = wall, 0 = open).
2. Call `parse(id, name, rows, wallColor)` and add it to `STATIC_MAZES`.
3. Or use `generateMaze(seed, width, height, wallColor)` for procedural mazes.
4. Select it via the Maze dropdown.

---

## ⚠️ Known limitations

- 🛡️ Full-board clears depend on the hand-written route planner. The bundled linear weights clear 0/1,000 games without it, and clear 99.7% (not 99.9%) with it. See `ML_INDEPENDENCE_PLAN.md`.
- 🧠 Q-table observation is compact but lossy (5×5 wall mask + nearest pellet direction + clamped ghost offsets). A neural DQN would generalise better.
- 👥 Extra Pac-Man clones (numPacmen > 1) move randomly and do not collect pellets — a cooperative multi-agent extension is scaffold-ready.
- ⏱️ Ghost edibility timer does not reset between episodes if Pause is used mid-episode (resets on the next `env.reset()` call).

---

## 📜 Changelog

### Latest (2026-06-21)
- **#29**: Fix `evaluate()` episode count validation — throws on non-positive or non-integer counts instead of returning NaN
- **#56**: Extract `ConfigurationPanel` component — consolidates training config UI
- **#55**: Extract `EnvironmentPanel` component — consolidates environment parameter UI
- **#54**: Extract `TelemetryPanel` component — consolidates telemetry/stats display
- **#53**: Extract `useTrainingLoop` hook — centralizes training loop state management
- **#52**: Extract `useGameEnv` hook — wraps environment setup and live parameter application

### May 2026 (A5 Component Initiative)
- **#51**: Add React Testing Library infrastructure + App smoke tests
- **#50**: Document linear α sweep findings (Finding #10)
- **#49**: Document linear vs. tabular learning comparison
- **#48**: Add continuous distance features for linear agent (D5.9)
- **#47**: Add vertical tunnel support for mazes (A3)
- **#46**: Implement aspect ratio tile sizing for responsive rendering (D6.7)
- **#45**: Set up ESLint with flat config + CI lint checks (D9.2)
- **#44**: Promote `Action` type to nominal type for type safety (D1.5)

### April–May 2026
- **#43**: Archive deep-dive audit logs (historical record)
- **#42**: Audit and test cross-over collision detection (D4.2)
- **#41**: Add per-ghost configurable personality (A2, D3.11)
- **#40**: Add scatter/chase phase indicator HUD (A1, D3.11)
- **#39**: Add ROADMAP.md for next-steps planning
- **#38**: Implement Cruise Elroy (late-game Blinky speed boost, default off)
- **#37**: Add shared wrap in `bfsPelletDir` + configurable phase durations (D4.7, D4.8)
- **#36**: Extract shared reward presets module — dedup App/bench/test code (D5.11)
- **#35**: Use `node:` specifiers in vite.config (D9.6)
- **#34**: Extract bench metrics to tested src/ module (D8.4)
- **#33**: Add algorithm selector (tabular/linear), URL revoke, safe localStorage (D7.8–D7.10)
- **#32**: Fix stale tile on maze change; scale pellets; face pac mouth (D6.10–D6.13)
- **#31**: Normalize linear features, shared key decode, peekMaxQ (D5.10, D5.12–D5.14)
- **#30**: Fix double death penalty in collision loop (D4.9)

### Optional headless native TensorFlow (CUDA)

Use Node 22 with TensorFlow.js native 4.22 (Node 23+ removed a utility
used by that release). Native packages are opt-in, not browser dependencies.

```bash
nvm use 22
npm install --no-save --package-lock=false @tensorflow/tfjs-node-gpu@4.22.0
npm run bench:cnn -- backend=native-gpu trainingSteps=512 trainEvery=16 warmupTransitions=16 batchSize=16 evalEpisodes=0
```

The runner checks actual CUDA device availability and executes a native kernel
before constructing the CNN. It fails explicitly rather than falling back to CPU.
The console and summary distinguish the requested backend from TensorFlow's
registered backend name (`tensorflow`). Use `backend=cpu` for the existing
JavaScript baseline, `backend=wasm` for WASM (currently limited training kernels),
or `backend=native-cpu` with the optional `@tensorflow/tfjs-node@4.22.0`
package installed instead. Native packages are not required for browser builds.
Training speed and learning quality are separate measurements; linear remains
the default trainer.
