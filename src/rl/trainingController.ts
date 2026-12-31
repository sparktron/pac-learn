import { assertClean, checkGameSeeds } from '../bench/integrity';
import { SeededRng } from '../engine/prng';
import { type Action, type Vec2 } from '../engine/types';
import { supportsRouteGuard } from '../env/escapeRoutes';
import { PacmanEnvironment, type EnvParams } from '../env/environment';
import type { Observation } from '../env/observation';
import { type GreedyTieBreak, type QLearningAgent } from './qlearning';
import { LinearQLearningAgent } from './linearQlearning';
import { NO_ACTION_FILTER, type ActionSet, type ActionSets } from './actionSets';
import { DEFAULT_TRAINING_PRESET, initializeTrainingEpisode } from './trainingPreset';

/** The action set actually in force for a purpose: 'none' for the tabular
 *  agent and when the environment cannot support a route filter. */
export function effectiveActions(env: PacmanEnvironment, agent: QLearningAgent | LinearQLearningAgent,
  purpose: 'train' | 'play'): ActionSet {
  if (!(agent instanceof LinearQLearningAgent) || !supportsRouteGuard(env.params)) return 'none';
  return purpose === 'play' ? agent.playActions : agent.trainActions;
}

/** True when training explores and bootstraps over a filtered action set. */
export function guardedTraining(env: PacmanEnvironment, agent: QLearningAgent | LinearQLearningAgent): boolean {
  return effectiveActions(env, agent, 'train') !== 'none';
}

export function requestedActions(agent: QLearningAgent | LinearQLearningAgent): ActionSets {
  return agent instanceof LinearQLearningAgent
    ? { train: agent.trainActions, play: agent.playActions }
    : NO_ACTION_FILTER;
}

/** The requested training recipe picks the default. Opponent compatibility
 *  controls which filter can run without changing the TD update. */
export function trainingTdClip(agent: QLearningAgent | LinearQLearningAgent, override?: number): number {
  return override ?? (agent instanceof LinearQLearningAgent && agent.trainActions !== 'none'
    ? DEFAULT_TRAINING_PRESET.guardedTdClip : 0);
}

/** Candidate actions. 'train' (exploration and the Bellman target) uses the
 *  agent's trainActions; 'play' (greedy evaluation and watch) its playActions. */
export function policyActions(env: PacmanEnvironment, agent: QLearningAgent | LinearQLearningAgent,
  purpose: 'train' | 'play' = 'train'): Action[] {
  const set = effectiveActions(env, agent, purpose);
  return set === 'none' ? env.getLegalActionIndices() : env.getRouteActions(set);
}

/** What the agent sees and may do in the current state. A step computes this for
 *  the state it reaches, so the next step can use it instead of repeating it.
 *  Carry it only through one synchronous run of steps: a reset, manual move,
 *  settings change or loaded policy in between would make it stale. */
export interface Decision {
  obs: Observation;
  legal: Action[];
}

export interface TrainingStats {
  episodeScores: number[];
  episodeLengths: number[];
  epsilons: number[];
  episodeWins: number;
}

export interface EpisodeFrame {
  action: Action;
  reward: number;
  pacPos: { x: number; y: number };
  ghostPositions: Array<{ x: number; y: number }>;
}

export interface EpisodeRecording {
  seed: number;
  mazeId: string;
  frames: EpisodeFrame[];
  finalScore: number;
  finalLength: number;
}

export class TrainingController {
  private running = false;
  get isRunning(): boolean { return this.running; }
  private loopId = 0;
  private rng = new SeededRng(DEFAULT_TRAINING_PRESET.seed);
  readonly stats: TrainingStats = { episodeScores: [], episodeLengths: [], epsilons: [], episodeWins: 0 };
  private segment = 1;
  private segmentParams: EnvParams;
  private recordingEpisodes = false;
  private recordings: EpisodeRecording[] = [];
  private currentEpisodeFrames: EpisodeFrame[] = [];
  private episodeSeed = 0;

