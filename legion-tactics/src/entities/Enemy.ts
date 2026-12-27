import type { Vec2 } from '../core/Math2D';
import type { EnemyKind, EnemyStats } from '../config/balance';
import type { UnitId } from '../config/formations';

export type EnemyState = 'approach' | 'windup' | 'attack' | 'stagger' | 'dead';

export type CrowdMoveState = 'Approach' | 'Reserve' | 'Engage' | 'BreachTransit' | 'BehindLine';

export type BossAttackPattern = 'sweep' | 'charge' | 'aoe' | 'ranged' | 'summon';

export class Enemy {
  readonly id: string;
  readonly kind: EnemyKind;
  readonly radius: number;

  position: Vec2;
  prevPosition: Vec2;
  velocity: Vec2 = { x: 0, z: 0 };
  facing = Math.PI; // Facing South (+Z) by default

  hp: number;
  maxHp: number;
  pressure: number;

  state: EnemyState = 'approach';
  targetId: UnitId | null = null;
  binderId: UnitId | null = null;

  attackCooldown: number;
  staggerTimer = 0;
  activeAttackId: number | null = null;

  /** Telemetry: ensures frontline breach is counted once per enemy */
  hasBreachedFrontline = false;

  /** v0.3 Crowd AI state (orthogonal to combat windup/attack/stagger) */
  groupId: string | null = null;
  crowdState: CrowdMoveState = 'Approach';
  assignedSegmentId: string | null = null;
  assignedSlotId: string | null = null;
  slotHoldTimer = 0;
  reserveRow = 0;
  reserveCol = 0;
  breachSegmentId: string | null = null;
  /** Telemetry flags so unauthorized crossings / flank bypasses are counted cleanly */
  unauthorizedCrossLogged = false;
  flankBypassLogged = false;

  /** Medium charge / Boss state */
  bossSummonsUsed = 0;
  bossPatternIndex = 0;
  armorExposedTimer = 0;
  isCharging = false;
  chargeDir: Vec2 = { x: 0, z: 1 };
  chargeTimer = 0;

  constructor(id: string, kind: EnemyKind, stats: EnemyStats, initialPos: Vec2) {
    this.id = id;
    this.kind = kind;
    this.radius = stats.radius;
    this.hp = stats.maxHp;
    this.maxHp = stats.maxHp;
    this.pressure = stats.pressure;
    this.position = { x: initialPos.x, z: initialPos.z };
    this.prevPosition = { x: initialPos.x, z: initialPos.z };
    this.attackCooldown = stats.attackInterval * 0.4;
  }

  get isAlive(): boolean {
    return this.state !== 'dead' && this.hp > 0;
  }

  get hpRatio(): number {
    return this.maxHp > 0 ? Math.max(0, this.hp / this.maxHp) : 0;
  }
}
