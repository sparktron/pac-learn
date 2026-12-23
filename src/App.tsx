import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type EnvParams } from './env/environment';
import { supportsRouteGuard } from './env/escapeRoutes';
import { useGameEnv } from './hooks/useGameEnv';
import { useTrainingLoop } from './hooks/useTrainingLoop';
import { directionToAction, type Action } from './engine/types';
import { FrozenLookaheadPlayer, incompatibleLookahead } from './rl/frozenPlayer';
import { SeededRng } from './engine/prng';
import { CanvasRenderer } from './render/canvasRenderer';
import { QLearningAgent, type SerializedPolicy } from './rl/qlearning';
import { LinearQLearningAgent } from './rl/linearQlearning';
import { buildLinearAgent, type PolicyEnvParams } from './rl/policySchema';
import { LINEAR_HYPER_DEFAULTS, TABULAR_HYPER_DEFAULTS } from './rl/hyperDefaults';
import { policyActions, TrainingController } from './rl/trainingController';
import { DEFAULT_TRAINING_PRESET } from './rl/trainingPreset';
import { describeActionSets, type ActionSets } from './rl/actionSets';
import type { GhostAIType } from './ghosts/ghostAi';
import { safeNum, safeLocalGet, safeLocalSet } from './uiHelpers';
import { TelemetryPanel } from './components/TelemetryPanel';
import { EnvironmentPanel } from './components/EnvironmentPanel';
import { ConfigurationPanel, type Algorithm } from './components/ConfigurationPanel';
import { readTuningSlots, TUNING_STORAGE_KEY, TUNING_KEYS, type Tuning, type TuningKey } from './tuningSlots';
import { TopBar } from './components/TopBar';

const VERSION = '1.2.1';
const CnnWebglBenchmarkPanel = import.meta.env.DEV
  ? lazy(async () => {
    const module = await import('./components/CnnWebglBenchmarkPanel');
    return { default: module.CnnWebglBenchmarkPanel };
  })
  : null;
const CnnTrainerSmokePanel = lazy(async () => {
  const module = await import('./components/CnnTrainerSmokePanel');
  return { default: module.CnnTrainerSmokePanel };
});

// Hyperparameter defaults live in rl/hyperDefaults.ts and are shared with the
// headless bench. D8: the linear agent gets its OWN defaults — the tabular-tuned
// exploration schedule destabilizes linear TD.
//
// Linear FA also needs far less exploration than the tabular agent — features
// generalize across states — so ε decays faster and floors lower, and the
// endgame ε floor is unnecessary.
// D9: targetSyncSteps freezes the TD bootstrap target for 2000 update() calls
// between syncs. Without it, an 8-min/364k-episode bench (2 ghosts,
// endgameCurriculum=0.90) swung 0%↔27% win rate checkpoint-to-checkpoint —
// the online weights chasing a target derived from themselves (deadly triad).
// See linearQlearning.ts header for the mechanism.
// Training-speed presets + the loop live in hooks/useTrainingLoop.ts; reward
// presets in rl/rewardPresets.ts (D5.11). The Toggle/Field controls + the three
// panels now live under components/ (A5 slices 4a–4c).

const PRESET_ACTIONS: ActionSets = { train: DEFAULT_TRAINING_PRESET.trainActions, play: DEFAULT_TRAINING_PRESET.playActions };

/** A fresh agent on the default features. Policy files build their own. */
const createAgent = (algorithm: Algorithm): LinearQLearningAgent | QLearningAgent => (algorithm === 'linear'
  ? new LinearQLearningAgent(LINEAR_HYPER_DEFAULTS, false, PRESET_ACTIONS)
  : new QLearningAgent(TABULAR_HYPER_DEFAULTS));

// ── Main App ───────────────────────────────────────────────