  constructor(
    private env: PacmanEnvironment,
    private agent: QLearningAgent | LinearQLearningAgent,
    private applyEpisodeParams?: () => void,
  ) { this.segmentParams = env.params; }

  get statsSegment(): number { return this.segment; }

  setSeed(seed: number): void {
    this.rng = new SeededRng(seed);
  }

  /** Record the seed used by an external reset for episode recordings. */
  setCurrentSeed(seed: number): void {
    this.episodeSeed = seed;
  }

  startEpisode(seed: number): void {
    this.agent.discardPendingTransitions();
    this.currentEpisodeFrames = [];
    this.episodeSeed = seed;
    this.applyEpisodeParams?.();
    if (this.segmentParams !== this.env.params) {
      this.segmentParams = this.env.params;
      this.segment += 1;
      this.resetStats();
    }
    initializeTrainingEpisode(this.env, seed, this.rng);
  }

  resetStats(): void {
    this.stats.episodeScores.length = 0;
    this.stats.episodeLengths.length = 0;
    this.stats.epsilons.length = 0;
    this.stats.episodeWins = 0;
  }

  /** One step from whatever state the board is in now. */
  singleStep(): void {
    this.step(null);
  }

  /** Returns the next decision, or null when the episode ended. */
  private step(decision: Decision | null): Decision | null {
    const obs = decision?.obs ?? this.env.observe();
    const legal = decision?.legal ?? policyActions(this.env, this.agent);
    const action = this.agent.act(obs, legal, () => this.rng.next());
    const res = this.env.step(action);
    const nextLegal: Action[] = res.done ? [] : policyActions(this.env, this.agent);
    const tdClip = trainingTdClip(this.agent);
    this.agent.update(obs, action, res.reward, res.obs, res.done, nextLegal, tdClip);

    // Record frame if recording
    if (this.recordingEpisodes) {
      this.currentEpisodeFrames.push({
        action,
        reward: res.reward,
        pacPos: { ...this.env.getPacmen()[0].pos },
        ghostPositions: this.env.ghosts.map((g) => ({ ...g.pos })),
      });
    }

    if (res.done) {
      // D5.5: dropped the per-episode console.log. It fired on every episode
      // completion — in headless max-speed training that's thousands of lines/sec
      // of I/O in the hot loop. Episode results are already in this.stats; the
      // bench does its own reporting.
      this.agent.endEpisode();
      this.stats.episodeScores.push(res.info.score);
      this.stats.episodeLengths.push(res.info.step);
      this.stats.epsilons.push(this.agent.hyper.epsilon);
      if (res.outcome === 'clear') this.stats.episodeWins += 1;

      // Save recording if enabled
      if (this.recordingEpisodes && this.currentEpisodeFrames.length > 0) {
        this.recordings.push({
          seed: this.episodeSeed,
          mazeId: this.env.params.mazeId,
          frames: this.currentEpisodeFrames,
          finalScore: res.info.score,
          finalLength: res.info.step,
        });
      }
      this.startEpisode(this.rng.int(1_000_000));
      return null;
    }
    return { obs: res.obs, legal: nextLegal };
  }

  runSteps(steps: number): void {
    let next: Decision | null = null;
    for (let i = 0; i < steps; i += 1) next = this.step(next);
  }

