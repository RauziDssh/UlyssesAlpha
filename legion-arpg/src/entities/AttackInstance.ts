import type { Vec2 } from '../core/Math2D';

export type AttackShape = 'single' | 'cone' | 'circle' | 'line' | 'ranged';

export type AttackCategory =
  | 'leader_normal'
  | 'ally_auto'
  | 'manual_relay'
  | 'relay_finish'
  | 'auto_link'
  | 'command_link'
  | 'ally_technique'
  | 'enemy_normal'
  | 'enemy_heavy_sweep'
  | 'enemy_heavy_aoe'
  | 'enemy_heavy_charge';

export interface AttackInstance {
  id: string;
  sourceId: string;
  sourceIsEnemy: boolean;
  category: AttackCategory;

  shape: AttackShape;
  origin: Vec2;
  direction: Vec2;
  targetId: string | null;
  targetPos: Vec2;
  range: number;
  radius: number;
  coneHalfAngleRad: number;

  createdTick: number;
  windupTick: number;
  activeTick: number;
  endTick: number;
  recoveryTick: number;

  damage: number;
  staggerDamage: number;
  parryable: boolean;
  isHeavy: boolean;
  isWeakPointHit: boolean;
  causesLaunch: boolean;
  causesBind: boolean;
  causesArmorBreak: boolean;
  linkDepth: number;
  opportunityId: string | null;

  /** Prevents multi-hit on the same target for this attackId */
  hitTargetSet: Set<string>;
  /** Tracks whether CommandEnergy hit gain was already awarded for this attackId */
  energyGranted: boolean;
  /** Tracks whether enemy heavy attack token is owned by this instance */
  usesHeavyToken: boolean;
  cancelled: boolean;
  finished: boolean;
}
