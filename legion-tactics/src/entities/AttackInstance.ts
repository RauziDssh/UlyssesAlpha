import type { Vec2 } from '../core/Math2D';
import type { UnitRole } from '../config/balance';

export type AttackShape = 'point' | 'circle' | 'cone' | 'rect';

export interface AttackInstance {
  id: number;
  sourceId: string;
  sourceKind: 'unit' | 'enemy';
  role?: UnitRole;
  isCombo: boolean;
  targetId: string | null;
  shape: AttackShape;
  origin: Vec2;
  targetPos: Vec2;
  heading: number;
  radius: number;
  length: number;
  width: number;
  arcRad: number;
  startTick: number;
  hitTick: number;
  damage: number;
  parryable: boolean;
  /** Whether this enemy attack is a heavy/director-managed attack prioritized in UI/telegraphs */
  isHeavy?: boolean;
  /** Whether this attack currently holds an EnemyAttackDirector token */
  usesDirectorToken?: boolean;
  /** Whether this enemy attack causes local boss pressure on Anchors */
  isLocalBossPressure?: boolean;
  resolved: boolean;
  parried: boolean;
  hitEntityIds: Set<string>;
}
