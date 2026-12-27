import type { BalanceConfig, UnitRole } from '../config/balance';
import type { UnitDefinition } from '../config/actions';
import { clamp, type Vec2 } from '../core/Math2D';

export type UnitState =
  | 'Idle'
  | 'Move'
  | 'AutoAttack'
  | 'ManualAttack'
  | 'LinkAttack'
  | 'Technique'
  | 'Defend'
  | 'Evade'
  | 'Recover'
  | 'Return';

export type ActionOwner = 'player' | 'ai';
export type WeaponMode = 'melee' | 'ranged';

export interface UnitCooldowns {
  autoAttack: number;
  linkRecovery: number;
  autoLink: number;
  parry: number;
  evade: number;
  bindSkill: number;
  /** Individual unique skill cooldown (Section 12.2) */
  skill: number;
}

export class Unit {
  readonly id: string;
  readonly name: string;
  readonly role: UnitRole;
  readonly isLeader: boolean;
  readonly homeLateral: number;
  readonly homeForward: number;
  readonly accentColor: number;

  maxHp: number;
  hp: number;
  radius: number;

  position: Vec2;
  velocity: Vec2 = { x: 0, z: 0 };
  facing = 0; // 0 = North (0, -1)

  state: UnitState = 'Idle';
  stateTimer = 0;
  uninterruptible = false;

  actionOwner: ActionOwner = 'ai';
  targetId: string | null = null;
  targetHoldTimer = 0;

  /** Role positioning state (Section 9.2) */
  desiredPos: Vec2;
  positionHoldTimer = 0;

  /** Combat timers */
  cooldowns: UnitCooldowns = {
    autoAttack: 0,
    linkRecovery: 0,
    autoLink: 0,
    parry: 0,
    evade: 0,
    bindSkill: 0,
    skill: 0,
  };

  /** Active defense / evade state */
  invulnTimer = 0;
  parryWindowTimer = 0;
  guardTimer = 0;
  guardMitigation = 0;
  evadeDir: Vec2 = { x: 0, z: 0 };
  evadeSpeed = 0;
  evadeRemainingSec = 0;

  /** Active assault/relay movement toward an enemy */
  assaultTargetId: string | null = null;
  assaultTimeoutSec = 0;
  assaultAttackKind: 'manual_relay' | 'auto_link' | 'command_link' | null = null;
  assaultOpportunityId: string | null = null;
  assaultDamage = 0;
  assaultStagger = 0;

  /** Reservation ID currently held in ActionReservation ledger */
  reservationId: string | null = null;

  /** Personal combo tracking (when controlled) */
  comboStep = 0;
  comboResetTimer = 0;
  attackCancelable = true;

  /** Active weapon mode & mechanical transform state (role vs weapon mode separation) */
  weaponMode: WeaponMode;
  weaponTransformTarget: WeaponMode | null = null;
  weaponTransformTimer = 0;
  weaponTransformDuration = 0.26;
  /** Minimum mode hold timer for AI (prevents rapid mode flapping; not applied to Leader) */
  weaponModeHoldTimer = 0;
  /** Visual blend 0 = melee, 1 = ranged */
  weaponTransformBlend = 0;
  /** Queued consecutive transform input buffer for Leader */
  queuedTransformToggle = false;
  /** Last transform direction for directional animation & SE */
  lastTransformToRanged = false;

  /** Recent hit flash timer for visual feedback */
  hitFlashTimer = 0;
  /** Active melee ghost projection timer (body turns translucent while ghost dashes & returns) */
  ghostTimer = 0;
  /** Cooldown between Striker melee ghost strikes (balances melee vs mid-range shots) */
  ghostCooldown = 0;
  lastLinkTimeSec = -99;
  lastAutoAttackTimeSec = -99;

  /** Anchor cover status */
  coveringUnitId: string | null = null;

  constructor(def: UnitDefinition, config: BalanceConfig, spawnPos: Vec2) {
    this.id = def.id;
    this.name = def.name;
    this.role = def.role;
    this.isLeader = def.isLeader;
    this.homeLateral = def.homeLateral;
    this.homeForward = def.homeForward;
    this.accentColor = def.accentColor;

    const stats = config.roles[def.role];
    this.maxHp = stats.maxHp;
    this.hp = stats.maxHp;
    this.radius = stats.radius;
    this.position = { x: spawnPos.x, z: spawnPos.z };
    this.desiredPos = { x: spawnPos.x, z: spawnPos.z };
    this.actionOwner = def.isLeader && !config.flags.leaderAutonomous ? 'player' : 'ai';
    this.weaponMode = def.role === 'shooter' ? 'ranged' : 'melee';
    this.weaponTransformBlend = this.weaponMode === 'ranged' ? 1 : 0;
  }

  get isTransformingWeapon(): boolean {
    return this.weaponTransformTarget !== null && this.weaponTransformTimer > 0;
  }

