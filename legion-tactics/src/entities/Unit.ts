import type { Vec2 } from '../core/Math2D';
import type { RoleStats, UnitRole } from '../config/balance';
import type { UnitId } from '../config/formations';

export type UnitState =
  | 'Hold'
  | 'Move'
  | 'AutoAttack'
  | 'ComboAttack'
  | 'Recovery'
  | 'Defend'
  | 'Evade'
  | 'Return';

export type AttackSubPhase = 'none' | 'windup' | 'active' | 'recovery';
export type FrontlineStatus = 'stable' | 'contested' | 'retreat' | 'breached';

export class Unit {
  readonly id: UnitId;
  readonly role: UnitRole;
  readonly radius: number;

  position: Vec2;
  prevPosition: Vec2;
  velocity: Vec2 = { x: 0, z: 0 };
  facing = 0;

  /** Desired formation slot position in world space */
  slot: Vec2;
  /** Local frontline retreat displacement for Anchor */
  retreatOffset: Vec2 = { x: 0, z: 0 };

  hp: number;
  maxHp: number;

  state: UnitState = 'Hold';
  attackPhase: AttackSubPhase = 'none';
  stateTimer = 0;
  attackCooldown = 0;
  comboRecovery = 0;
  parryRecovery = 0;
  guardTimer = 0;
  guardCooldown = 0;
  evadeCooldown = 0;

  targetId: string | null = null;
  targetHoldTimer = 0;
  activeAttackId: number | null = null;
  /** Reserved enemy attack ID for Legion Parry (prevents one unit parrying multiple simultaneous attacks) */
  reservedParryAttackId: number | null = null;

  /** IDs of enemies currently bound by this Anchor (or auxiliary-intercepted by Striker in RingDefense) */
  boundEnemyIds: string[] = [];
  /** Current local pressure ratio rho_i (Anchors) */
  pressureRatio = 0;
  frontlineStatus: FrontlineStatus = 'stable';
  frontlineHoldTimer = 0;
  /** 0..1 ZOC reform progress (1 = full capacity) */
  zocReformProgress = 1;

  /** For Striker assault & melee combo ghost visual timer */
  assaultOrigin: Vec2 | null = null;
  comboGhostTimer = 0;

  /** v0.4 Fixed Leader personal action state */
  leaderComboStep = 0; // 0, 1, 2
  leaderComboChainTimer = 0;
  leaderComboBufferTimer = 0;
  leaderParryWindowTimer = 0;
  leaderParryCooldown = 0;
  leaderEvadeInvulnTimer = 0;
  leaderEvadeCooldown = 0;
  /** For Evade movement */
  evadeStart: Vec2 | null = null;
  evadeTarget: Vec2 | null = null;
  evadeTotalDuration = 0.25;

  /** For combo tie-breaking & variety */
  lastComboTick = -10000;
  /** Whether unit was moving last tick (for deadzone hysteresis) */
  isMovingToSlot = false;
  /** Whether unit is currently in AI auto-defense */
  isAutoDefending = false;

  constructor(id: UnitId, role: UnitRole, stats: RoleStats, initialPos: Vec2) {
    this.id = id;
    this.role = role;
    this.radius = stats.radius;
    this.hp = stats.maxHp;
    this.maxHp = stats.maxHp;
    this.position = { x: initialPos.x, z: initialPos.z };
    this.prevPosition = { x: initialPos.x, z: initialPos.z };
    this.slot = { x: initialPos.x, z: initialPos.z };
  }

  get hpRatio(): number {
    return this.maxHp > 0 ? Math.max(0, this.hp / this.maxHp) : 0;
  }

  attackPowerMultiplier(hpPenaltyEnabled: boolean): number {
    if (!hpPenaltyEnabled) return 1;
    return 0.4 + 0.6 * this.hpRatio;
  }

  frontlineMultiplier(hpPenaltyEnabled: boolean): number {
    if (!hpPenaltyEnabled) return 1;
    return 0.35 + 0.65 * this.hpRatio;
  }

  moveSpeedMultiplier(hpPenaltyEnabled: boolean): number {
    if (!hpPenaltyEnabled) return 1;
    return 0.7 + 0.3 * this.hpRatio;
  }

  /** True if unit is in an uninterruptible phase (cannot be overridden by combo/normal AI) */
  isUninterruptible(): boolean {
    if (this.state === 'ComboAttack') return true;
    if (this.state === 'Recovery') return true;
    if (this.state === 'Evade') return true;
    if (this.state === 'AutoAttack' && (this.attackPhase === 'active' || this.attackPhase === 'recovery')) {
      return true;
    }
    return false;
  }

  /** True if unit can be interrupted by a player defense intervention (parry/evade) */
  canBeDefenseInterrupted(): boolean {
    if (this.state === 'Evade') return false;
    if (this.state === 'Recovery') return false;
    if (this.state === 'ComboAttack' && this.attackPhase !== 'windup') return false;
    if (this.state === 'AutoAttack' && this.attackPhase === 'active') return false;
    return true;
  }

  /** True if unit can cancel current state into a ComboAttack */
  canStartCombo(): boolean {
    if (this.comboRecovery > 0) return false;
    if (this.state === 'ComboAttack' || this.state === 'Recovery' || this.state === 'Evade' || this.state === 'Defend') {
      return false;
    }
    if (this.state === 'Return' && this.role === 'striker') {
      return false;
    }
    if (this.state === 'AutoAttack' && this.attackPhase !== 'windup') {
      return false;
    }
    return true;
  }

  /** Effective slot accounting for Anchor local retreat offset */
  getEffectiveSlot(): Vec2 {
    if (this.role === 'anchor') {
      return {
        x: this.slot.x + this.retreatOffset.x,
        z: this.slot.z + this.retreatOffset.z,
      };
    }
    return this.slot;
  }
}
