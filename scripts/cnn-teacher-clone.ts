/** Test whether direct teacher-action supervision transfers to greedy CNN play. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ACTIONS, type Action } from '../src/engine/types';
import { SeededRng } from '../src/engine/prng';
import { PacmanEnvironment } from '../src/env/environment';
import { CnnDqnAgent, CNN_GRID_HEIGHT, CNN_GRID_WIDTH, encodeCnnState } from '../src/rl/cnnDqn';
import { FrozenLookaheadPlayer, incompatibleLookahead } from '../src/rl/frozenPlayer';
import { DEFAULT_REWARD } from '../src/rl/rewardPresets';
import { tf } from '../src/rl/tfRuntime';
import { loadCnnCheckpoint, loadCnnWeights } from './cnn-checkpoint';
import { initializeBenchBackend } from './tensor-backend';

const [mode, out, confirmation, cloneDir] = process.argv.slice(2);
const recovery = mode === 'recovery-screen' || mode === 'recovery-smoke';
const corrections = recovery || mode === 'correction-screen' || mode === 'correction-smoke';
if ((!corrections && mode !== 'screen' && mode !== 'smoke') || !out || !confirmation || (corrections && !cloneDir)) {
  throw new Error('Usage: cnn-teacher-clone.ts MODE NEW_OUTPUT_DIR CONFIRMATION_DIR [CLONE_SCREEN_DIR]\n'
    + 'Modes: screen, smoke, correction-screen, correction-smoke, recovery-screen, recovery-smoke');
}
const smoke = mode.endsWith('smoke');
const cloneSource = corrections ? cloneDir : undefined;
const settings = {
  seeds: smoke ? [241] : [241, 251, 257],
  trainingGames: smoke ? 3 : 64,
  batch: 32,
  updates: smoke ? 8 : 2400,
  every: smoke ? 1 : 300,
  fullGames: smoke ? 2 : 40,
  endgames: smoke ? 2 : 20,
  trainingBase: 81_000_000,
  fullBase: recovery ? 97_000_000 : corrections ? 91_000_000 : 83_000_000,
  endgameBase: recovery ? 99_000_000 : corrections ? 93_000_000 : 85_000_000,
  correctionBase: recovery ? 101_000_000 : 95_000_000,
  recoveryStride: 4,
  correctionGames: smoke ? 4 : 32,
  correctionStride: 4,
  nearCaptureTicks: 4,
  nearExamplesPerBatch: 8,
  otherCorrectionsPerBatch: 8,
  learningRate: 0.001,
};
const observation = 'legacy';
const requestedBackend = process.env.PAC_CNN_BACKEND ?? (smoke ? 'cpu' : 'native-gpu');
const source = JSON.parse(readFileSync(join(confirmation, 'report.json'), 'utf8')) as {
  stage: string; passesEndgameGate: boolean; rows: { arm: string; seed: number }[];
};
if (source.stage !== 'demo-confirm' || !source.passesEndgameGate) throw new Error('Expected the completed demonstration confirmation');
if (cloneSource) {
  const initial = JSON.parse(readFileSync(join(cloneSource, 'report.json'), 'utf8')) as {
    mode: string; rows: { seed: number }[];
  };
  if (initial.mode !== 'screen' || settings.seeds.some(seed => !initial.rows.some(row => row.seed === seed))) {
    throw new Error('Expected final checkpoints from the original clone screen');
  }
}
const backend = await initializeBenchBackend(requestedBackend);
mkdirSync(out);
const git = promisify(execFile);
const { stdout: revision } = await git('git', ['rev-parse', 'HEAD']);
const { stdout: status } = await git('git', ['status', '--porcelain']);
const files = ['scripts/cnn-teacher-clone.ts', 'scripts/cnn-checkpoint.ts', 'src/rl/cnnDqn.ts',
  'src/rl/frozenLookahead.json', 'src/rl/frozenPlayer.ts', 'src/rl/lookahead.ts',
  'src/env/environment.ts', 'package-lock.json'];
const sha256 = Object.fromEntries(files.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')]));
writeFileSync(join(out, 'plan.json'), JSON.stringify({
  hypothesis: recovery
    ? 'Actions from successful teacher recoveries after the first correction improve unassisted full-board clears without reducing endgame clears.'
    : corrections
    ? 'Teacher corrections on learner-visited states improve unassisted full-board clears without reducing endgame clears.'
    : 'Direct supervision of successful teacher moves produces unassisted full-board clears on held-out seeds.',
  comparison: recovery
    ? 'Matched starting clones, batch sizes and updates. Both arms label successful recoveries. The control uses their first actions and the candidate uses later moves from those sequences.'
    : corrections
    ? 'Matched starting clone weights and update budgets. Control continues teacher-only supervision.'
    : 'Saved final teacher-trained DQN checkpoints on the same evaluation games; a capability screen, with different training budgets.',
  decision: corrections
    ? 'Over the final five checkpoints require higher pooled full-board clears and gains on at least two seed pairs. Neither held-out endgame clear rate may decline versus control, starting clones or frozen DQN.'
    : 'Require full-board clears on at least two CNN seeds over the final five checkpoints. Report whether 30- and 10-pellet clears stay within five points of the frozen reference.',
  mode, confirmation, cloneSource, settings, observation, backend, requestedBackend, node: process.version,
  threads: { intra: process.env.TF_NUM_INTRAOP_THREADS, inter: process.env.TF_NUM_INTEROP_THREADS },
  gitHead: revision.trim(), gitStatus: status.trim(), sha256,
}, null, 2));

const startedAt = performance.now();
const env = new PacmanEnvironment();
env.setParams({ reward: DEFAULT_REWARD });
const unsupported = incompatibleLookahead(env.params);
if (unsupported.length) throw new Error(`Unsupported teacher environment: ${unsupported.join(', ')}`);
type Example = { input: Float32Array; action: Action; legal: Action[] };
type Start = { gameSeed: number; snapshot?: PacmanEnvironment };
type Policy = (board: PacmanEnvironment) => Promise<Action>;
const examples: Example[] = [];
const validation: { board: PacmanEnvironment; action: Action }[] = [];
const trainingSeeds: number[] = [];
const from30: Start[] = [];
const from10: Start[] = [];
const full = Array.from({ length: settings.fullGames }, (_, i) => ({ gameSeed: settings.fullBase + i }));
const panels = { full, from30, from10 };
let teacherSteps = 0;
let teacherSearchSteps = 0;
let evalSteps = 0;
let evalTeacherSearchSteps = 0;

function teacherRollout(gameSeed: number, training: boolean) {
  env.reset(gameSeed);
  const teacher = new FrozenLookaheadPlayer(gameSeed ^ 0x541c, gameSeed ^ 0x32ed);
  const records: Example[] = [];
  const heldOut: { board: PacmanEnvironment; action: Action }[] = [];
  let at30: PacmanEnvironment | undefined;
  let at10: PacmanEnvironment | undefined;
  for (;;) {
    const legal = env.getLegalActionIndices();
    const { selected, calls } = teacher.decide(env);
    if (training && legal.length > 1 && env.stepCount % 2 === 0) {
      records.push({ input: encodeCnnState(env, observation).data, action: selected, legal });
    }
    if (!training && legal.length > 1 && env.stepCount % 20 === 0) {
      heldOut.push({ board: env.fork(), action: selected });
    }
    const turn = env.step(selected);
    teacherSteps++;
    teacherSearchSteps += calls;
    if (turn.done) {
      if (turn.info.pelletsLeft === 0) {
        if (training) {
          examples.push(...records);
          trainingSeeds.push(gameSeed);
        } else if (at30 && at10) {
          from30.push({ gameSeed, snapshot: at30 });
          from10.push({ gameSeed, snapshot: at10 });
          validation.push(...heldOut);
        }
      }
      return;
    }
    if (!training && turn.info.pelletsLeft === 30 && !at30) at30 = env.fork();
    if (!training && turn.info.pelletsLeft === 10 && !at10) at10 = env.fork();
  }
}

for (let i = 0; trainingSeeds.length < settings.trainingGames && i < settings.trainingGames * 8; i++) {
  teacherRollout(settings.trainingBase + i, true);
}
for (let i = 0; from10.length < settings.endgames && i < settings.endgames * 8; i++) {
  teacherRollout(settings.endgameBase + i, false);
}
if (trainingSeeds.length !== settings.trainingGames || from10.length !== settings.endgames
    || examples.length < settings.batch || !validation.length) {
  throw new Error('Could not collect the planned teacher data');
}

const unexpectedRandom = () => { throw new Error('Greedy CNN requested randomness'); };
const boardFromSpawn = new PacmanEnvironment();
boardFromSpawn.setParams({ ...env.params });
async function evaluate(policyForGame: (seed: number) => Policy, selectedPanels: Record<string, Start[]> = panels) {
  const results = [];
  for (const [name, cases] of Object.entries(selectedPanels)) {
    const games = [];
    for (const { gameSeed, snapshot } of cases) {
      const board = snapshot?.fork() ?? boardFromSpawn;
      if (!snapshot) board.reset(gameSeed);
      const policy = policyForGame(gameSeed);
      let minimumAlive = board.pelletsLeft;
      const initialStep = board.stepCount;
      for (;;) {
        const turn = board.step(await policy(board));
        evalSteps++;
        const { pelletsLeft, captured } = turn.info;
        if (!captured || pelletsLeft === 0) minimumAlive = Math.min(minimumAlive, pelletsLeft);
        if (!turn.done) continue;
        games.push({
          gameSeed, pelletsLeft, minimumAlive, steps: turn.info.step - initialStep,
          outcome: pelletsLeft === 0 ? 'clear' : captured ? 'capture' : 'timeout',
        });
        break;
      }
    }
    const n = games.length;
    results.push({
      name, games, n, clearRate: games.filter(game => game.outcome === 'clear').length / n,
      reach60: games.filter(game => game.minimumAlive <= 60).length / n,
      reach30: games.filter(game => game.minimumAlive <= 30).length / n,
      reach10: games.filter(game => game.minimumAlive <= 10).length / n,
    });
  }
  return results;
}

function runCnn(agent: CnnDqnAgent) {
  return evaluate(() => async board => agent.act(agent.encode(board), board.getLegalActionIndices(), unexpectedRandom));
}

async function teacherAgreement(agent: CnnDqnAgent) {
  let matches = 0;
  for (const { board, action } of validation) {
    const predicted = await agent.act(agent.encode(board), board.getLegalActionIndices(), unexpectedRandom);
    if (predicted === action) matches++;
  }
  return matches / validation.length;
}

async function collectCorrections(agent: CnnDqnAgent, round: number) {
  const nearCapture: Example[] = [];
  const other: Example[] = [];
  const recoveryFirst: Example[] = [];
  const recoverySequence: Example[] = [];
  const games = [];
  let probeSteps = 0;
  let searchSteps = 0;
  let recoverySteps = 0;
  let recoverySearchSteps = 0;
  let recoveryAttempts = 0;
  for (let i = 0; i < settings.correctionGames; i++) {
    const seed = settings.correctionBase + round * 100 + i;
    env.reset(seed);
    const teacher = new FrozenLookaheadPlayer(seed ^ 0x541c, seed ^ 0x32ed);
    const recent: (Example | undefined)[] = [];
    let disagreements = 0;
    let savedOther = 0;
    for (;;) {
      const state = agent.encode(env);
      const legal = env.getLegalActionIndices();
      const clone = await agent.act(state, legal, unexpectedRandom);
      const { selected, calls } = teacher.decide(env);
      searchSteps += calls;
      let example: Example | undefined;
      let safeBranch: PacmanEnvironment | undefined;
      let safeTerminal = false;
      if (selected !== clone) {
        disagreements++;
        probeSteps++;
        const branch = env.fork();
        const probe = branch.step(selected);
        if (!probe.info.captured || probe.info.pelletsLeft === 0) {
          example = { input: state.data, action: selected, legal };
          safeBranch = branch;
          safeTerminal = probe.done;
        }
      }
      if (example && env.stepCount % settings.correctionStride === 0) {
        other.push(example);
        savedOther++;
      }
      recent.push(example);
      if (recent.length > settings.nearCaptureTicks) recent.shift();
      const turn = env.step(clone);
      if (!turn.done) continue;
      const { step, pelletsLeft, captured } = turn.info;
      const near = captured && pelletsLeft > 0 ? recent.filter(label => label !== undefined) : [];
      nearCapture.push(...near);
      let recoveryCleared = false;
      let sequenceLabels = 0;
      if (recovery && captured && pelletsLeft > 0 && safeBranch && example) {
        recoveryAttempts++;
        const sequence: Example[] = [];
        let moves = 0;
        // The first teacher move has already been simulated on this branch.
        let done = safeTerminal;
        while (!done) {
          const { selected, calls } = teacher.decide(safeBranch);
          recoverySearchSteps += calls;
          const legal = safeBranch.getLegalActionIndices();
          if (legal.length > 1 && moves % settings.recoveryStride === 0) {
            sequence.push({ input: agent.encode(safeBranch).data, action: selected, legal });
          }
          done = safeBranch.step(selected).done;
          moves++;
        }
        recoverySteps += moves;
        recoveryCleared = safeBranch.pelletsLeft === 0;
        if (recoveryCleared) {
          recoveryFirst.push(example);
          recoverySequence.push(...sequence);
          sequenceLabels = sequence.length;
        }
      }
      games.push({ seed, step, pelletsLeft, captured, disagreements, nearCapture: near.length, other: savedOther,
        recoveryCleared, sequenceLabels });
      break;
    }
  }
  const stats = {
    games, trajectorySteps: games.reduce((sum, game) => sum + game.step, 0), probeSteps, searchSteps,
    nearCapture: nearCapture.length, other: other.length,
    recoverySteps, recoverySearchSteps, recoveryAttempts,
    recoveryClears: recoveryFirst.length, recoveryLabels: recoverySequence.length,
  };
  return { nearCapture, other, recoveryFirst, recoverySequence, stats };
}

type CorrectionBatch = Awaited<ReturnType<typeof collectCorrections>>;
type LabelMix = { nearCapture: number; other: number; teacher: number; recoveryFirst: number; recoverySequence: number };
function updateClone(
  agent: CnnDqnAgent, optimizer: tf.Optimizer, rng: SeededRng,
  correctionRng: SeededRng, labelsUsed: LabelMix, arm: string, pool?: CorrectionBatch,
) {
  const batch = settings.batch;
  const stride = CNN_GRID_HEIGHT * CNN_GRID_WIDTH * agent.inputPlanes;
  const inputs = new Float32Array(batch * stride);
  const masks = new Float32Array(batch * ACTIONS.length).fill(-1e9);
  const labels = new Int32Array(batch);
  const recoveryKey = arm === 'recovery-sequence' ? 'recoverySequence' : 'recoveryFirst';
  const poolKey = recovery && pool?.[recoveryKey].length ? recoveryKey : 'other';
  for (let index = 0; index < batch; index++) {
    let example = examples[rng.int(examples.length)];
    if (pool?.nearCapture.length && index < settings.nearExamplesPerBatch) {
      example = pool.nearCapture[correctionRng.int(pool.nearCapture.length)];
      labelsUsed.nearCapture++;
    } else if (pool?.[poolKey].length && index >= settings.nearExamplesPerBatch
        && index < settings.nearExamplesPerBatch + settings.otherCorrectionsPerBatch) {
      const bucket = pool[poolKey];
      example = bucket[correctionRng.int(bucket.length)];
      labelsUsed[poolKey]++;
    } else {
      labelsUsed.teacher++;
    }
    inputs.set(example.input, index * stride);
    labels[index] = example.action;
    for (const action of example.legal) masks[index * ACTIONS.length + action] = 0;
  }
  return tf.tidy(() => {
    const states = tf.tensor4d(inputs, [batch, CNN_GRID_HEIGHT, CNN_GRID_WIDTH, agent.inputPlanes]);
    const bias = tf.tensor2d(masks, [batch, ACTIONS.length]);
    const targets = tf.oneHot(tf.tensor1d(labels, 'int32'), ACTIONS.length);
    const loss = optimizer.minimize(() => {
      const logits = (agent.online.apply(states) as tf.Tensor2D).add(bias);
      return tf.losses.softmaxCrossEntropy(targets, logits);
    }, true);
    if (!loss) throw new Error('No supervised loss');
    const value = loss.dataSync()[0];
    if (!Number.isFinite(value)) throw new Error('Non-finite supervised loss');
    return value;
  });
}

const referenceSeeds = source.rows.filter(row => row.arm === 'teacher').map(row => row.seed);
const teacherFullBoard = await evaluate(gameSeed => {
  const teacher = new FrozenLookaheadPlayer(gameSeed ^ 0x541c, gameSeed ^ 0x32ed);
  return async board => {
    const { selected, calls } = teacher.decide(board);
    evalTeacherSearchSteps += calls;
    return selected;
  };
}, { full });
type Evaluation = Awaited<ReturnType<typeof evaluate>>;
const reference: { seed: number; weightsSha256: string; agreement: number; panels: Evaluation }[] = [];
for (const seed of smoke ? referenceSeeds.slice(0, 1) : referenceSeeds) {
  const { agent, weightsSha256 } = loadCnnCheckpoint(join(confirmation, `seed-${seed}-teacher`), 1_000_000);
  reference.push({ seed, weightsSha256, agreement: await teacherAgreement(agent), panels: await runCnn(agent) });
  agent.dispose();
}
type PanelMetrics = Pick<Evaluation[number], 'name' | 'clearRate' | 'reach60' | 'reach30' | 'reach10'>;
const initialClones: { seed: number; weightsSha256: string; panels: Evaluation }[] = [];
const rows: {
  seed: number; arm: string; trailingFive: PanelMetrics[];
  curve: { update: number; loss: number; agreement: number; panels: PanelMetrics[] }[];
}[] = [];
type Checkpoint = {
  update: number; loss: number; agreement: number; panels: Evaluation;
  labelsUsed: LabelMix;
};
const controlArm = recovery ? 'recovery-first' : 'teacher-only';
const candidateArm = recovery ? 'recovery-sequence' : corrections ? 'corrections' : 'clone';
const jobs = settings.seeds.flatMap(seed =>
  (corrections ? [controlArm, candidateArm] : [candidateArm]).map(arm => ({ seed, arm })));
for (const { seed, arm } of jobs) {
  const rng = new SeededRng(seed ^ 0x76b4);
  const correctionRng = new SeededRng(seed ^ 0x42ac);
  const agent = new CnnDqnAgent({ seed, epsilon: 0 }, observation);
  if (cloneSource) {
    const weightsSha256 = loadCnnWeights(agent, join(cloneSource, `seed-${seed}-online.f32`));
    if (arm === controlArm) initialClones.push({ seed, weightsSha256, panels: await runCnn(agent) });
  }
  const optimizer = tf.train.adam(settings.learningRate);
  const checkpoints: Checkpoint[] = [];
  for (let step = settings.every; step <= settings.updates; step += settings.every) {
    const round = step / settings.every - 1;
    const pool = recovery || arm === 'corrections' ? await collectCorrections(agent, round) : undefined;
    if (pool) {
      appendFileSync(join(out, 'collection.jsonl'), JSON.stringify({ seed, arm, round, ...pool.stats }) + '\n');
      console.log(`[clone] seed=${seed} arm=${arm} round=${round + 1} collected ${pool.nearCapture.length} near-capture and ${pool.other.length} other labels`
        + (recovery ? `, with ${pool.stats.recoveryClears}/${pool.stats.recoveryAttempts} teacher recoveries clearing` : ''));
    }
    const labelsUsed: LabelMix = { nearCapture: 0, other: 0, teacher: 0, recoveryFirst: 0, recoverySequence: 0 };
    let sumLoss = 0;
    for (let i = 0; i < settings.every; i++) {
      sumLoss += updateClone(agent, optimizer, rng, correctionRng, labelsUsed, arm, pool);
    }
    const result = {
      seed, arm, update: step, loss: sumLoss / settings.every, labelsUsed,
      agreement: await teacherAgreement(agent), panels: await runCnn(agent),
    };
    checkpoints.push(result);
    appendFileSync(join(out, 'checkpoints.jsonl'), JSON.stringify(result) + '\n');
    console.log(`[clone] seed=${seed} arm=${arm} updates=${step} full-board clears=${result.panels[0].clearRate * settings.fullGames}/${settings.fullGames}`);
  }
  const finalWindow = checkpoints.slice(-5);
  const trailingFive = Object.keys(panels).map((name, i) => {
    const average = (metric: Exclude<keyof PanelMetrics, 'name'>) =>
      finalWindow.reduce((sum, checkpoint) => sum + checkpoint.panels[i][metric], 0) / finalWindow.length;
    return { name, clearRate: average('clearRate'), reach60: average('reach60'), reach30: average('reach30'), reach10: average('reach10') };
  });
  const weights = agent.online.getWeights().map(weight => Buffer.from(new Float32Array(weight.dataSync()).buffer));
  const stem = corrections ? `seed-${seed}-${arm}` : `seed-${seed}`;
  writeFileSync(join(out, `${stem}-online.f32`), Buffer.concat(weights));
  rows.push({ seed, arm, trailingFive, curve: checkpoints.map(({ update, loss, agreement, labelsUsed, panels: values }) => ({
    update, loss, agreement, labelsUsed,
    panels: values.map(({ name, clearRate, reach60, reach30, reach10 }) => ({ name, clearRate, reach60, reach30, reach10 })),
  })) });
  optimizer.dispose();
  agent.dispose();
}
const candidates = rows.filter(row => row.arm === candidateArm);
const controls = rows.filter(row => row.arm === controlArm);
const averageRate = (values: { clearRate: number }[]) =>
  values.reduce((sum, value) => sum + value.clearRate, 0) / values.length;
const seedsWithFullBoardClears = candidates.filter(row => row.trailingFive[0].clearRate > 0).length;
const endgameDelta = Object.fromEntries(['from30', 'from10'].map((name, index) => {
  const panel = index + 1;
  const cloneRate = averageRate(candidates.map(row => row.trailingFive[panel]));
  const refRate = averageRate(reference.map(row => row.panels[panel]));
  return [name, cloneRate - refRate];
}));
const comparison = corrections ? [0, 1, 2].map(i => {
  const candidate = averageRate(candidates.map(row => row.trailingFive[i]));
  const control = averageRate(controls.map(row => row.trailingFive[i]));
  const starting = averageRate(initialClones.map(row => row.panels[i]));
  const frozenDqn = averageRate(reference.map(row => row.panels[i]));
  return { panel: candidates[0].trailingFive[i].name, candidate, control, starting, frozenDqn,
    deltaControl: candidate - control, deltaStarting: candidate - starting, deltaDqn: candidate - frozenDqn };
}) : [];
const improvedSeeds = corrections ? candidates.filter(candidate =>
  controls.some(control => control.seed === candidate.seed
    && candidate.trailingFive[0].clearRate > control.trailingFive[0].clearRate + 1e-10)).length : 0;
const retainsEndgame = corrections
  ? comparison.slice(1).every(panel => Math.min(panel.deltaControl, panel.deltaStarting, panel.deltaDqn) >= -1e-10)
  : Object.values(endgameDelta).every(delta => delta >= -0.05 - 1e-10);
const passesFullBoardScreen = !smoke && (corrections
  ? comparison[0].deltaControl > 1e-10 && improvedSeeds >= 2
  : seedsWithFullBoardClears >= 2);
writeFileSync(join(out, 'report.json'), JSON.stringify({
  mode, rows, teacherFullBoard, reference, initialClones, trainingSeeds, seedsWithFullBoardClears,
  endgameDelta, comparison, improvedSeeds, passesFullBoardScreen, retainsEndgame,
  passesScreen: passesFullBoardScreen && retainsEndgame,
  labeledStates: examples.length, validationStates: validation.length, teacherSteps, teacherSearchSteps,
  evalSteps, evalTeacherSearchSteps, wallSeconds: (performance.now() - startedAt) / 1000,
}, null, 2) + '\n');