  /**
   * Starts a mechanical weapon transform to targetMode.
   * Returns true if transform started, false if already in that mode or already transforming toward it.
   */
  startWeaponTransform(targetMode: WeaponMode, durationSec = 0.26, minHoldSec = 0): boolean {
    if (this.weaponTransformTarget === targetMode) return false;
    if (!this.isTransformingWeapon && this.weaponMode === targetMode) return false;
    this.weaponTransformTarget = targetMode;
    this.weaponTransformDuration = Math.max(0.15, durationSec);
    this.weaponTransformTimer = this.weaponTransformDuration;
    this.lastTransformToRanged = targetMode === 'ranged';
    if (minHoldSec > 0) {
      this.weaponModeHoldTimer = minHoldSec;
    }
    return true;
  }

  get hpRatio(): number {
    return clamp(this.hp / Math.max(1, this.maxHp), 0, 1);
  }

  /** Section 14: HP 0 does not remove ally; scales attack by 0.5 + 0.5h */
  get attackMultiplier(): number {
    return 0.5 + 0.5 * this.hpRatio;
  }

  /** Section 14: movement speed scaled by 0.8 + 0.2h */
  get moveMultiplier(): number {
    return 0.8 + 0.2 * this.hpRatio;
  }

  /** Section 14: defense scaled by 0.5 + 0.5h */
  get defenseMultiplier(): number {
    return 0.5 + 0.5 * this.hpRatio;
  }

  getEffectiveMoveSpeed(config: BalanceConfig): number {
    return config.roles[this.role].moveSpeed * this.moveMultiplier;
  }

  applyDamage(rawDamage: number, extraMitigation = 0): number {
    if (this.invulnTimer > 0) return 0;
    let dmg = rawDamage;
    if (this.guardTimer > 0 && this.guardMitigation > 0) {
      const effectiveMit = clamp(this.guardMitigation * this.defenseMultiplier, 0.2, 0.85);
      dmg = dmg * (1 - effectiveMit);
    }
    if (extraMitigation > 0) {
      dmg = dmg * (1 - clamp(extraMitigation, 0, 0.7));
    }
    const finalDmg = Math.max(0, Math.round(dmg));
    this.hp = Math.max(0, this.hp - finalDmg);
    if (finalDmg > 0) {
      this.hitFlashTimer = 0.2;
    }
    return finalDmg;
  }

  healRatio(ratio: number): void {
    this.hp = Math.min(this.maxHp, Math.round(this.hp + this.maxHp * ratio));
  }

  tickTimers(dt: number): void {
    this.cooldowns.autoAttack = Math.max(0, this.cooldowns.autoAttack - dt);
    this.cooldowns.linkRecovery = Math.max(0, this.cooldowns.linkRecovery - dt);
    this.cooldowns.autoLink = Math.max(0, this.cooldowns.autoLink - dt);
    this.cooldowns.parry = Math.max(0, this.cooldowns.parry - dt);
    this.cooldowns.evade = Math.max(0, this.cooldowns.evade - dt);
    this.cooldowns.bindSkill = Math.max(0, this.cooldowns.bindSkill - dt);
    this.cooldowns.skill = Math.max(0, this.cooldowns.skill - dt);

    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.parryWindowTimer = Math.max(0, this.parryWindowTimer - dt);
    this.guardTimer = Math.max(0, this.guardTimer - dt);
    if (this.guardTimer <= 0) this.guardMitigation = 0;

    this.targetHoldTimer = Math.max(0, this.targetHoldTimer - dt);
    this.positionHoldTimer = Math.max(0, this.positionHoldTimer - dt);
    this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    this.ghostTimer = Math.max(0, this.ghostTimer - dt);
    this.ghostCooldown = Math.max(0, this.ghostCooldown - dt);
    this.weaponModeHoldTimer = Math.max(0, this.weaponModeHoldTimer - dt);

    // Smoothly interpolate visual transform blend during active transform
    if (this.weaponTransformTarget !== null && this.weaponTransformTimer > 0) {
      this.weaponTransformTimer = Math.max(0, this.weaponTransformTimer - dt);
      const progress =
        1 - this.weaponTransformTimer / Math.max(0.05, this.weaponTransformDuration);
      this.weaponTransformBlend =
        this.weaponTransformTarget === 'ranged' ? progress : 1 - progress;
    } else {
      this.weaponTransformBlend = this.weaponMode === 'ranged' ? 1 : 0;
    }

    if (this.comboResetTimer > 0) {
      this.comboResetTimer = Math.max(0, this.comboResetTimer - dt);
      if (this.comboResetTimer <= 0) {
        this.comboStep = 0;
      }
    }

    if (this.stateTimer > 0) {
      this.stateTimer = Math.max(0, this.stateTimer - dt);
      if (this.stateTimer <= 0) {
        if (this.state === 'Evade') {
          this.evadeRemainingSec = 0;
        }
        this.state = 'Idle';
        this.uninterruptible = false;
        this.attackCancelable = true;
      }
    }
  }
}
