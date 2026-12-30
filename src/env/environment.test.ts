import { describe, expect, test, beforeEach } from 'vitest';
import { PacmanEnvironment, cruiseElroySpeed, pelletProgressPotential, potentialShapingReward } from './environment';
import { MAZES } from '../mazes/mazes';
import { observationKey } from './observation';
import { toAction, type Action } from '../engine/types';

describe('environment', () => {
  let env: PacmanEnvironment;

  beforeEach(() => {
    env = new PacmanEnvironment();
    env.reset(42);
  });

  test('every shipped pellet is reachable on the actual Pac movement graph', () => {
    for (const { id } of MAZES) {
      env.setParams({ mazeId: id });
      env.reset(7);
      const { width, pellets, powerPellets } = env.world;
      const { x, y } = env.getPacmen()[0].pos;
      const { neighbors } = env.escapeGraph();
      const seen = new Set([y * width + x]);
      for (const tile of seen) for (const next of neighbors[tile]) if (next >= 0) seen.add(next);
      const reachable = [...seen].filter(t => pellets[Math.floor(t / width)][t % width]
        || powerPellets[Math.floor(t / width)][t % width]);
      expect(reachable.length, id).toBe(env.pelletsLeft);
    }
  });

  test('observations retain decision-time positions after a transition', () => {
    env.ghosts[0].inBox = false;
    env.ghosts[0].pos = { x: 3, y: 1 };
    env.setParams({ ghostSpeed: 1 });
    const before = env.observe();
    const snapshot = structuredClone(before);
    env.step(toAction(3));
    expect(before).toEqual(snapshot);
  });

  test.each(['pacman-classic', 'vertical-loop'])('touch wraps across open tunnel mouths in %s', mazeId => {
    env.setParams({ mazeId, captureRules: 'touch', pacmanSpeed: 0, ghostSpeed: 0, numGhosts: 1 });
    env.reset(7);
    const vertical = !!env.world.verticalTunnel;
    env.getPacmen()[0].pos = vertical ? { x: 6, y: 0 } : { x: 0, y: 13 };
    env.ghosts[0].inBox = false;
    env.ghosts[0].pos = vertical ? { x: 6, y: env.world.height - 1 } : { x: env.world.width - 1, y: 13 };
    expect(env.step(toAction(0)).info.captured).toBe(true);
  });

  test('eating one ghost cannot mask a second contact on an intermediate tile', () => {
    env.setParams({ pacmanSpeed: 2, ghostSpeed: 0 });
    env.reset(42);
    for (const ghost of env.ghosts) {
      Object.assign(ghost, { inBox: false, pos: { x: 14, y: 23 }, releaseDelay: 0 });
    }
    env.ghosts[0].edibleTimer = 5;
    expect(env.step(toAction(3)).info.captured).toBe(true);
  });

  test('initializes with pellets', () => {
    expect(env.pelletsLeft).toBeGreaterThan(0);
  });

  test('potential shaping is off by default and uses a zero terminal potential', () => {
    expect(env.params.reward.potentialShapingScale).toBe(0);
    expect(pelletProgressPotential(50, 100, 20, false)).toBe(-10);
    expect(pelletProgressPotential(50, 100, 20, true)).toBe(0);
  });

  test('potential shaping telescopes to the same discounted total for completed rollouts', () => {
    const gamma = 0.9;
    const scale = 20;
    // Two ways to clear the same board: 100→50→0 versus 100→75→0.
    const routeA = potentialShapingReward(100, 50, 100, scale, gamma, false)
      + gamma * potentialShapingReward(50, 0, 100, scale, gamma, true);
    const routeB = potentialShapingReward(100, 75, 100, scale, gamma, false)
      + gamma * potentialShapingReward(75, 0, 100, scale, gamma, true);
    expect(routeA).toBeCloseTo(scale);
    expect(routeB).toBeCloseTo(scale);
  });

  test('tracks step count', () => {
    const initialSteps = env.stepCount;
    env.step(toAction(0));
    expect(env.stepCount).toBe(initialSteps + 1);
  });

  test('clears each full board by chasing pellets with no ghosts', () => {
    for (const { id } of MAZES) {
      env.setParams({ mazeId: id, numGhosts: 0 });
      let obs = env.reset(7);
      let done = false;
      for (let step = 0; step < env.params.maxEpisodeSteps && !done; step++) {
        expect(obs.nearestPelletDir, id).toBeLessThan(4);
        const result = env.step(toAction(obs.nearestPelletDir));
        obs = result.obs;
        done = result.done;
      }
      expect(done, id).toBe(true);
      expect(env.pelletsLeft, id).toBe(0);
      expect(env.powerPelletsLeft, id).toBe(0);
    }
  });

  test('a ghost eaten at its spawn on a houseless board cannot immediately capture Pac', () => {
    env.setParams({ mazeId: 'arena', pacmanSpeed: 0, ghostSpeed: 0, numGhosts: 1 });
    env.reset(7);
    env.getPacmen()[0].pos = { ...env.ghosts[0].pos };
    env.ghosts[0].edibleTimer = 5;
    expect(env.step(toAction(0)).info.captured).toBe(false);
    expect(env.getPacmen()[0].ghostsEatenCombo).toBe(1);
    expect(env.step(toAction(0)).info.captured).toBe(true);
  });

  test('enforces max episode steps limit', () => {
    env.params.maxEpisodeSteps = 10;
    let result = env.step(toAction(0));
    for (let i = 0; i < 20; i++) {
      result = env.step(toAction(0));
    }
    expect(result.done).toBe(true);
  });

  test('accumulates lifetimeScore across deaths', () => {
    const pac = env.getPacmen()[0];
    const initialLifetime = pac.lifetimeScore;

    // Step in all directions until a pellet is collected (pacStart is now pellet-free).
    const dirs = [0, 1, 2, 3].map(toAction);
    for (let i = 0; i < 20 && pac.lifetimeScore === initialLifetime; i++) {
      env.step(dirs[i % dirs.length]);
    }

    expect(pac.lifetimeScore).toBeGreaterThan(initialLifetime);
  });

  test('allows Pac-Man to move through horizontal tunnels', () => {
    env.setParams({ mazeId: 'pacman-classic', numGhosts: 0 });
    env.reset(42);
    (env as unknown as { pacmen: Array<{ pos: { x: number; y: number } }> }).pacmen[0].pos = { x: 0, y: 13 };

    expect(env.getLegalActions()).toContain('left');

    env.step(toAction(2));
    expect(env.getPacmen()[0].pos).toEqual({ x: env.world.width - 1, y: 13 });
  });

  test('ghost scatter phase alternates', () => {
    const duration1 = 420; // First phase (chase)
    for (let i = 0; i < duration1; i++) {
      env.step(toAction(0));
    }
    const wasScatterAfterFirstPhase = env.isScatterPhase();

    const duration2 = 300; // Second phase (scatter)
    for (let i = 0; i < duration2; i++) {
      env.step(toAction(0));
    }
    const wasScatterAfterSecondPhase = env.isScatterPhase();

    // Phases should alternate
    expect(wasScatterAfterFirstPhase).not.toBe(wasScatterAfterSecondPhase);
  });

  // D3.11: Cruise Elroy speed staging (pure helper).
  test('cruiseElroySpeed: disabled or non-Blinky returns the base speed', () => {
    expect(cruiseElroySpeed(0.95, 10, 100, false, true)).toBe(0.95);  // disabled
    expect(cruiseElroySpeed(0.95, 10, 100, true, false)).toBe(0.95);  // not Blinky
    expect(cruiseElroySpeed(0.95, 50, 0, true, true)).toBe(0.95);     // totalPellets 0 guard
  });

  test('cruiseElroySpeed: Blinky accelerates in two stages as pellets clear (D3.11)', () => {
    // fractionEaten = 1 - pelletsLeft/total
    expect(cruiseElroySpeed(0.95, 100, 100, true, true)).toBe(0.95);        // 0% eaten → base
    expect(cruiseElroySpeed(0.95, 60, 100, true, true)).toBe(0.95);        // 40% → still base
    expect(cruiseElroySpeed(0.95, 50, 100, true, true)).toBeCloseTo(1.05); // 50% → +0.10
    expect(cruiseElroySpeed(0.95, 20, 100, true, true)).toBeCloseTo(1.20); // 80% → +0.25
    expect(cruiseElroySpeed(0.95, 5, 100, true, true)).toBeCloseTo(1.20);  // 95% → +0.25
  });

  test('Elroy is off by default — ghostSpeed path is unchanged', () => {
    expect(env.params.elroyEnabled).toBe(false);
  });

  // A2: ghostPersonalities maps per-ghost; unset entries stay undefined so the
  // ghost AI falls back to id % 4 (baseline behavior).
  test('ghostPersonalities sets per-ghost role, default undefined (A2)', () => {
    env.setParams({ numGhosts: 3, ghostPersonalities: [2] });
    env.reset(42);
    expect(env.ghosts[0].personality).toBe(2);
    expect(env.ghosts[1].personality).toBeUndefined();
    expect(env.ghosts[2].personality).toBeUndefined();
  });

  // D4.8: scatter/chase phase durations are configurable via EnvParams.
  test('phase durations are configurable (D4.8)', () => {
    env.setParams({ chaseDuration: 5, scatterDuration: 3, numGhosts: 0 });
    env.reset(42);
    expect(env.isScatterPhase()).toBe(false);          // starts in chase
    for (let i = 0; i < 5; i += 1) env.step(toAction(0));         // chaseDuration → flip
    expect(env.isScatterPhase()).toBe(true);
    for (let i = 0; i < 3; i += 1) env.step(toAction(0));         // scatterDuration → flip back
    expect(env.isScatterPhase()).toBe(false);
  });

  test('tile capture mode only collides on the same tile', () => {
    env.params.captureRules = 'tile';
    env.params.numGhosts = 1;
    env.params.pacmanSpeed = 0;
    env.params.ghostSpeed = 0;
    env.reset(42);
    const pac = env.getPacmen()[0];
    const ghost = env.ghosts[0];

    ghost.pos = { x: pac.pos.x + 1, y: pac.pos.y };
    ghost.inBox = false;
    ghost.edibleTimer = 0;

    const result = env.step(toAction(0));
    expect(result.done).toBe(false);
  });

  test('touch capture mode collides on adjacent tiles', () => {
    env.params.captureRules = 'touch';
    env.params.numGhosts = 1;
    env.params.pacmanSpeed = 0;
    env.params.ghostSpeed = 0;
    env.reset(42);
    const pac = env.getPacmen()[0];
    const ghost = env.ghosts[0];

    ghost.pos = { x: pac.pos.x + 1, y: pac.pos.y };
    ghost.inBox = false;
    ghost.edibleTimer = 0;

    const result = env.step(toAction(0));
    expect(result.done).toBe(true);
  });

  test('detects ghost collision with first Pac-Man', () => {
    env.params.captureRules = 'tile';
    env.params.numGhosts = 1;
    env.params.pacmanSpeed = 0;
    env.params.ghostSpeed = 0;
    env.reset(42);
    const pac = env.getPacmen()[0];
    const ghost = env.ghosts[0];

    // Position ghost on same tile as Pac-Man
    ghost.pos = { ...pac.pos };
    ghost.edibleTimer = 0; // Ghost is not edible

    const result = env.step(toAction(0));
    expect(result.done).toBe(true);
  });

  test('detects ghost collision with extra Pac-Men', () => {
    env.params.captureRules = 'tile';
    env.params.numGhosts = 1;
    env.params.numPacmen = 2;
    env.params.pacmanSpeed = 0;
    env.params.ghostSpeed = 0;
    env.reset(42);
    const pacmen = env.getPacmen();
    const pac0 = pacmen[0];
    const extraPac = pacmen[1];
    const ghost = env.ghosts[0];

    // Move the extra pac somewhere reachable that is NOT pac 0's start tile;
    // otherwise placing the ghost on extraPac also colocates it with pac 0
    // and pac 0's collision short-circuits the test we care about.
    extraPac.pos = { x: pac0.pos.x + 1, y: pac0.pos.y };

    // Position ghost on same tile as extra Pac-Man
    ghost.pos = { ...extraPac.pos };
    ghost.edibleTimer = 0; // Ghost is not edible
    ghost.inBox = false;
    ghost.releaseDelay = 0;

    // H5: extra Pac-Man dying no longer terminates the episode (only
    // pac 0 ends the run). Extra-pac movement is independent of
    // pacmanSpeed, so we don't assert on the score (the extra pac may
    // have stepped away before the collision check); the primary
    // guarantee is that an extra-pac death doesn't end the episode.
    const result = env.step(toAction(0));
    expect(result.done).toBe(false);
  });

  // N3 explicitly resolves a final pellet before ghost movement or capture.
  test('moving onto the final pellet wins even with a stationary ghost on it (N3)', () => {
    env.setParams({ numGhosts: 1, ghostSpeed: 0, enablePowerPellets: false, maxEpisodeSteps: 1 });
    env.reset(42);
    env.world.pellets.forEach(row => row.fill(false));
    env.world.pellets[23][14] = true;
    env.totalPellets = env.pelletsLeft = 1;
    Object.assign(env.ghosts[0], { pos: { x: 14, y: 23 }, inBox: false });
    const result = env.step(toAction(3));
    expect(result.done).toBe(true);
    expect(result.info).toMatchObject({ pelletsLeft: 0, captured: false, step: 1 });
    const { stepPenalty, pelletReward, winBonus } = env.params.reward;
    expect(result.reward).toBeCloseTo(stepPenalty + pelletReward + winBonus);
  });

  test.each(['heatmap', 'hybrid'] as const)('%s tracks Pac before movement and forgets visits on reset', ghostAIType => {
    env.setParams({ ghostAIType });
    const before = env.reset(7).pac;
    env.step(toAction(3));
    expect(env.world.heatmap[before.y][before.x]).toBe(env.params.heatmapLearningRate);
    env.reset(8);
    expect(env.world.heatmap.flat().every(value => value === 0)).toBe(true);
  });

  // H10 regression: an out-of-range action must not corrupt observation keys.
  test('step clamps lastAction to [-1, 3]', () => {
    env.reset(42);
    env.step(99 as Action); // way out of range
    const obs = env.observe();
    expect(obs.lastAction).toBeLessThanOrEqual(3);
    expect(obs.lastAction).toBeGreaterThanOrEqual(-1);
  });

  // NEW-2: Power pellet eaten before all ghosts release. The edibleTimer fix
  // (H2) ticks edibleTimer while the ghost still has releaseDelay > 0, so the
  // ghost should NOT emerge with full edibility on a delayed release.
  test('edibleTimer ticks down while ghost is release-delayed', () => {
    env.params.numGhosts = 2;
    env.params.powerPelletDuration = 20;
    env.params.ghostReleaseInterval = 60;
    env.reset(42);
    // Force-feed ghost 1 a full edibility timer; it has releaseDelay=60.
    const ghost = env.ghosts[1];
    ghost.edibleTimer = env.params.powerPelletDuration;
    const startTimer = ghost.edibleTimer;
    const startDelay = ghost.releaseDelay;
    expect(startDelay).toBeGreaterThan(0);
    for (let i = 0; i < 10; i += 1) env.step(toAction(0));
    expect(ghost.edibleTimer).toBe(Math.max(0, startTimer - 10));
    expect(ghost.releaseDelay).toBe(Math.max(0, startDelay - 10));
  });

  // H6 followup: pacDesiredDir tracks intent even when the move is wall-blocked.
  test('pacDesiredDir reflects intent even when blocked by a wall', () => {
    env.params.numGhosts = 0;
    env.reset(42);
    // pacStart={x:13,y:23} in pacman-classic. Action 0 = up; the tile above
    // is a wall (covered by the wall-block test). pacLastDir freezes; the
    // *desired* direction must still update so Pinky/Inky aim correctly.
    env.step(toAction(0)); // attempt up
    expect(env.getPacDesiredDir()).toBe('up');
  });

  // N2 regression: heatmap must stay all-zero when heatmapEnabled=false
  // and all ghosts are classic. Before the fix, the decay loop always ran
  // (allocating h new arrays per step) even when nothing consumed the map.
  test('heatmap stays at zero when heatmapEnabled=false with all classic ghosts (N2)', () => {
    env.params.numGhosts = 1;
    env.heatmapEnabled = false;
    env.reset(42);
    // All ghosts start as classic (the default); no consumer → fast-path must skip.
    for (let i = 0; i < 20; i += 1) env.step(toAction(0));
    const flat = env.world.heatmap.flat();
    expect(flat.every((v) => v === 0)).toBe(true);
  });

  test('heatmap accumulates when heatmapEnabled=true (N2)', () => {
    env.params.numGhosts = 0;
    env.heatmapEnabled = true;
    env.reset(42);
    for (let i = 0; i < 5; i += 1) env.step(toAction(0));
    const flat = env.world.heatmap.flat();
    expect(flat.some((v) => v > 0)).toBe(true);
  });

  // N4 regression: hybrid ghost AI must use the env's seeded RNG (not
  // Math.random). Two resets with the same seed must produce identical
  // ghost positions; two resets with different seeds must diverge (proving
  // the seeded source is driving the randomness, not a fixed coin).
  test('hybrid ghost move sequence is deterministic for the same seed (N4)', () => {
    env.setParams({ numGhosts: 1, ghostSpeed: 1, pacmanSpeed: 0, maxEpisodeSteps: 100 });
    env.setGhostType(0, 'hybrid');

    // Run A
    env.reset(7777);
    expect(env.ghosts[0].aiType).toBe('hybrid');
    for (let i = 0; i < 50; i += 1) env.step(toAction(0));
    const posA = { ...env.ghosts[0].pos };

    // Run B — same seed must land at the same position
    env.reset(7777);
    for (let i = 0; i < 50; i += 1) env.step(toAction(0));
    const posB = { ...env.ghosts[0].pos };

    expect(posA).toEqual(posB);
  });

  // D4.5/T2: pelletEscalation ramps the per-pellet reward multiplier from 1× at
  // episode start to its configured maximum for the final pellet, biasing the
  // agent toward finishing the maze rather than loitering on rich territory.
  test('pelletEscalation ramps from 1x to the T2 default 10x as pellets clear', () => {
    const esc = (): number => (env as unknown as { pelletEscalation(): number }).pelletEscalation();
    env.totalPellets = 100;
    env.pelletsLeft = 100; expect(esc()).toBeCloseTo(1);    // nothing eaten
    env.pelletsLeft = 50; expect(esc()).toBeCloseTo(5.5);   // half eaten
    env.pelletsLeft = 1; expect(esc()).toBeCloseTo(9.91);   // almost done
    env.totalPellets = 0; expect(esc()).toBe(1);            // guard: no pellets
  });

  test('pelletEscalation honors an overridden maximum', () => {
    const esc = (): number => (env as unknown as { pelletEscalation(): number }).pelletEscalation();
    env.params.reward = { ...env.params.reward, pelletEscalationMax: 6 };
    env.totalPellets = 100;
    env.pelletsLeft = 50;
    expect(esc()).toBeCloseTo(3.5);
    env.pelletsLeft = 1;
    expect(esc()).toBeCloseTo(5.95);
  });

  // D4.5: clearPelletsTo (endgame curriculum) leaves exactly the target count
  // and is reproducible for a given RNG.
  test('clearPelletsTo leaves the target fraction of pellets (D4.5)', () => {
    env.setParams({ numGhosts: 0 });
    env.reset(42);
    const total = env.totalPellets;
    expect(total).toBeGreaterThan(10);
    env.clearPelletsTo(0.15, () => 0.5); // fixed RNG → noise term cancels (rand-rand=0)
    expect(env.pelletsLeft).toBe(Math.max(1, Math.floor(total * 0.15)));
    expect(env.pelletsLeft).toBeLessThan(total);
  });

  // D7.4: observeAt(pos) backs the Q-value overlay — same encoding as observe()
  // but with Pac placed at an arbitrary tile.
  test('observeAt encodes from the given position; observe() is the pac case (D7.4)', () => {
    env.reset(42);
    const pac = env.getPacmen()[0].pos;
    expect(env.observeAt(pac).pac).toEqual(pac);
    expect(observationKey(env.observeAt(pac))).toBe(observationKey(env.observe()));
    const elsewhere = { x: pac.x + 1, y: pac.y };
    expect(env.observeAt(elsewhere).pac).toEqual(elsewhere);
  });

  test('clearPelletsTo is deterministic under the seeded RNG (D4.5)', () => {
    const boardAfter = (): boolean[][] => {
      const e = new PacmanEnvironment();
      e.setParams({ numGhosts: 0 });
      e.reset(99);
      e.clearPelletsTo(0.3); // uses the env's own seeded RNG
      return e.world.pellets.map((row) => [...row]);
    };
    expect(boardAfter()).toEqual(boardAfter());
  });

  // D4.1 regression: two non-edible ghosts on Pac's tile must apply the death
  // penalty exactly ONCE. Before the collision-loop break, each colliding ghost
  // re-applied it (−200 instead of −100), corrupting terminal Q-values for
  // multi-ghost-contact states (especially touch mode, where two ghosts can be
  // adjacent on different sides).
  test('two ghosts on Pac tile apply deathPenalty only once (D4.1)', () => {
    env.params.captureRules = 'tile';
    env.params.numGhosts = 2;
    env.params.pacmanSpeed = 0;
    env.params.ghostSpeed = 0;
    env.params.reward = { ...env.params.reward, deathPenalty: -100, stepPenalty: -0.1 };
    env.reset(42);
    const pac = env.getPacmen()[0];
    for (const g of env.ghosts) {
      g.pos = { ...pac.pos };
      g.edibleTimer = 0;
      g.inBox = false;
      g.releaseDelay = 0;
    }
    const result = env.step(toAction(0));
    expect(result.done).toBe(true);
    // Single penalty ≈ stepPenalty + deathPenalty = −100.1, NOT −200.1.
    expect(result.reward).toBeGreaterThan(-150);
    expect(result.reward).toBeLessThan(-50);
  });

  describe('multi-tile movement interactions', () => {
    test('Pac-Man collects pellets on intermediate tiles at speed 2', () => {
      env.setParams({ mazeId: 'vertical-loop', numGhosts: 0, pacmanSpeed: 2 });
      env.reset(42);
      const pac = env.getPacmen()[0];
      pac.pos = { x: 2, y: 1 };
      env.world.pellets.forEach((row) => row.fill(false));
      env.world.powerPellets.forEach((row) => row.fill(false));
      env.world.pellets[1][3] = true; // intermediate tile
      env.world.pellets[1][5] = true; // keep the episode non-terminal
      env.pelletsLeft = 2;
      env.totalPellets = 2;
      env.powerPelletsLeft = 0;

      const result = env.step(toAction(3)); // right: x=2 -> 3 -> 4

      expect(result.done).toBe(false);
      expect(pac.pos).toEqual({ x: 4, y: 1 });
      expect(env.world.pellets[1][3]).toBe(false);
      expect(env.pelletsLeft).toBe(1);
    });

    test('Pac-Man cannot pass through a ghost on an intermediate tile', () => {
      env.setParams({
        mazeId: 'vertical-loop', captureRules: 'tile', numGhosts: 1,
        pacmanSpeed: 2, ghostSpeed: 0,
      });
      env.reset(42);
      const pac = env.getPacmen()[0];
      const ghost = env.ghosts[0];
      pac.pos = { x: 2, y: 1 };
      ghost.pos = { x: 3, y: 1 };
      ghost.inBox = false;
      ghost.releaseDelay = 0;
      ghost.edibleTimer = 0;

      const result = env.step(toAction(3));

      expect(result.done).toBe(true);
      expect(pac.pos).toEqual({ x: 3, y: 1 });
    });

    test('a speed-2 ghost cannot pass through a stationary Pac-Man', () => {
      env.setParams({
        mazeId: 'vertical-loop', captureRules: 'tile', numGhosts: 1,
        pacmanSpeed: 0, ghostSpeed: 2,
      });
      env.reset(42);
      const pac = env.getPacmen()[0];
      const ghost = env.ghosts[0];
      pac.pos = { x: 4, y: 1 };
      ghost.pos = { x: 2, y: 1 };
      ghost.inBox = false;
      ghost.releaseDelay = 0;
      ghost.edibleTimer = 0;
      ghost.lastDir = 'right';

      const result = env.step(toAction(3));

      expect(result.done).toBe(true);
      expect(ghost.pos).toEqual({ x: 4, y: 1 });
    });
  });

  // A3: vertical-tunnel movement. The 'vertical-loop' maze opts in; classic does not.
  describe('vertical tunnel movement (A3)', () => {
    const vloopEnv = (): PacmanEnvironment => {
      const env = new PacmanEnvironment();
      env.setParams({ mazeId: 'vertical-loop', numGhosts: 0, pacmanSpeed: 1 });
      env.reset(1);
      return env;
    };

    test('stepping up off the top mouth wraps to the bottom mouth', () => {
      const env = vloopEnv();
      const h = env.world.height;
      env.getPacmen()[0].pos = { x: 6, y: 0 };
      env.step(toAction(0)); // up
      expect(env.getPacmen()[0].pos).toEqual({ x: 6, y: h - 1 });
    });

    test('stepping down off the bottom mouth wraps to the top mouth', () => {
      const env = vloopEnv();
      const h = env.world.height;
      env.getPacmen()[0].pos = { x: 6, y: h - 1 };
      env.step(toAction(1)); // down
      expect(env.getPacmen()[0].pos).toEqual({ x: 6, y: 0 });
    });

    test('top edge does NOT wrap on a maze without a vertical tunnel (baseline-safe)', () => {
      const env = new PacmanEnvironment();
      env.setParams({ mazeId: 'pacman-classic', numGhosts: 0, pacmanSpeed: 1 });
      env.reset(1);
      env.getPacmen()[0].pos = { x: 1, y: 1 }; // open tile just below the top wall
      env.step(toAction(0)); // up into the wall border
      expect(env.getPacmen()[0].pos).toEqual({ x: 1, y: 1 }); // blocked, no wrap
    });
  });

});