export default function App(): JSX.Element {
  const showCnnWebglBenchmark = import.meta.env.DEV
    && new URLSearchParams(window.location.search).has('cnnWebglBenchmark');
  const [showCnnTrainerSmoke, setShowCnnTrainerSmoke] = useState(
    () => new URLSearchParams(window.location.search).has('cnnTrainerSmoke'),
  );
  // Slice 1 (A5): env + editable params + live-apply now live in useGameEnv.
  const { env, params, setParams, rewardPreset, setRewardPreset } = useGameEnv();
  // D7.8: the algorithm selector chooses which agent backs training. Switching
  // replaces the agent (and trainer) — handled via changeAlgorithm so the old
  // training loop is stopped first.
  const [algorithm, setAlgorithm] = useState<Algorithm>(
    () => {
      const saved = safeLocalGet('pac-learn-algorithm');
      return saved === 'linear' || saved === 'tabular' ? saved : DEFAULT_TRAINING_PRESET.algorithm;
    },
  );
  // State, not a memo: loading a linear policy replaces the agent with one
  // shaped by the file's feature schema.
  const [agent, setAgent] = useState(() => createAgent(algorithm));
  const [initialEpsilon, setInitialEpsilon] = useState(agent.hyper.epsilon);
  const [tuningSlots, setTuningSlots] = useState(() => readTuningSlots(safeLocalGet(TUNING_STORAGE_KEY)));
  const [tuningStatus, setTuningStatus] = useState('');
  const trainer = useMemo(() => new TrainingController(env, agent), [env, agent]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  // N10: hold a ref to the maze body so fullscreen doesn't depend on a
  // brittle `.maze-body` querySelector that breaks if a second element ever
  // gets the same class (e.g. an A/B compare panel).
  const mazeBodyRef = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  // Stable render-bump for the training loop (its structural-reset effect lists
  // requestRender as a dep — a fresh closure each render would churn it).
  const requestRender = useCallback(() => setTick((t) => t + 1), []);
  const editHyper = (key: TuningKey, value: number) => {
    agent.setHyperparameter(key, value);
    if (key === 'epsilon') setInitialEpsilon(value);
    requestRender();
  };
  const [seed, setSeed] = useState<number>(DEFAULT_TRAINING_PRESET.seed);
  const [viewMode, setViewMode] = useState<'live' | 'heatmap' | 'qvalues'>('live');
  const [mode, setMode] = useState<'human' | 'ai' | 'lookahead'>('ai');
  const setGhostAIType = (type: GhostAIType): void => setParams((p) => ({ ...p, ghostAIType: type }));
  const [lastWatch, setLastWatch] = useState('');
  const [greedyEval, setGreedyEval] = useState<{ trainer: TrainingController; params: EnvParams; captures: number; timeouts: number; wins: number; games: number; episode: number } | null>(null);
  const [timeRange, setTimeRange]       = useState<120 | 500 | 0>(120);
  const [activeTab, setActiveTab]       = useState<'environment' | 'tuning' | 'runtime'>(() => {
    const s = safeLocalGet('pac-learn-tab'); // D7.10: guarded — never throws on mount
    if (s === 'rewards' || s === 'learning') return 'tuning';
    return (s as 'environment' | 'tuning' | 'runtime') ?? 'environment';
  });

  // Persist active tab + algorithm (D7.10: guarded writes)
  useEffect(() => { safeLocalSet('pac-learn-tab', activeTab); }, [activeTab]);
  useEffect(() => { safeLocalSet('pac-learn-algorithm', algorithm); }, [algorithm]);

  // Draw canvas. Persist the renderer instance so its frame counter,
  // hash-skip cache, and computed tile size survive across redraws —
  // otherwise the mouth/pulse animations reset every render, the hash-
  // skip early-return is dead code, and `tile` is recomputed from
  // parentElement.clientWidth on every tick (visible snap on layout).
  // Q-value overlay: for each open tile, what max-Q the agent assigns to being
  // there in the current game state (ghosts/pellets fixed, pac moved). null for
  // walls and never-visited states. Recomputed on tick while the view is active.
  const qOverlay = useMemo<(number | null)[][] | undefined>(() => {
    if (viewMode !== 'qvalues') return undefined;
    const { width, height, isWall } = env.world;
    const grid: (number | null)[][] = [];
    for (let y = 0; y < height; y += 1) {
      const row: (number | null)[] = [];
      for (let x = 0; x < width; x += 1) {
        row.push(isWall(x, y) ? null : agent.peekMaxQ(env.observeAt({ x, y })));
      }
      grid.push(row);
    }
    return grid;
    // `tick` is an intentional recompute trigger (the Q-table mutates in place
    // each training step); it isn't read in the body, so the rule flags it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, tick, env, agent]);

  const rendererRef = useRef<{ canvas: HTMLCanvasElement; renderer: CanvasRenderer } | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (!rendererRef.current || rendererRef.current.canvas !== canvas) {
      rendererRef.current = { canvas, renderer: new CanvasRenderer(ctx) };
    }
    rendererRef.current.renderer.draw(env, viewMode === 'heatmap', qOverlay);
  }, [env, tick, viewMode, qOverlay]);

  // N6: live-apply of params now lives in useGameEnv (env.setParams without a
  // reset). The *structural* reset below fires only when a structural field
  // changes (mazeId / numGhosts / seed) — those genuinely require a fresh env.
  // Training is paused across the reset so a Q-update can't bridge the boundary
  // (its obs is pre-reset and its nextObs is post-reset → garbage Q-values).

  // Keep env.heatmapEnabled in sync with the UI overlay so N2's fast-path
  // (skip heatmap decay when nobody consumes it) doesn't freeze the
  // heatmap view at startup zeros when all ghosts are classic.
  useEffect(() => { env.setHeatmapEnabled(viewMode === 'heatmap'); }, [env, viewMode]);

  // Slice 3 (A5): the training loop (isTraining, speed presets, start/stop, the
  // Space toggle, and the structural-reset effect) lives in useTrainingLoop.
  const {
    isTraining, startTraining, stopTraining, haltAndResetStats,
    trainingSpeed, updateTrainingSpeed,
    stepsPerFrame, setStepsPerFrame,
    renderEveryNSteps, setRenderEveryNSteps,
  } = useTrainingLoop({
    env, agent, trainer, seed,
    numGhosts: params.numGhosts, mazeId: params.mazeId, requestRender,
  });

  const incompatibilities = incompatibleLookahead(params);
  const lookaheadCompatible = incompatibilities.length === 0;
  const routeStatus = agent instanceof LinearQLearningAgent && (agent.trainActions !== 'none' || agent.playActions !== 'none')
    ? (supportsRouteGuard(params) ? ` · Route guard active (${describeActionSets({ train: agent.trainActions, play: agent.playActions })})` : ' · Route guard off for these settings')
    : '';
  const changeMode = (next: typeof mode) => {
    if (next === mode) return;
    stopTraining();
    setLastWatch('');
    setMode(next);
  };

  // AI-watch loop (non-training). Use a per-loop seeded RNG (not Math.random
  // and not trainer's RNG — that would advance the training stream and break
  // reproducibility). The frozen player owns a separate planner stream.
  useEffect(() => {
    if (mode === 'human' || isTraining || (mode === 'lookahead' && !lookaheadCompatible)) return;
    trainer.stop();
    const watchRng = new SeededRng(seed ^ 0xA1A1);
    const frozen = mode === 'lookahead'
      ? new FrozenLookaheadPlayer(seed ^ 0xE0A1, crypto.getRandomValues(new Uint32Array(1))[0])
      : null;
    // A resumed compatible watch starts on a fresh validated board.
    if (frozen) env.reset(seed);
    let episodeCounter = 0;
    let active = true;
    const id = setInterval(() => {
      if (!active || trainer.isRunning) return;
      let action: Action;
      if (frozen) {
        const start = performance.now();
        const decision = frozen.decide(env);
        if (decision.triggered && typeof performance.measure === 'function') {
          // Bounded User Timing entries for profiling the actual watch path.
          if (performance.getEntriesByName('lookahead-triggered').length >= 256)
            performance.clearMeasures('lookahead-triggered');
          performance.measure('lookahead-triggered', { start, end: performance.now() });
        }
        action = decision.selected;
      } else {
        action = agent.actGreedy(env.observe(), policyActions(env, agent, 'play'), () => watchRng.next());
      }
      const result = env.step(action);
      if (result.done) {
        // The next game starts immediately. Keep the previous outcome visible.
        const { captured, pelletsLeft, step } = result.info;
        const outcome = captured ? 'Captured' : pelletsLeft === 0 ? 'Board cleared' : 'Time limit';
        setLastWatch(` · Last game: ${outcome} in ${step} moves (${pelletsLeft} left)`);
        // Re-seed each episode so a death doesn't replay the identical run.
        episodeCounter += 1;
        env.reset((seed * 1000 + episodeCounter) >>> 0);
      }
      setTick((t) => t + 1);
    }, 120);
    return () => { active = false; clearInterval(id); };
  }, [mode, isTraining, env, agent, trainer, seed, lookaheadCompatible]);

  // Human keyboard
  const humanEpisodeRef = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mode !== 'human' || isTraining || trainer.isRunning) return;
      // Map arrow keys to actions via directionToAction (the single source of
      // truth) rather than hand-numbering — so a DIRECTIONS reorder can't
      // silently scramble the controls.
      const keyMap: Record<string, Action> = {
        ArrowUp: directionToAction('up'),
        ArrowDown: directionToAction('down'),
        ArrowLeft: directionToAction('left'),
        ArrowRight: directionToAction('right'),
      };
      const action = keyMap[e.key];
      if (action === undefined) return;
      const result = env.step(action);
      if (result.done) {
        // D7.3: reseed each episode so a death doesn't replay the identical run
        // (mirrors AI-watch). Previously reset(seed) made every post-death
        // episode a Groundhog-Day repeat.
        humanEpisodeRef.current += 1;
        env.reset((seed * 1000 + humanEpisodeRef.current) >>> 0);
      }
      setTick((t) => t + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [env, mode, seed, isTraining, trainer]);

  // N7: when the user types a new numGhosts, refuse the change if it would
  // contradict the Q-table's pinned trained-with value. This is what kept
  // a heterogeneous-N policy from getting silently saved with a misleading
  // numGhostsEncoded field after the user adjusted numGhosts mid-session.
  const changeNumGhosts = (next: number): void => {
    const pinned = agent.trainedNumGhosts;
    if (pinned !== null && pinned !== next) {
      // eslint-disable-next-line no-alert
      const ok = window.confirm(
        `Q-table was trained with ${pinned} ghost(s). Changing to ${next} ` +
        `requires resetting the Q-table (otherwise saved policies will be tagged ` +
        `with the wrong ghost count and won't reload cleanly).\n\nReset Q-table and continue?`,
      );
      if (!ok) return;
      haltAndResetStats();
      setLastWatch('');
      agent.reset();
      agent.setHyperparameter('epsilon', initialEpsilon);
    }
    setParams((p) => ({ ...p, numGhosts: next }));
  };

  // The observation features must match the agent that reads them. Apply them to
  // the env now as well: the Q-value overlay observes during the next render,
  // before the params effect runs.
  const applyFeatures = (features: Pick<PolicyEnvParams, 'corridorExitFeature' | 'escapeFeatures'>): void => {
    env.setParams(features);
    setParams((p) => ({ ...p, ...features }));
  };

  // D7.8: switching algorithm replaces agent + trainer. Stop the
  // current loop and clear stats FIRST so the old trainer's rAF loop can't keep
  // stepping the shared env against a now-stale agent.
  const changeAlgorithm = (next: Algorithm): void => {
    if (next === algorithm) return;
    haltAndResetStats();
    setLastWatch('');
    setInitialEpsilon((next === 'linear' ? LINEAR_HYPER_DEFAULTS : TABULAR_HYPER_DEFAULTS).epsilon);
    applyFeatures({ corridorExitFeature: false, escapeFeatures: false });
    setAlgorithm(next);
    setAgent(createAgent(next));
  };

  // D7.9: trigger a JSON download and immediately revoke the object URL so
  // repeated saves don't leak blobs for the session's lifetime.
  const downloadJson = (filename: string, data: unknown): void => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const savePolicy = (): void => {
    // serialize() prefers agent.trainedNumGhosts when set, so the fallback
    // arg only matters for a fresh-never-trained save. Works for both agents.
    downloadJson(`policy-${Date.now()}.json`, agent.serialize(params.mazeId, params.numGhosts));
  };

  const saveParams = (): void => {
    downloadJson(`params-${Date.now()}.json`, { env: params, hyper: agent.hyper, seed, algorithm });
  };

  const saveTuning = (index: number) => {
    const tuning: Tuning = {
      reward: { ...params.reward },
      hyper: { alpha: agent.hyper.alpha, gamma: agent.hyper.gamma,
        epsilon: initialEpsilon, epsilonDecay: agent.hyper.epsilonDecay },
      heatmapLearningRate: params.heatmapLearningRate,
      heatmapDecayRate: params.heatmapDecayRate,
    };
    const next = tuningSlots.map((slot, i) => i === index ? tuning : slot);
    setTuningSlots(next);
    try {
      localStorage.setItem(TUNING_STORAGE_KEY, JSON.stringify(next));
      setTuningStatus(`Saved tuning ${index + 1}.`);
    } catch {
      setTuningStatus(`Tuning ${index + 1} saved for this session only (browser storage unavailable).`);
    }
  };
  const loadTuning = (index: number) => {
    const tuning = tuningSlots[index];
    if (!tuning) return;
    stopTraining();
    for (const key of TUNING_KEYS) editHyper(key, tuning.hyper[key]);
    setParams(p => ({ ...p, reward: { ...tuning.reward },
      heatmapLearningRate: tuning.heatmapLearningRate, heatmapDecayRate: tuning.heatmapDecayRate }));
    setRewardPreset('custom');
    setGreedyEval(null);
    setTuningStatus(`Loaded tuning ${index + 1}. Training paused; learned weights unchanged.`);
  };

  // Topbar Reset: halt training + stats, reseed env/trainer, repaint (N18).
  // resetQ does the same plus an agent wipe (kept inline to preserve its
  // halt → agent.reset → env.reset order exactly).
  const resetEnv = (): void => {
    haltAndResetStats();
    setLastWatch('');
    agent.setHyperparameter('epsilon', initialEpsilon);
    trainer.startEpisode(seed);
    setGreedyEval(null);
    requestRender();
  };

  const resetQ = (): void => {
    haltAndResetStats();
    setLastWatch('');
    agent.reset();
    agent.setHyperparameter('epsilon', initialEpsilon);
    trainer.startEpisode(seed);
    setGreedyEval(null);
    requestRender();
  };

  // Load a policy file. D7.2: a malformed or non-policy file must surface a clear
  // error, not an unhandled rejection. D7.8: the format depends on the active
  // algorithm — detect a mismatch up front rather than silently no-op'ing.
  const loadPolicy = async (file: File): Promise<void> => {
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object') throw new Error('Not a JSON object.');
      let structure: Pick<EnvParams, 'mazeId' | 'numGhosts'>;
      if (agent instanceof LinearQLearningAgent) {
        if (parsed.algorithm !== 'linear-qlearning' || !('weights' in parsed)) {
          throw new Error('Not a linear policy. Switch Algorithm to "Tabular Q" to load a Q-table policy.');
        }
        // Throws with the reason before anything changes. The new agent keeps
        // the current exploration settings; Reset Q restores the preset's action
        // sets but keeps the file's features, which the env still computes.
        const loaded = buildLinearAgent(parsed, { hyper: agent.hyper, defaultActions: PRESET_ACTIONS });
        const { mazeId, numGhosts, ...features } = loaded.envParams;
        structure = { mazeId, numGhosts };
        applyFeatures(features);
        setAgent(loaded.agent);
      } else {
        if (!('qTable' in parsed) || !('observationKeyVersion' in parsed)) {
          throw new Error('Not a Q-table policy. Switch Algorithm to "Linear FA" to load a linear policy.');
        }
        const policy = parsed as SerializedPolicy;
        const numGhosts = policy.numGhostsEncoded;
        if (!Number.isInteger(numGhosts) || numGhosts < 0) {
          throw new Error('Policy has an invalid numGhostsEncoded value.');
        }
        if (!agent.load(policy, numGhosts)) throw new Error('Policy is incompatible with this agent version.');
        structure = { mazeId: params.mazeId, numGhosts };
      }

      haltAndResetStats();
      setLastWatch('');
      setGreedyEval(null);
      if (structure.numGhosts !== params.numGhosts || structure.mazeId !== params.mazeId) {
        setParams((p) => ({ ...p, ...structure }));
      } else {
        // When the maze or count changes the structural effect starts the new board.
        // Otherwise discard any partial game played with the old weights.
        trainer.startEpisode(seed);
      }
      requestRender();
    } catch (err) {
      // eslint-disable-next-line no-alert
      window.alert(`Failed to load policy: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // A2: set ghost i's personality override. 'auto' clears the slot so the env
  // falls back to id % 4 for that ghost.
  const setGhostPersonality = (i: number, value: string): void => {
    setParams((p) => {
      const arr = p.ghostPersonalities.slice();
      while (arr.length <= i) arr.push(undefined); // keep dense up to i
      arr[i] = value === 'auto' ? undefined : Number(value);
      return { ...p, ghostPersonalities: arr };
    });
  };

  const setReward = (key: keyof EnvParams['reward'], rawValue: string): void => {
    setRewardPreset('custom');
    setParams((p) => ({ ...p, reward: { ...p.reward, [key]: safeNum(rawValue, p.reward[key]) } }));
  };

  const watchStatus = isTraining ? 'Training active learner' + routeStatus
    : mode === 'human' ? 'Human play'
    : mode === 'ai' ? 'Watching active learner' + routeStatus + lastWatch
    : lookaheadCompatible ? 'Frozen seed-7 lookahead player' + lastWatch
    : 'Lookahead paused: restore validated settings (' + incompatibilities.join(', ') + ')';

  // Derived chart data. The moving-average + time-window slicing now live in
  // TelemetryPanel (A5 slice 4a); App keeps `scores` for the topbar stats below.
  const scores   = trainer.stats.episodeScores;
  const lengths  = trainer.stats.episodeLengths;
  const epsilons = trainer.stats.epsilons;

  const episodeCount = scores.length;
  const avgScore     = episodeCount > 0 ? scores.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, scores.length) : 0;
  // Spread on a long array (>~125k) throws RangeError, so reduce.
  // N12: `scores` is mutated in place by the trainer so the array reference
  // never changes — only `.length` actually moves. Drop `scores` from deps
  // (it was misleading), keep `scores.length` as the real change signal.
  const bestScore    = useMemo(() => {
    let mx = -Infinity;
    for (const v of scores) if (v > mx) mx = v;
    return episodeCount > 0 && Number.isFinite(mx) ? mx : 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scores.length, episodeCount]);
  const curEpsilon   = agent.hyper.epsilon;
  const pacman       = env.getPacmen()[0];
  // A1: ghost AI alternates scatter (flee to corners) / chase (hunt Pac). Read
  // at render time; re-reads on every `tick` (the only time the phase changes).
  const scatterPhase = env.isScatterPhase();

  // ── JSX ───────────────────────────────────────────────────
  return (
    <div className="app-layout">

      {/* ── Top Bar ──────────────────────────────────────── */}
      <TopBar
        version={VERSION}
        isTraining={isTraining}
        episodeCount={episodeCount}
        avgScore={avgScore}
        bestScore={bestScore}
        curEpsilon={curEpsilon}
        onReset={resetEnv}
        onToggleTraining={() => (isTraining ? stopTraining() : startTraining())}
      />

      {/* ── Main Grid ────────────────────────────────────── */}
      <main className={`main-grid${showCnnWebglBenchmark || showCnnTrainerSmoke ? ' has-cnn-benchmark' : ''}`}>

        {/* DEV-only: must sit above the three columns. A trailing 4th grid
            cell was clipped by .main-grid { overflow: hidden; height: 100vh }. */}
        {showCnnWebglBenchmark && CnnWebglBenchmarkPanel && (
          <Suspense fallback={<p className="cnn-benchmark-loading">Loading CNN benchmark…</p>}>
            <CnnWebglBenchmarkPanel />
          </Suspense>
        )}
        {showCnnTrainerSmoke && (
          <Suspense fallback={<p className="cnn-benchmark-loading">Loading CNN trainer smoke…</p>}>
            <CnnTrainerSmokePanel onClose={() => setShowCnnTrainerSmoke(false)} />
          </Suspense>
        )}

        {/* ── Col 1: Maze ──────────────────────────────── */}
        <EnvironmentPanel
          playerLabel={isTraining ? 'Training active learner' + routeStatus : mode === 'lookahead' ? (lookaheadCompatible ? 'Frozen seed-7 lookahead' : 'Lookahead paused — incompatible settings') : mode === 'ai' ? 'Watching active learner' + routeStatus : 'Human play'}
          canvasRef={canvasRef}
          mazeBodyRef={mazeBodyRef}
          env={env}
          viewMode={viewMode}
          setViewMode={setViewMode}
          episodeCount={episodeCount}
          scatterPhase={scatterPhase}
          numGhosts={params.numGhosts}
          maxEpisodeSteps={params.maxEpisodeSteps}
          pacScore={pacman?.score ?? 0}
          ghostsEatenCombo={pacman?.ghostsEatenCombo ?? 0}
        />

        {/* ── Col 2: Configuration ──────────────────────── */}
        <ConfigurationPanel
          rewardPreset={rewardPreset}
          onSaveParams={saveParams}
          initialEpsilon={initialEpsilon}
          tuningSlots={tuningSlots}
          tuningStatus={tuningStatus}
          onSaveTuning={saveTuning}
          onLoadTuning={loadTuning}
          onEditHyper={editHyper}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          mode={mode}
          setMode={changeMode}
          watchStatus={watchStatus}
          algorithm={algorithm}
          changeAlgorithm={changeAlgorithm}
          params={params}
          setParams={setParams}
          changeNumGhosts={changeNumGhosts}
          ghostAIType={params.ghostAIType}
          setGhostAIType={setGhostAIType}
          viewMode={viewMode}
          setViewMode={setViewMode}
          setGhostPersonality={setGhostPersonality}
          setRewardPreset={setRewardPreset}
          setReward={setReward}
          agent={agent}
          trainingSpeed={trainingSpeed}
          updateTrainingSpeed={updateTrainingSpeed}
          stepsPerFrame={stepsPerFrame}
          setStepsPerFrame={setStepsPerFrame}
          renderEveryNSteps={renderEveryNSteps}
          setRenderEveryNSteps={setRenderEveryNSteps}
          seed={seed}
          setSeed={setSeed}
          onOpenCnnSmoke={() => setShowCnnTrainerSmoke(true)}
          onResetQ={resetQ}
          onSavePolicy={savePolicy}
          onLoadPolicy={loadPolicy}
        />

        {/* ── Col 3: Telemetry ──────────────────────────── */}
        <TelemetryPanel
          scores={scores}
          lengths={lengths}
          epsilons={epsilons}
          curEpsilon={curEpsilon}
          trainingWins={trainer.stats.episodeWins}
          greedyEval={greedyEval?.trainer === trainer && greedyEval.params === params ? greedyEval : null}
          onEvaluate={() => {
            const games = 50;
            const result = trainer.evaluate(games);
            setGreedyEval({ trainer, params, captures: result.captures, timeouts: result.timeouts, wins: Math.round(result.winRate * games), games, episode: episodeCount });
          }}
          timeRange={timeRange}
          setTimeRange={setTimeRange}
        />

      </main>
    </div>
  );
}