  start(
    getStepsPerFrame: () => number,
    renderEveryNSteps: () => number,
    onFrame: () => void,
    options: { getFrameIntervalMs?: () => number; getMaxFrameMs?: () => number } = {},
  ): void {
    this.running = true;
    const myId = ++this.loopId;
    let lastRunAt = 0;
    const loop = (now: number) => {
      if (!this.running || this.loopId !== myId) return;
      const frameIntervalMs = Math.max(0, options.getFrameIntervalMs?.() ?? 0);
      if (now - lastRunAt >= frameIntervalMs) {
        lastRunAt = now;
        const steps = Math.max(0, Math.floor(getStepsPerFrame()));
        const maxFrameMs = Math.max(0, options.getMaxFrameMs?.() ?? 0);
        const startedAt = performance.now();
        let rendered = false;
        let completedSteps = 0;
        let next: Decision | null = null; // never kept between frames
        for (let i = 0; i < steps; i += 1) {
          // Break promptly when stop() is called mid-frame. Without this,
          // max-speed mode could execute up to stepsPerFrame (1M) more
          // updates after the user clicked Stop before the outer rAF
          // tick caught up.
          if (!this.running || this.loopId !== myId) break;
          next = this.step(next);
          completedSteps = i + 1;
          if (completedSteps % Math.max(1, renderEveryNSteps()) === 0) {
            rendered = true;
            onFrame();
            next = null; // the callback may have changed the board or settings
          }
          if (maxFrameMs > 0 && performance.now() - startedAt >= maxFrameMs) break;
        }
        if (completedSteps > 0 && !rendered) onFrame();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
  }

  evaluate(
    episodes: number,
    evalSeed = 1_000_000,
    // Defaults to the agent's own validated tie-break rather than a single
    // shared constant: 'pellet' is a large win for the tabular agent and a
    // 6-point regression for the linear one (see defaultEvalTieBreak on each).
    tieBreak: GreedyTieBreak = this.agent.defaultEvalTieBreak,
  ): { avgScore: number; avgLength: number; winRate: number; captures: number; timeouts: number } {
    // Fail loud on a bad count instead of returning NaN: averages divide by
    // `episodes`, so 0 yields avgScore = 0/0 = NaN that silently poisons eval
    // metrics; a fractional count under-runs the loop. (Salvaged from PR #2.)
    if (!Number.isInteger(episodes) || episodes <= 0) {
      throw new Error('evaluate(): episodes must be a positive integer');
    }
    assertClean(checkGameSeeds([evalSeed, evalSeed + episodes - 1], 'evalSeed'), 'Invalid evaluation range');
    const env = new PacmanEnvironment();
    env.setParams(this.env.params);
    let score = 0;
    let len = 0;
    let wins = 0;
    let captures = 0;
    for (let i = 0; i < episodes; i += 1) {
      // Separate game and tie streams. One long game cannot shift later games.
      const gameSeed = evalSeed + i;
      const evalRng = new SeededRng(gameSeed ^ 0xE0A1);
      let obs = env.reset(gameSeed);
      let done = false;
      while (!done) {
        const legal = policyActions(env, this.agent, 'play');
        const action = this.agent.actGreedy(obs, legal, () => evalRng.next(), tieBreak);
        const res = env.step(action);
        obs = res.obs;
        done = res.done;
        if (done) {
          score += res.info.score;
          len += res.info.step;
          if (res.outcome === 'capture') captures += 1;
          else if (res.outcome === 'clear') wins += 1;
        }
      }
    }
    return { avgScore: score / episodes, avgLength: len / episodes, winRate: wins / episodes, captures, timeouts: episodes - wins - captures };
  }

  setRecording(enabled: boolean): void {
    this.recordingEpisodes = enabled;
    if (!enabled) this.currentEpisodeFrames = []; // Clear partial episode on disable
  }

  exportRecordings(): string {
    return JSON.stringify(this.recordings, null, 2);
  }

  clearRecordings(): void {
    this.recordings = [];
  }

  getRecordingCount(): number {
    return this.recordings.length;
  }

  getLatestRecording(): EpisodeRecording | null {
    return this.recordings.length > 0 ? this.recordings[this.recordings.length - 1] : null;
  }

  replayRecording(recording: EpisodeRecording): { positions: Array<{ pac: Vec2; ghosts: Vec2[] }> } {
    // Clone frame objects on push so consumers (e.g. the canvas renderer's
    // tunnel-wrap clamps) can't mutate the recording in place — that would
    // make a second replay of the same recording show different positions.
    const positions: Array<{ pac: Vec2; ghosts: Vec2[] }> = [];
    for (const frame of recording.frames) {
      positions.push({
        pac: { ...frame.pacPos },
        ghosts: frame.ghostPositions.map((g) => ({ ...g })),
      });
    }
    return { positions };
  }
}
