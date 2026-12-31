/** Phase-1 forensic replay of guarded-linear failures (offline diagnostics only).
 *   vite-node scripts/failure-forensics.ts -- OUT_DIR POLICY.json SEED [SEED ...]
 *
 * Replays each game exactly as scripts/route-study.ts does (guarded greedy
 * policy, ties from seed ^ 0xE0A1), records every decision, and runs
 * retrospective simulator branches. Branches marked "exact" copy the live
 * RNG and therefore see the realized future: they are diagnostics, never a
 * production decision rule. "Independent" branches resample ghost skips. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SeededRng } from '../src/engine/prng';
import { DIRECTIONS } from '../src/engine/types';
import { PacmanEnvironment } from '../src/env/environment';
import { EscapeRoutes } from '../src/env/escapeRoutes';
import { extractFeatures } from '../src/rl/linearQlearning';
import { buildLinearAgent, preparePolicyEnv } from '../src/rl/policySchema';

const [outDir, policyPath, ...seedArgs] = process.argv.slice(2);
if (!outDir || !policyPath || !seedArgs.length) throw new Error('Expected OUT_DIR POLICY.json SEED...');
const policy = JSON.parse(readFileSync(policyPath, 'utf8'));
const loaded = buildLinearAgent(policy, { hyper: policy.hyper });
const { agent } = loaded;
const weights = policy.weights[0];
mkdirSync(outDir, { recursive: true });

type Env = PacmanEnvironment;
const priv = (env: Env) => env as unknown as { phaseTimer: number; phaseDuration: number; pacLastDir: string; pacDesiredDir: string; lastAction: number; powerPelletsLeft: number };
let graph: EscapeRoutes | null = null;
const depthsOf = (env: Env) => {
  graph ??= new EscapeRoutes(env.world);
  return graph.depths(env.world, env.getPacmen()[0].pos, env.ghosts, env.pelletsLeft, env.isScatterPhase());
};
const decide = (env: Env, ties: SeededRng) =>
  agent.actGreedy(env.observe(), env.getRouteActions(), () => ties.next());

/** True maze distance (Pac-Man traversal) from every ghost to Pac-Man. */
function mazeDistance(env: Env, from: { x: number; y: number }, to: { x: number; y: number }) {
  const { width, height } = env.world;
  const seen = new Int16Array(width * height).fill(-1);
  const q = [from.y * width + from.x];
  seen[q[0]] = 0;
  for (let i = 0; i < q.length; i++) {
    const t = q[i], x = t % width, y = Math.floor(t / width);
    if (x === to.x && y === to.y) return seen[t];
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const nx = (x + dx + width) % width, ny = y + dy;
      if (ny < 0 || ny >= height || env.world.isWall(nx, ny)) continue;
      const n = ny * width + nx;
      if (seen[n] < 0) { seen[n] = seen[t] + 1; q.push(n); }
    }
  }
  return -1;
}

function stateKey(env: Env) {
  const p = env.getPacmen()[0].pos, s = priv(env);
  return [p.x, p.y, s.pacDesiredDir, s.lastAction, env.pelletsLeft, s.powerPelletsLeft,
    ...env.ghosts.flatMap(g => [g.pos.x, g.pos.y, g.lastDir, +g.pendingReverse, g.edibleTimer, +g.inBox, g.releaseDelay])].join(',');
}
/** Position-only key used for loop detection (ignores pellets and timers). */
const loopKey = (env: Env) => {
  const p = env.getPacmen()[0].pos;
  return [p.x, p.y, ...env.ghosts.flatMap(g => [g.pos.x, g.pos.y, g.lastDir])].join(',');
};

function play(env: Env, ties: SeededRng, limit = Infinity) {
  for (let n = 0; n < limit; n++) {
    const r = env.step(decide(env, ties));
    if (r.done) return { outcome: r.info.captured ? 'capture' : r.info.pelletsLeft === 0 ? 'clear' : 'timeout', step: r.info.step, left: r.info.pelletsLeft };
  }
  return { outcome: 'alive', step: env.stepCount, left: env.pelletsLeft };
}

/** Perfect-information survival search over exact futures (dedupes states). */
function oracleSurvival(start: Env, horizon: number, cap = 4000) {
  let frontier = [start];
  for (let d = 1; d <= horizon; d++) {
    const next: Env[] = [], seen = new Set<string>();
    for (const e of frontier) {
      for (const a of e.getLegalActionIndices()) {
        const f = e.fork();
        const r = f.step(a);
        if (r.info.captured) continue;
        if (r.done) return horizon; // clear or time cap: survived
        const k = stateKey(f);
        if (seen.has(k)) continue;
        seen.add(k);
        if (next.length < cap) next.push(f);
      }
    }
    if (!next.length) return d - 1;
    frontier = next;
  }
  return horizon;
}

