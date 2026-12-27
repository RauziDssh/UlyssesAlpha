import type { BalanceConfig, EnemyKind } from '../config/balance';
import { clamp, forwardFromHeading, type Vec2 } from '../core/Math2D';

export type EnemyState =
  | 'Idle'
  | 'Approach'
  | 'Windup'
  | 'Attack'
  | 'Recover'
  | 'Staggered'
  | 'Bound'
  | 'Launched';

export interface WeakPointState {
  active: boolean;
  exposedTimer: number;
  offsetForward: number;
  radius: number;
}

export class Enemy {
  readonly id: string;
  readonly kind: EnemyKind;
  readonly radius: number;
  readonly attackRange: number;

  maxHp: number;
  hp: number;
  moveSpeed: number;

  position: Vec2;
  velocity: Vec2 = { x: 0, z: 0 };
  facing = Math.PI; // Facing South (+Z) toward party

  state: EnemyState = 'Idle';
  stateTimer = 0;

  targetId: string | null = null;
  targetHoldTimer = 0;

  /** Attack timers and heavy attack token */
  normalAttackCooldown = 0.8;
  heavyAttackCooldown = 2.0;
  currentAttackId: string | null = null;
  hasAttackToken = false;

  /** Stagger & Status */
  stagger = 0;
  staggerMax: number;
  staggerDurationSec: number;
  staggerImmunityTimer = 0;
  boundTimer = 0;
  launchTimer = 0;
  launchHeight = 0;
  armorBrokenTimer = 0;

  /** Weak point (for medium & large) */
  weakPoint: WeakPointState;

  /** Visual flash timer */
  hitFlashTimer = 0;
  /** Player followup link marker timer */
  playerFollowupTimer = 0;

  constructor(id: string, kind: EnemyKind, spawnPos: Vec2, config: BalanceConfig) {
    this.id = id;
    this.kind = kind;
    const stats = config.enemies[kind];
    this.maxHp = stats.maxHp;
    this.hp = stats.maxHp;
    this.moveSpeed = stats.moveSpeed;
    this.radius = stats.radius;
    this.attackRange = stats.attackRange;
    this.staggerMax = stats.staggerMax;
    this.staggerDurationSec = stats.staggerDurationSec;
    this.position = { x: spawnPos.x, z: spawnPos.z };

    this.weakPoint = {
      active: stats.hasWeakPoint,
      exposedTimer: stats.hasWeakPoint ? 999 : 0,
      offsetForward: kind === 'large' ? 1.4 : 0.7,
      radius: kind === 'large' ? 0.95 : 0.6,
    };
  }

  get isAlive(): boolean {
    return this.hp > 0;
  }

  get hpRatio(): number {
    return clamp(this.hp / Math.max(1, this.maxHp), 0, 1);
  }

  get staggerRatio(): number {
    return clamp(this.stagger / Math.max(1, this.staggerMax), 0, 1);
  }

  getWeakPointWorldPos(): Vec2 {
    const fwd = forwardFromHeading(this.facing);
    return {
      x: this.position.x + fwd.x * this.weakPoint.offsetForward,
      z: this.position.z + fwd.z * this.weakPoint.offsetForward,
    };
  }

  applyDamage(amount: number): number {
    if (!this.isAlive) return 0;
    const dmg = Math.max(1, Math.round(amount));
    this.hp = Math.max(0, this.hp - dmg);
    this.hitFlashTimer = 0.14;
    return dmg;
  }

  tickTimers(dt: number): void {
    this.normalAttackCooldown = Math.max(0, this.normalAttackCooldown - dt);
    this.heavyAttackCooldown = Math.max(0, this.heavyAttackCooldown - dt);
    this.targetHoldTimer = Math.max(0, this.targetHoldTimer - dt);
    this.staggerImmunityTimer = Math.max(0, this.staggerImmunityTimer - dt);
    this.armorBrokenTimer = Math.max(0, this.armorBrokenTimer - dt);
    this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    this.playerFollowupTimer = Math.max(0, this.playerFollowupTimer - dt);

    if (this.boundTimer > 0) {
      this.boundTimer = Math.max(0, this.boundTimer - dt);
      if (this.boundTimer <= 0 && this.state === 'Bound') {
        this.state = 'Idle';
      }
    }

    if (this.launchTimer > 0) {
      this.launchTimer = Math.max(0, this.launchTimer - dt);
      const t = this.launchTimer / 0.7;
      this.launchHeight = Math.sin(clamp(t, 0, 1) * Math.PI) * 1.8;
      if (this.launchTimer <= 0) {
        this.launchHeight = 0;
        if (this.state === 'Launched') this.state = 'Idle';
      }
    }

    if (this.stateTimer > 0) {
      this.stateTimer = Math.max(0, this.stateTimer - dt);
      if (this.stateTimer <= 0) {
        if (this.state === 'Staggered') {
          this.stagger = 0;
          this.state = 'Idle';
        } else if (this.state === 'Recover') {
          this.state = 'Idle';
        }
      }
    }
  }
}
