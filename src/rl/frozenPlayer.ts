import { type EnvParams, type PacmanEnvironment } from '../env/environment';
import { SeededRng } from '../engine/prng';
import { correctedDecision, loadAgent, type Head } from './lookahead';
import type { SerializedLinearPolicy } from './linearQlearning';
import { LINEAR_HYPER_DEFAULTS } from './hyperDefaults';
import frozen from './frozenLookahead.json';
import { STRICT_RULES_VERSION } from '../env/rulesVersion';

// Restrict the player to the measured dynamics and feature schema. Reward
// settings do not affect inference or the survival/pellet ranking.
export function incompatibleLookahead(params: EnvParams): string[] {
  const validated = {
    mazeId: 'pacman-classic', pelletDensity: 1, numGhosts: 2, numPacmen: 1,
    ghostSpeed: 0.95, pacmanSpeed: 1, enablePowerPellets: true,
    powerPelletDuration: 20, captureRules: 'tile', maxEpisodeSteps: 1000,
    ghostReleaseInterval: 60, chaseDuration: 420, scatterDuration: 300,
    elroyEnabled: false, ghostAIType: 'classic', illegalMoveMode: 'stay',
  } as const;
  const differences: string[] = Object.keys(validated).filter(key =>
    params[key as keyof typeof validated] !== validated[key as keyof typeof validated])
    .map(key => key + '=' + String(validated[key as keyof typeof validated]));
  if (params.corridorExitFeature) differences.push('corridorExitFeature');
  if (params.rulesVersion === STRICT_RULES_VERSION) differences.push('rulesVersion=1');
  if (params.ghostPersonalities.some((p, i) => p !== undefined && p !== i % 4)) differences.push('ghostPersonalities');
  if (Object.values(params.ghostAITypes ?? {}).some(t => t !== undefined && t !== 'classic')) differences.push('ghostAITypes');
  return differences;
}

export class FrozenLookaheadPlayer {
  private readonly agent = loadAgent({ ...frozen.policy, timestamp: '', hyper: { ...LINEAR_HYPER_DEFAULTS } } as SerializedLinearPolicy);
  private readonly head = frozen.head as Head;
  private readonly ties: SeededRng;
  private readonly planner: SeededRng;
  constructor(tieSeed: number, plannerSeed: number) {
    this.ties = new SeededRng(tieSeed);
    this.planner = new SeededRng(plannerSeed);
  }
  decide(env: PacmanEnvironment) {
    return correctedDecision(env, this.agent, this.head, this.ties, this.planner);
  }
}