const grid = (env: Env) => {
  const { width, height } = env.world;
  const rows: string[] = [];
  const p = env.getPacmen()[0].pos;
  for (let y = 0; y < height; y++) {
    let row = '';
    for (let x = 0; x < width; x++) {
      const g = env.ghosts.find(gh => gh.pos.x === x && gh.pos.y === y);
      row += p.x === x && p.y === y ? 'P'
        : g ? (g.edibleTimer > 0 ? 'e' : String(g.id))
        : env.world.isWall(x, y) ? '#'
        : env.world.powerPellets[y][x] ? 'o'
        : env.world.pellets[y][x] ? '.' : ' ';
    }
    rows.push(row);
  }
  return rows.join('\n');
};

const report: string[] = ['# Failure forensics', '', `Policy: \`${policyPath}\``, ''];
const summary: unknown[] = [];
for (const seed of seedArgs.map(Number)) {
  const env = new PacmanEnvironment();
  preparePolicyEnv(env, loaded);
  env.reset(seed);
  const ties = new SeededRng(seed ^ 0xE0A1);
  const snaps: { env: Env; ties: SeededRng }[] = [];
  const trace: Record<string, unknown>[] = [];
  let lastPellet = 0, outcome: string;
  const visits = new Map<string, number[]>();
  for (;;) {
    snaps.push({ env: env.fork(), ties: ties.copy() });
    const obs = env.observe();
    const legal = env.getLegalActionIndices();
    const allowed = env.getRouteActions();
    const depths = depthsOf(env);
    const q = Object.fromEntries(legal.map(a => [DIRECTIONS[a], +extractFeatures(obs, a).reduce((s, f, i) => s + f * weights[i], 0).toFixed(2)]));
    const action = agent.actGreedy(obs, allowed, () => ties.next());
    const pac = env.getPacmen()[0].pos;
    const key = loopKey(env);
    visits.set(key, [...(visits.get(key) ?? []), env.stepCount]);
    trace.push({
      step: env.stepCount, pac: { ...pac }, lastDir: priv(env).pacLastDir, left: env.pelletsLeft,
      scatter: env.isScatterPhase(), phaseTimer: priv(env).phaseTimer, phaseDuration: priv(env).phaseDuration,
      legal: legal.map(a => DIRECTIONS[a]), allowed: allowed.map(a => DIRECTIONS[a]),
      depths: Object.fromEntries(legal.map(a => [DIRECTIONS[a], depths[a]])), q,
      nearestPellet: obs.nearestPelletDir < 4 ? DIRECTIONS[obs.nearestPelletDir] : null, nearestDist: obs.nearestPelletDist,
      ghosts: env.ghosts.map(g => ({ id: g.id, pos: { ...g.pos }, dir: g.lastDir, rev: g.pendingReverse, edible: g.edibleTimer, release: g.releaseDelay, inBox: g.inBox, dist: mazeDistance(env, g.pos, pac) })),
      action: DIRECTIONS[action],
    });
    const before = env.pelletsLeft;
    const r = env.step(action);
    if (env.pelletsLeft < before) lastPellet = r.info.step;
    if (r.done) {
      outcome = r.info.captured ? 'capture' : r.info.pelletsLeft === 0 ? 'clear' : 'timeout';
      break;
    }
  }
  const T = trace.length; // number of decisions
  const final = trace[T - 1] as { left: number };
  const lines = [`## Seed ${seed} — ${outcome} at step ${T}, ${final.left} pellets left, last pellet at step ${lastPellet}`, ''];
  const loops = [...visits.values()].filter(v => v.length > 1);
  const repeats = loops.reduce((n, v) => n + v.length - 1, 0);
  lines.push(`Repeated (Pac-Man, ghost position, ghost heading) states: ${repeats} repeat visits across ${loops.length} distinct states.`);
  const lateRepeats = loops.filter(v => v[v.length - 1] > lastPellet).length;
  lines.push(`States revisited after the last pellet: ${lateRepeats}.`, '');
  const filteredNearest = trace.filter(t => t.nearestPellet && !(t.allowed as string[]).includes(t.nearestPellet as string)).length;
  lines.push(`Decisions where the guard removed the nearest-pellet direction: ${filteredNearest}/${T}.`, '');

  // Oracle point of no return (exact future, diagnostic only).
  const horizon = 60;
  const window = outcome === 'capture' ? Math.min(T, 80) : 0;
  const oracle: { step: number; survive: number }[] = [];
  for (let t = T - 1; t >= T - window; t--) oracle.push({ step: t, survive: oracleSurvival(snaps[t].env, Math.min(horizon, T - t + 40)) });
  oracle.reverse();
  // Alternative-action branches followed by the guarded policy.
  const branches: Record<string, unknown>[] = [];
  const branchFrom = outcome === 'capture' ? Math.max(0, T - 80) : Math.max(0, lastPellet - 1);
  const branchTo = outcome === 'capture' ? T : Math.min(T, lastPellet + 120);
  for (let t = branchFrom; t < branchTo; t++) {
    const { env: s, ties: tz } = snaps[t];
    const chosen = trace[t].action as string;
    for (const a of s.getLegalActionIndices()) {
      if (DIRECTIONS[a] === chosen) continue;
      const exact = s.fork(), tt = tz.copy();
      const r0 = exact.step(a);
      const res = r0.done ? { outcome: r0.info.captured ? 'capture' : r0.info.pelletsLeft === 0 ? 'clear' : 'timeout', step: r0.info.step, left: r0.info.pelletsLeft } : play(exact, tt);
      let indep = 0;
      for (let k = 0; k < 10; k++) {
        const e = s.fork(seed * 31 + t * 7 + k * 1009 + a);
        const r1 = e.step(a);
        const o = r1.done ? (r1.info.captured ? 'capture' : r1.info.pelletsLeft === 0 ? 'clear' : 'timeout') : play(e, new SeededRng(k + t)).outcome;
        if (o === 'clear') indep++;
      }
      branches.push({ step: t, from: chosen, to: DIRECTIONS[a], guardAllowed: (trace[t].allowed as string[]).includes(DIRECTIONS[a]), exact: res, independentClears: indep });
    }
  }
  // Same-state independent replays of the original policy (outcome variance).
  let sameClears = 0;
  for (let k = 0; k < 20; k++) {
    const e = snaps[branchFrom].env.fork(seed + 7919 * (k + 1));
    if (play(e, new SeededRng(k)).outcome === 'clear') sameClears++;
  }

  if (outcome === 'capture') {
    const firstDead = oracle.find((_, i) => oracle.slice(i).every(x => x.survive < Math.min(horizon, T - x.step + 40)));
    lines.push(`Oracle (exact future) survival horizon by decision, last ${window} decisions:`, '');
    lines.push('```', oracle.map(o => `${o.step}:${o.survive}`).join(' '), '```', '');
    lines.push(`Point of no return (first decision after which no action sequence survives): step ${firstDead?.step ?? 'none'}.`, '');
  }
  const rescues = branches.filter(b => (b.exact as { outcome: string }).outcome === 'clear');
  lines.push(`Single-action deviations that clear under the exact future, then the unchanged guarded policy: ${rescues.length}/${branches.length} (steps ${branchFrom}–${branchTo - 1}).`);
  if (rescues.length) lines.push('Latest rescuing deviations: ' + rescues.slice(-6).map(b => `${b.step} ${b.from}→${b.to}${b.guardAllowed ? '' : ' (guard-blocked)'} [indep ${b.independentClears}/10]`).join('; '));
  lines.push(`Independent-future replays of the same policy from step ${branchFrom}: ${sameClears}/20 clears.`, '');
  const show = outcome === 'capture' ? [T - 25, T - 12, T - 4, T - 1] : [lastPellet, Math.floor((lastPellet + T) / 2), T - 1];
  for (const t of show.filter(t => t >= 0)) {
    const s = trace[t];
    lines.push(`Step ${t}: action ${s.action}; allowed ${JSON.stringify(s.allowed)}; depths ${JSON.stringify(s.depths)}; Q ${JSON.stringify(s.q)}; nearest pellet ${s.nearestPellet}@${s.nearestDist}; scatter=${s.scatter} timer=${s.phaseTimer}/${s.phaseDuration}`);
    lines.push('Ghosts: ' + (s.ghosts as { id: number; pos: { x: number; y: number }; dir: string; rev: boolean; edible: number; dist: number }[]).map(g => `G${g.id}@(${g.pos.x},${g.pos.y}) ${g.dir}${g.rev ? ' rev' : ''}${g.edible ? ` edible${g.edible}` : ''} maze-dist ${g.dist}`).join('; '));
    lines.push('```', grid(snaps[t].env), '```', '');
  }
  report.push(...lines);
  writeFileSync(join(outDir, `${seed}.trace.json`), JSON.stringify({ seed, outcome, lastPellet, trace, oracle, branches }, null, 1));
  summary.push({ seed, outcome, steps: T, left: final.left, lastPellet, repeats, filteredNearest, rescues: rescues.length, branches: branches.length, sameClears, pointOfNoReturn: oracle.length ? oracle.find((_, i) => oracle.slice(i).every(x => x.survive < Math.min(horizon, T - x.step + 40)))?.step : null });
  console.log(JSON.stringify(summary[summary.length - 1]));
}
writeFileSync(join(outDir, 'report.md'), report.join('\n') + '\n');
writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
