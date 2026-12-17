/**
 * Isolated T6 full-grid CNN Double-DQN bench.
 *
 * Uses the same PacmanEnvironment and CnnDqnAgent as the browser path, but does
 * not touch the production linear trainer. A run writes standard panel metrics
 * plus TensorFlow backend, throughput, update count, and tensor memory.
 *
 * Example:
 *   ./node_modules/.bin/vite-node scripts/cnn-bench.ts -- episodes=2000 \
 *     evalEpisodes=50 evalPanels=1000000,2000000,3000000,4000000
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { reverseAction, type Action } from '../src/engine/types';
import { DEFAULT_REWARD, REWARD_PRESETS, type RewardConfig } from '../src/rl/rewardPresets';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { percentile } from '../src/rl/benchMetrics';
import { CnnDqnAgent, CNN_DQN_DEFAULTS, DEFAULT_CNN_OBSERVATION, parseCnnObservation } from '../src/rl/cnnDqn';
import { tf } from '../src/rl/tfRuntime';
import { initializeBenchBackend } from './tensor-backend';

const args = new Map<string, string>();
for (const raw of process.argv.slice(2)) {
  if (raw === '--') continue;
  const equals = raw.indexOf('=');
  if (equals <= 0) throw new Error(`arguments must use key=value; received ${raw}`);
  args.set(raw.slice(0, equals), raw.slice(equals + 1));
}
const num = (key: string, fallback: number): number => {
  const value = args.get(key);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${key}=${value} is not finite`);
  return parsed;
};
const integer = (key: string, fallback: number, min: number): number => {
  const value = num(key, fallback);
  if (!Number.isInteger(value) || value < min) throw new Error(`${key} must be an integer >= ${min}; received ${value}`);
  return value;
};

const episodes = integer('episodes', 2_000, 1);
const stepLimit = args.has('trainingSteps') ? integer('trainingSteps', 1, 1) : Infinity;
const wallMs = args.has('trainingSeconds') ? num('trainingSeconds', 1) * 1000 : Infinity;
if (!(wallMs > 0)) throw new Error('trainingSeconds must be positive');
const reportEverySteps = integer('reportEverySteps', 0, 0);
const evalEpisodes = integer('evalEpisodes', 50, 0); // zero is a runner-throughput smoke.
const seed = integer('seed', 7, 0);
const maxSteps = integer('maxSteps', 1_000, 1);
const trainEvery = integer('trainEvery', 128, 1);
const warmupTransitions = integer('warmupTransitions', CNN_DQN_DEFAULTS.batchSize, 1);
const captureExamples = (args.get('captureExamples') ?? '0') === '1';
const outDir = resolve(args.get('outDir') ?? `bench-out/${new Date().toISOString().replace(/[:.]/g, '-')}-cnn`);
const evalPanels = (args.get('evalPanels') ?? '1000000,2000000,3000000,4000000')
  .split(',').map((value) => Number(value.trim()));
if (evalPanels.some((value) => !Number.isInteger(value))) throw new Error('evalPanels must be comma-separated integers');

const hyper = {
  ...CNN_DQN_DEFAULTS,
  gamma: num('gamma', CNN_DQN_DEFAULTS.gamma),
  epsilon: num('eps', CNN_DQN_DEFAULTS.epsilon),
  epsilonDecay: num('epsDecay', CNN_DQN_DEFAULTS.epsilonDecay),
  epsilonMin: num('epsMin', CNN_DQN_DEFAULTS.epsilonMin),
  learningRate: num('learningRate', CNN_DQN_DEFAULTS.learningRate),
  replayCapacity: integer('replayCapacity', CNN_DQN_DEFAULTS.replayCapacity, 1),
  batchSize: integer('batchSize', CNN_DQN_DEFAULTS.batchSize, 1),
  targetSyncSteps: integer('targetSyncSteps', CNN_DQN_DEFAULTS.targetSyncSteps, 1),
  seed,
};
if (warmupTransitions < hyper.batchSize) throw new Error('warmupTransitions must be at least batchSize');

// Keep unvalidated CNN rewards out of the production preset list.
const candidateRewards: Record<string, RewardConfig> = {
  'less-ghost-bonus': { ...DEFAULT_REWARD, ghostEatReward: 0 },
  'capture-penalty-120': { ...DEFAULT_REWARD, deathPenalty: -120 },
};
const presets = { ...REWARD_PRESETS, ...candidateRewards };
const preset = args.get('preset') ?? 'default';
if (!Object.prototype.hasOwnProperty.call(presets, preset)) throw new Error(`Unknown reward preset '${preset}'. Choose ${Object.keys(presets).join(', ')}.`);
const trainingReward = { ...presets[preset] };
for (const key of args.keys()) {
  if (!key.startsWith('reward.')) continue;
  const field = key.slice('reward.'.length) as keyof RewardConfig;
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_REWARD, field)) throw new Error(`Unknown reward field '${field}'`);
  trainingReward[field] = num(key, trainingReward[field]);
}

const observation = parseCnnObservation(args.get('observation') ?? DEFAULT_CNN_OBSERVATION);
const numGhosts = integer('ghosts', 2, 0);
if (observation === 'heading-identity' && numGhosts > 2) throw new Error('heading-identity supports at most two ghosts');
const env = new PacmanEnvironment();
env.setParams({ mazeId: args.get('maze') ?? 'pacman-classic', numGhosts, maxEpisodeSteps: maxSteps, reward: trainingReward });
const rng = new SeededRng(seed);
// Dec 8 seed-7 100k screen: full-board eval score 674.61 vs 234.00 at .9; both zero wins.
const endgameCurriculum = num('endgameCurriculum', 0);
if (endgameCurriculum < 0 || endgameCurriculum > 1) throw new Error('endgameCurriculum must be in [0, 1]');
const fixedEndgameMix = num('fixedEndgameMix', 0);
const teacherFinishMix = num('teacherFinishMix', 0);
const teacherBridge = num('teacherBridge', 0);
const fullBoardTeacherMix = num('fullBoardTeacherMix', 0);
const checkpointEvery = integer('checkpointEvery', 0, 0);
const fixturePath = args.get('endgameFixtures');
if (fixedEndgameMix < 0 || fixedEndgameMix > 1 || (fixedEndgameMix > 0 && (!fixturePath || endgameCurriculum > 0))) {
  throw new Error('fixedEndgameMix must be in [0, 1] and requires a fixture bank with no synthetic curriculum');
}
if (teacherFinishMix < 0 || teacherFinishMix > 1 || (teacherFinishMix > 0 && fixedEndgameMix === 0)) {
  throw new Error('teacherFinishMix must be in [0, 1] and requires fixed endgame training starts');
}
if (![0, 1].includes(teacherBridge) || (teacherBridge && (teacherFinishMix <= 0 || teacherFinishMix >= 1))) {
  throw new Error('teacherBridge must be 0 or 1 and requires a mix of teacher finishes and self-play');
}
if (fullBoardTeacherMix < 0 || fullBoardTeacherMix > 1
    || (fullBoardTeacherMix > 0 && (!fixturePath || fixedEndgameMix >= 1 || endgameCurriculum > 0))) {
  throw new Error('fullBoardTeacherMix must be in [0, 1] and requires a fixture bank and full-board starts');
}
const requestedBackend = args.get('backend') ?? 'cpu';


interface PanelResult {
  panel: number;
  avgScore: number;
  avgLength: number;
  wins: number;
  winRate: number;
  minPelletsLeft: number;
  plP5: number;
  meanPelletsLeft: number;
  captures: number;
  timeouts: number;
  reversals: number;
  steps: number;
  games: number;
  reach30: number;
  reach10: number;
  reach60: number;
  outcomes?: GameOutcome[];
}

type GameOutcome = {
  seed: number;
  score: number;
  steps: number;
  pelletsLeft: number;
  outcome: 'clear' | 'capture' | 'timeout';
};
type Fixture = { seed: number; remaining: number; actions: Action[]; finish?: Action[]; movesTo10?: number };
type Snapshot = { seed: number; env: PacmanEnvironment; finish?: Action[]; movesTo10?: number; wholeGame?: Action[] };

function loadEndgames(path: string) {
  const { groups } = JSON.parse(readFileSync(path, 'utf8')) as {
    groups: Record<'train30' | 'train10' | 'eval30' | 'eval10', { fixtures: Fixture[] }>;
  };
  let replaySteps = 0;
  const seen = new Set<number>();
  function replay(fixtures: Fixture[], remaining: number, training: boolean): Snapshot[] {
    if (!fixtures.length) throw new Error(`Empty fixture group at ${remaining} pellets`);
    return fixtures.map(({ seed, actions, remaining: expected, finish, movesTo10 }) => {
      if (seen.has(seed) || expected !== remaining) throw new Error(`Unexpected fixture ${seed}`);
      seen.add(seed);
      const snapshot = new PacmanEnvironment();
      snapshot.setParams({ ...env.params, reward: training ? trainingReward : DEFAULT_REWARD });
      snapshot.reset(seed);
      for (const action of actions) {
        if (!snapshot.getLegalActionIndices().includes(action)) throw new Error(`Illegal fixture action on seed ${seed}`);
        const turn = snapshot.step(action);
        replaySteps++;
        if (turn.done) throw new Error(`Fixture ${seed} terminated during replay`);
      }
      if (snapshot.pelletsLeft !== expected) throw new Error(`Fixture ${seed} has the wrong pellet count`);
      if (finish && (!training || !finish.length)) throw new Error(`Invalid teacher finish on seed ${seed}`);
      if (movesTo10 !== undefined && (remaining !== 30 || !finish || !Number.isInteger(movesTo10)
          || movesTo10 < 1 || movesTo10 >= finish.length)) {
        throw new Error(`Invalid teacher bridge on seed ${seed}`);
      }
      const wholeGame = fullBoardTeacherMix > 0 && remaining === 30 && finish ? [...actions, ...finish] : undefined;
      return { seed, env: snapshot, finish, movesTo10, wholeGame };
    });
  }
  const train30 = replay(groups.train30.fixtures, 30, true);
  const train10 = replay(groups.train10.fixtures, 10, true);
  const eval30 = replay(groups.eval30.fixtures, 30, false);
  const eval10 = replay(groups.eval10.fixtures, 10, false);
  return { train30, train10, eval30, eval10, replaySteps };
}

const evaluatePanel = async (agent: CnnDqnAgent, panel: number, snapshots?: Snapshot[]): Promise<PanelResult> => {
  const fullBoard = new PacmanEnvironment();
  fullBoard.setParams({ ...env.params, reward: DEFAULT_REWARD });
  const previousEpsilon = agent.hyper.epsilon;
  agent.hyper.epsilon = 0;
  const evalRng = new SeededRng(0xE0A1);
  let score = 0;
  let length = 0;
  let wins = 0;
  let captures = 0;
  let reversals = 0;
  let reach30 = 0;
  let reach10 = 0;
  let reach60 = 0;
  const outcomes: GameOutcome[] | undefined = checkpointEvery > 0 ? [] : undefined;
  const pellets: number[] = [];
  const games = snapshots?.length ?? evalEpisodes;
  try {
    for (let i = 0; i < games; i += 1) {
      const snapshot = snapshots?.[i];
      const gameSeed = snapshot?.seed ?? panel + i;
      const evalEnv = snapshot?.env.fork() ?? fullBoard;
      if (!snapshot) evalEnv.reset(gameSeed);
      const initialStep = evalEnv.stepCount;
      const initialScore = evalEnv.getPacmen()[0].score;
      let reached30 = evalEnv.pelletsLeft <= 30;
      let reached10 = evalEnv.pelletsLeft <= 10;
      let reached60 = evalEnv.pelletsLeft <= 60;
      let done = false;
      let previousAction: Action | undefined;
      while (!done) {
        const action = await agent.act(agent.encode(evalEnv), evalEnv.getLegalActionIndices(), () => evalRng.next());
        if (previousAction !== undefined && action === reverseAction(previousAction)) reversals++;
        previousAction = action;
        const result = evalEnv.step(action);
        done = result.done;
        const { pelletsLeft, captured } = result.info;
        if (!captured || pelletsLeft === 0) {
          reached30 ||= pelletsLeft <= 30;
          reached10 ||= pelletsLeft <= 10;
          reached60 ||= pelletsLeft <= 60;
        }
        if (done) {
          const gameScore = result.info.score - initialScore;
          const steps = result.info.step - initialStep;
          score += gameScore;
          length += steps;
          pellets.push(pelletsLeft);
          if (pelletsLeft === 0) wins++;
          else if (captured) captures++;
          if (reached30) reach30++;
          if (reached10) reach10++;
          if (reached60) reach60++;
          outcomes?.push({
            seed: gameSeed, score: gameScore, steps, pelletsLeft,
            outcome: pelletsLeft === 0 ? 'clear' : captured ? 'capture' : 'timeout',
          });
        }
      }
    }
  } finally {
    agent.hyper.epsilon = previousEpsilon;
  }
  pellets.sort((a, b) => a - b);
  return {
    panel,
    avgScore: score / games,
    avgLength: length / games,
    wins,
    winRate: wins / games,
    minPelletsLeft: pellets[0] ?? 0,
    plP5: percentile(pellets, 0.05),
    meanPelletsLeft: pellets.reduce((sum, remaining) => sum + remaining, 0) / games,
    captures,
    timeouts: games - wins - captures,
    reversals,
    steps: length,
    games,
    reach30,
    reach10,
    reach60,
    outcomes,
  };
};

const main = async (): Promise<void> => {
  mkdirSync(outDir, { recursive: true });
  const backend = await initializeBenchBackend(requestedBackend);
  const agent = new CnnDqnAgent(hyper, observation);
  const setupStartedAt = performance.now();
  const fixtures = fixturePath ? loadEndgames(fixturePath) : undefined;
  if (teacherFinishMix > 0 && (!fixtures || ![...fixtures.train10, ...fixtures.train30].some(snapshot => snapshot.finish))) {
    throw new Error('This fixture bank has no successful teacher finishes. Regenerate it.');
  }
  if (teacherBridge && !fixtures?.train30.some(snapshot => snapshot.movesTo10 !== undefined)) {
    throw new Error('This fixture bank has no 30-to-10 teacher routes. Regenerate it.');
  }
  const fullGameBank = fixtures?.train30.flatMap(snapshot =>
    snapshot.wholeGame ? [{ seed: snapshot.seed, actions: snapshot.wholeGame }] : []) ?? [];
  if (fullBoardTeacherMix > 0 && fullGameBank.length === 0) {
    throw new Error('This fixture bank has no complete teacher games. Regenerate it.');
  }
  const fixtureSetupSec = (performance.now() - setupStartedAt) / 1000;
  const fixtureRng = new SeededRng(seed ^ 0x5d9202);
  const teacherRng = new SeededRng(seed ^ 0x7c02e1);
  const fullGameRng = new SeededRng(seed ^ 0x434a93);
  const startedAt = performance.now();
  let evaluationMs = 0;
  let evalSteps = 0;
  let lastCheckpoint: Awaited<ReturnType<typeof evaluateCheckpoint>> | undefined;
  const curve = join(outDir, 'checkpoints.jsonl');
  if (checkpointEvery > 0) writeFileSync(curve, '');
  async function evaluateCheckpoint(steps: number) {
    const started = performance.now();
    const panels: PanelResult[] = [];
    if (evalEpisodes > 0) for (const panel of evalPanels) panels.push(await evaluatePanel(agent, panel));
    const endgames = fixtures ? {
      from30: await evaluatePanel(agent, 30, fixtures.eval30),
      from10: await evaluatePanel(agent, 10, fixtures.eval10),
    } : undefined;
    evaluationMs += performance.now() - started;
    evalSteps += panels.reduce((sum, panel) => sum + panel.steps, 0)
      + (endgames ? endgames.from30.steps + endgames.from10.steps : 0);
    const checkpoint = { trainingSteps: steps, panels, endgames, evaluationSteps: evalSteps };
    if (checkpointEvery > 0) appendFileSync(curve, JSON.stringify(checkpoint) + '\n');
    return checkpoint;
  }
  let totalSteps = 0;
  let updates = 0;
  let captureProbeSteps = 0;
  let captureTransitions = 0;
  let trainingWins = 0;
  let fixtureEpisodes = 0;
  let fixtureWins = 0;
  let fixtureTrainingSteps = 0;
  let teacherEpisodes = 0;
  let teacherClears = 0;
  let teacherSteps = 0;
  let bridgeStarts = 0;
  let bridgeHandoffs = 0;
  let bridgeSteps = 0;
  let fullTeacherStarts = 0;
  let fullTeacherClears = 0;
  let fullTeacherSteps = 0;
  let lastLoss: number | null = null;

  let completedEpisodes = 0;
  let episodesStarted = 0;
  const withinBudget = () => totalSteps < stepLimit && performance.now() - startedAt - evaluationMs < wallMs;
  for (let episode = 0; episode < episodes && withinBudget(); episode += 1) {
    episodesStarted++;
    env.reset(rng.int(1_000_000));
    if (rng.next() < endgameCurriculum) env.clearPelletsTo(0.10 + rng.next() * 0.15, () => rng.next());
    const fromFixture = fixtures && fixedEndgameMix > 0 && fixtureRng.next() < fixedEndgameMix;
    let trainingEnv = env;
    let teacherFinish: Action[] | undefined;
    let bridge = false;
    let fullTeacher = false;
    let teacherTurn = 0;
    if (fixtures && fromFixture) {
      const pool = fixtureRng.next() < 0.5 ? fixtures.train10 : fixtures.train30;
      const snapshot = pool[fixtureRng.int(pool.length)];
      trainingEnv = snapshot.env.fork();
      fixtureEpisodes++;
      if (snapshot.finish && teacherFinishMix > 0 && teacherRng.next() < teacherFinishMix) {
        teacherFinish = snapshot.finish;
        teacherEpisodes++;
      } else if (teacherBridge && snapshot.finish && snapshot.movesTo10 !== undefined) {
        teacherFinish = snapshot.finish.slice(0, snapshot.movesTo10);
        bridge = true;
        bridgeStarts++;
      }
    } else if (fullBoardTeacherMix > 0 && fullGameRng.next() < fullBoardTeacherMix) {
      const demonstration = fullGameBank[fullGameRng.int(fullGameBank.length)];
      trainingEnv.reset(demonstration.seed);
      teacherFinish = demonstration.actions;
      fullTeacher = true;
      fullTeacherStarts++;
    }
    let done = false;
    while (!done && withinBudget()) {
      const state = agent.encode(trainingEnv);
      const legal = trainingEnv.getLegalActionIndices();
      const action = teacherFinish ? teacherFinish[teacherTurn++] : await agent.act(state, legal, () => rng.next());
      if (teacherFinish && !legal.includes(action)) throw new Error('Teacher finish did not replay a legal action');
      if (captureExamples) {
        const { x, y } = trainingEnv.getPacmen()[0].pos;
        const nearbyGhost = trainingEnv.ghosts.some(ghost => !ghost.inBox
          && Math.abs(ghost.pos.x - x) + Math.abs(ghost.pos.y - y) <= 2);
        if (nearbyGhost) {
          for (const alternative of legal) {
            if (alternative === action) continue;
            const branch = trainingEnv.fork();
            const outcome = branch.step(alternative);
            captureProbeSteps++;
            if (!outcome.info.captured) continue;
            agent.observe({
              state, action: alternative, reward: outcome.reward, nextState: agent.encode(branch),
              done: true, nextLegalActions: [],
            });
            captureTransitions++;
          }
        }
      }
      const result = trainingEnv.step(action);
      if (teacherFinish) {
        const lastMove = teacherTurn === teacherFinish.length;
        if (bridge) {
          bridgeSteps++;
          if (result.done || (lastMove && result.info.pelletsLeft !== 10)) {
            throw new Error('Teacher route did not reproduce its 10-pellet handoff');
          }
          if (lastMove) {
            teacherFinish = undefined;
            bridgeHandoffs++;
          }
        } else {
          if (fullTeacher) fullTeacherSteps++;
          else teacherSteps++;
          if (result.done !== lastMove || (lastMove && result.info.pelletsLeft !== 0)) {
            throw new Error('Teacher finish did not reproduce its recorded clear');
          }
          if (lastMove) {
            if (fullTeacher) fullTeacherClears++;
            else teacherClears++;
          }
        }
      }
      const nextLegal = result.done ? [] : trainingEnv.getLegalActionIndices();
      agent.observe({ state, action, reward: result.reward, nextState: agent.encode(trainingEnv), done: result.done, nextLegalActions: nextLegal });
      totalSteps += 1;
      if (fromFixture) fixtureTrainingSteps++;
      if (totalSteps % trainEvery === 0 && agent.replay.size >= warmupTransitions
          && (!captureExamples || totalSteps >= warmupTransitions)) {
        lastLoss = await agent.learn(() => rng.next());
        if (lastLoss !== null) updates += 1;
      }
      if (reportEverySteps > 0 && totalSteps % reportEverySteps === 0) {
        console.log(`[progress] steps=${totalSteps} updates=${updates} wins=${trainingWins} elapsed=${((performance.now() - startedAt) / 1000).toFixed(0)}s`);
      }
      done = result.done;
      if (done && result.info.pelletsLeft === 0) {
        trainingWins++;
        if (fromFixture) fixtureWins++;
      }
      if (checkpointEvery > 0 && totalSteps % checkpointEvery === 0) {
        lastCheckpoint = await evaluateCheckpoint(totalSteps);
      }
    }
    if (done) { agent.endEpisode(); completedEpisodes++; }
  }

  const trainingSec = (performance.now() - startedAt - evaluationMs) / 1000;
  if (args.get('saveWeights') === '1') {
    const weights = agent.online.getWeights().map(t => Buffer.from(new Float32Array(t.dataSync()).buffer));
    writeFileSync(join(outDir, 'online.f32'), Buffer.concat(weights));
  }
  const finalCheckpoint = lastCheckpoint?.trainingSteps === totalSteps
    ? lastCheckpoint : await evaluateCheckpoint(totalSteps);
  const { panels, endgames } = finalCheckpoint;
  const elapsedSec = (performance.now() - startedAt) / 1_000;
  const memory = tf.memory();
  writeFileSync(join(outDir, 'evals.csv'), [
    'episode,avgScore,avgLength,winRate,wins,minPelletsLeft,pl_p5,panel,meanPelletsLeft,captures,timeouts,reversals,steps',
    ...panels.map((panel) => `${completedEpisodes},${panel.avgScore.toFixed(2)},${panel.avgLength.toFixed(2)},${panel.winRate.toFixed(6)},${panel.wins},${panel.minPelletsLeft},${panel.plP5.toFixed(3)},${panel.panel},${panel.meanPelletsLeft.toFixed(3)},${panel.captures},${panel.timeouts},${panel.reversals},${panel.steps}`),
    '',
  ].join('\n'));
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify({
    config: { preset, trainingReward, evaluationReward: DEFAULT_REWARD, observation, episodes, evalEpisodes, evalPanels, seed, maxSteps, trainEvery, warmupTransitions, endgameCurriculum, captureExamples, fixedEndgameMix, teacherFinishMix, teacherBridge, fullBoardTeacherMix, fixturePath, checkpointEvery, hyper: agent.hyper },
    runtime: { backend, requestedBackend, elapsedSec, environmentStepsPerSec: totalSteps / Math.max(elapsedSec, 0.001), updates, updatesPerSec: updates / Math.max(elapsedSec, 0.001), tensorMemory: memory },
    totalSteps, trainingSec, captureProbeSteps, captureTransitions, completedEpisodes, episodesStarted, stepLimit, wallMs,
    trainingWins, fixtureEpisodes, fixtureWins, fixtureTrainingSteps,
    teacherEpisodes, teacherClears, teacherSteps,
    bridgeStarts, bridgeHandoffs, bridgeSteps,
    fullTeacherStarts, fullTeacherClears, fullTeacherSteps,
    fixtureReplaySteps: fixtures?.replaySteps ?? 0, fixtureSetupSec, evalSteps,
    endgames,
    trainingWinRate: trainingWins / Math.max(1, completedEpisodes),
    lastLoss,
    panels,
  }, null, 2));
  console.log(`[cnn-bench] backend=${backend} requestedBackend=${requestedBackend} steps=${totalSteps} updates=${updates} sps=${(totalSteps / Math.max(elapsedSec, 0.001)).toFixed(1)} tensors=${memory.numTensors} outDir=${outDir}`);
  agent.dispose();
};

main().catch((error: unknown) => {
  console.error('[cnn-bench] failed:', error);
  process.exitCode = 1;
});
