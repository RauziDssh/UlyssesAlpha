import {
  distVec2,
  forwardFromHeading,
  headingFromDir,
  normalizeVec2,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Unit } from '../entities/Unit';
import type { Enemy, BossAttackPattern } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import type { EnemyAttackDirector } from './EnemyAttackDirector';

export interface BossSummonRequest {
  bossPos: Vec2;
  count: number;
}

export class HugeAI {
  /**
   * 10Hz AI decision for all Huge (small, medium, large).
   * - Small: normal attacks need no token; group rushes can be synchronized by director.
   * - Medium heavy & Large Boss attacks: acquire Attack Token from EnemyAttackDirector first.
   */
  decide(
    tick: number,
    enemy: Enemy,
    units: readonly Unit[],
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
    director?: EnemyAttackDirector,
    onBossSummon?: (req: BossSummonRequest) => void,
  ): void {
    if (!enemy.isAlive || enemy.state === 'stagger' || enemy.state === 'windup') return;

    const stats = config.enemies[enemy.kind];

    // Pick target:
    // - If bound by an Anchor (or RingDefense Striker), fight the binder!
    // - Under v0.3 Crowd AI: Engage/Reserve enemies target nearest in-range frontline Anchor/unit (never chase Strikers off-slot)
    // - BehindLine enemies target backline Shooters!
    let target: Unit | null = null;
    if (enemy.binderId) {
      target = units.find((u) => u.id === enemy.binderId) ?? null;
    } else if (enemy.kind === 'large') {
      target = this.pickBossPrimaryTarget(enemy, units);
    } else if (config.crowdAI.enabled && enemy.crowdState !== 'BehindLine') {
      target = this.pickFrontlineEngageTarget(enemy, units);
    } else {
      target = this.pickBreakthroughTarget(enemy, units);
    }

    if (!target) return;
    enemy.targetId = target.id;

    const dist = distVec2(enemy.position, target.position) - enemy.radius - target.radius;

    if (enemy.kind === 'large') {
      this.decideBossAttack(
        tick,
        enemy,
        target,
        units,
        config,
        events,
        createAttackId,
        activeAttacks,
        director,
        onBossSummon,
      );
      return;
    }

    // Reserve enemies do not attack unless genuinely within melee range (Section 4)
    if (config.crowdAI.enabled && enemy.crowdState === 'Reserve' && dist > stats.range * 0.95) {
      return;
    }

    if (dist <= stats.range && enemy.attackCooldown <= 0) {
      if (enemy.kind === 'medium') {
        // Medium heavy AoE requires an Attack Token from EnemyAttackDirector
        if (!director || director.tryAcquireHeavyToken(tick, enemy, config)) {
          const atkId = this.startStandardAttack(
            tick,
            enemy,
            target,
            config,
            events,
            createAttackId,
            activeAttacks,
            true,
          );
          director?.bindAttackToToken(enemy.id, atkId);
        }
      } else {
        // Small normal attack: no token needed
        this.startStandardAttack(
          tick,
          enemy,
          target,
          config,
          events,
          createAttackId,
          activeAttacks,
          false,
        );
      }
    }
  }

  /**
   * Synchronizes a group rush telegraph for small enemies ready to strike.
   */
  coordinateSmallGroupRush(
    tick: number,
    enemies: readonly Enemy[],
    units: readonly Unit[],
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
    director: EnemyAttackDirector,
  ): void {
    const readySmalls = enemies.filter(
      (e) =>
        e.isAlive &&
        e.kind === 'small' &&
        e.state === 'approach' &&
        e.attackCooldown <= 0.3 &&
        e.targetId !== null,
    );

    const inRangeSmalls: Array<{ enemy: Enemy; target: Unit }> = [];
    for (const e of readySmalls) {
      const target = units.find((u) => u.id === e.targetId);
      if (!target) continue;
      const d = distVec2(e.position, target.position) - e.radius - target.radius;
      if (d <= config.enemies.small.range + 1.4) {
        inRangeSmalls.push({ enemy: e, target });
      }
    }

    if (inRangeSmalls.length < config.attackDirector.smallRushMinCount) return;
    if (!director.tryTriggerSmallGroupRush(config)) return;

    // Synchronize telegraph & hitTick for up to 4 smalls together
    const group = inRangeSmalls.slice(0, 4);
    const syncTelegraphTicks = Math.max(1, Math.round(config.enemies.small.telegraphSec * 1.2 * config.tickRate));
    const syncHitTick = tick + syncTelegraphTicks;

    for (const { enemy, target } of group) {
      const stats = config.enemies.small;
      enemy.state = 'windup';
      enemy.attackCooldown = stats.attackInterval;
      enemy.facing = headingFromDir(
        target.position.x - enemy.position.x,
        target.position.z - enemy.position.z,
      );
      const attackId = createAttackId();
      const atk: AttackInstance = {
        id: attackId,
        sourceId: enemy.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: target.id,
        shape: 'point',
        origin: { x: enemy.position.x, z: enemy.position.z },
        targetPos: { x: target.position.x, z: target.position.z },
        heading: enemy.facing,
        radius: stats.range,
        length: 0,
        width: 0,
        arcRad: 0,
        startTick: tick,
        hitTick: syncHitTick,
        damage: stats.damage,
        parryable: stats.parryable,
        isHeavy: false,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      };
      activeAttacks.push(atk);
      enemy.activeAttackId = attackId;
      events.emit({
        type: 'attack_started',
        tick,
        attackId,
        sourceId: enemy.id,
        sourceKind: 'enemy',
        origin: { x: enemy.position.x, z: enemy.position.z },
        targetPos: { x: target.position.x, z: target.position.z },
        targetId: target.id,
      });
    }
  }

  /**
   * 60Hz velocity computation for an enemy.
   */
  computeDesiredVelocity(
    enemy: Enemy,
    units: readonly Unit[],
    config: BalanceConfig,
  ): Vec2 {
    if (!enemy.isAlive || enemy.state === 'stagger' || enemy.state === 'windup') {
      return { x: 0, z: 0 };
    }

    if (enemy.isCharging && enemy.chargeTimer > 0) {
      const chargeSpeed = config.enemies[enemy.kind].speed * 3.2;
      return {
        x: enemy.chargeDir.x * chargeSpeed,
        z: enemy.chargeDir.z * chargeSpeed,
      };
    }

    const stats = config.enemies[enemy.kind];
    const target = units.find((u) => u.id === enemy.targetId);
    if (!target) return { x: 0, z: 0 };

    const dist = distVec2(enemy.position, target.position) - enemy.radius - target.radius;
    if (dist <= stats.range * 0.85) {
      enemy.facing = headingFromDir(
        target.position.x - enemy.position.x,
        target.position.z - enemy.position.z,
      );
      return { x: 0, z: 0 };
    }

    let dir = normalizeVec2({
      x: target.position.x - enemy.position.x,
      z: target.position.z - enemy.position.z,
    });

    // Unbound small/medium enemies slightly steer around Anchors to flank toward Shooters
    if (!enemy.binderId && enemy.kind !== 'large' && target.role === 'shooter') {
      const anchors = units.filter((u) => u.role === 'anchor');
      for (const a of anchors) {
        const d = distVec2(enemy.position, a.position);
        if (d < config.zoc.radius + 1.5 && d > 0.1) {
          const away = normalizeVec2({
            x: enemy.position.x - a.position.x,
            z: enemy.position.z - a.position.z,
          });
          // Steer tangentially around the Anchor
          dir = normalizeVec2({
            x: dir.x + away.x * 0.65,
            z: dir.z + away.z * 0.65,
          });
        }
      }
    }

    let speed = stats.speed;
    if (enemy.binderId) {
      // Bound by Anchor ZOC (15% for small) or Striker auxiliary intercept in RingDefense (45%)
      const binder = units.find((u) => u.id === enemy.binderId);
      if (binder?.role === 'striker') {
        speed *= config.ringDefense.strikerAuxSlowMultiplier;
      } else {
        speed *= enemy.kind === 'small' ? config.zoc.boundSpeedMultiplier : 0.45;
      }
    }

    enemy.facing = headingFromDir(dir.x, dir.z);
    return { x: dir.x * speed, z: dir.z * speed };
  }

  private pickFrontlineEngageTarget(enemy: Enemy, units: readonly Unit[]): Unit | null {
    // Prefer assigned segment's Anchor, then nearest Anchor, then nearest unit
    if (enemy.assignedSegmentId) {
      const anchorId = enemy.assignedSegmentId.replace(/^seg_/, '');
      const assignedAnchor = units.find((u) => u.id === anchorId);
      if (assignedAnchor) {
        const d = distVec2(enemy.position, assignedAnchor.position) - enemy.radius - assignedAnchor.radius;
        if (d <= 3.8) return assignedAnchor;
      }
    }
    let best: Unit | null = null;
    let bestScore = Infinity;
    for (const u of units) {
      const d = distVec2(enemy.position, u.position);
      const score = u.role === 'anchor' ? d - 2.0 : d;
      if (score < bestScore) {
        bestScore = score;
        best = u;
      }
    }
    return best ?? units[0] ?? null;
  }

  private pickBreakthroughTarget(enemy: Enemy, units: readonly Unit[]): Unit | null {
    // Unbound small/medium enemies aim to break through to backline Shooters (Section 9)
    const shooters = units.filter((u) => u.role === 'shooter');
    let best: Unit | null = null;
    let bestDist = Infinity;

    for (const s of shooters) {
      const d = distVec2(enemy.position, s.position);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }

    return best ?? units[0] ?? null;
  }

  private pickBossPrimaryTarget(boss: Enemy, units: readonly Unit[]): Unit | null {
    // Anchors draw the boss's frontal attention (directional guidance)
    const anchors = units.filter((u) => u.role === 'anchor');
    let best: Unit | null = null;
    let bestDist = Infinity;
    for (const a of anchors) {
      const d = distVec2(boss.position, a.position);
      if (d < bestDist) {
        bestDist = d;
        best = a;
      }
    }
    return best ?? units[0] ?? null;
  }

  private startStandardAttack(
    tick: number,
    enemy: Enemy,
    target: Unit,
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
    isHeavy: boolean,
  ): number {
    const stats = config.enemies[enemy.kind];
    enemy.state = 'windup';
    enemy.attackCooldown = stats.attackInterval;
    enemy.facing = headingFromDir(
      target.position.x - enemy.position.x,
      target.position.z - enemy.position.z,
    );

    const attackId = createAttackId();
    const telegraphTicks = Math.max(1, Math.round(stats.telegraphSec * config.tickRate));
    const hitTick = tick + telegraphTicks;

    const isMedium = enemy.kind === 'medium';
    const atk: AttackInstance = {
      id: attackId,
      sourceId: enemy.id,
      sourceKind: 'enemy',
      isCombo: false,
      targetId: target.id,
      shape: isMedium ? 'circle' : 'point',
      origin: { x: enemy.position.x, z: enemy.position.z },
      targetPos: { x: target.position.x, z: target.position.z },
      heading: enemy.facing,
      radius: isMedium ? stats.aoeRadius : stats.range,
      length: 0,
      width: 0,
      arcRad: 0,
      startTick: tick,
      hitTick,
      damage: stats.damage,
      parryable: stats.parryable,
      isHeavy,
      usesDirectorToken: isHeavy,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    };
    activeAttacks.push(atk);
    enemy.activeAttackId = attackId;

    events.emit({
      type: 'attack_started',
      tick,
      attackId,
      sourceId: enemy.id,
      sourceKind: 'enemy',
      origin: { x: enemy.position.x, z: enemy.position.z },
      targetPos: { x: target.position.x, z: target.position.z },
      targetId: target.id,
    });
    return attackId;
  }

  private decideBossAttack(
    tick: number,
    boss: Enemy,
    primaryTarget: Unit,
    units: readonly Unit[],
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
    director?: EnemyAttackDirector,
    onBossSummon?: (req: BossSummonRequest) => void,
  ): void {
    if (boss.attackCooldown > 0) return;

    const stats = config.enemies.large;
    const dist = distVec2(boss.position, primaryTarget.position) - boss.radius - primaryTarget.radius;

    // Trigger summons at 70% and 35% HP (capped at maxSummons = 2)
    if (
      onBossSummon &&
      boss.bossSummonsUsed < config.boss.maxSummons &&
      ((boss.bossSummonsUsed === 0 && boss.hpRatio <= 0.72) ||
        (boss.bossSummonsUsed === 1 && boss.hpRatio <= 0.36))
    ) {
      boss.bossSummonsUsed += 1;
      boss.attackCooldown = stats.attackInterval;
      boss.armorExposedTimer = config.boss.armorExposeDurationSec;
      events.emit({ type: 'boss_armor_exposed', tick, enemyId: boss.id });
      onBossSummon({
        bossPos: { x: boss.position.x, z: boss.position.z },
        count: config.boss.summonCount,
      });
      return;
    }

    // Acquire heavy attack token so Boss heavy telegraphs don't overlap excessively with Medium heavy attacks
    if (director && !director.tryAcquireHeavyToken(tick, boss, config)) {
      return;
    }

    const cycle: BossAttackPattern[] = ['sweep', 'ranged', 'charge', 'aoe'];
    const pattern = cycle[boss.bossPatternIndex % cycle.length];

    // If too far for melee sweep/aoe, allow ranged or charge
    let chosen: BossAttackPattern = pattern;
    if ((chosen === 'sweep' || chosen === 'aoe') && dist > config.boss.sweepRange + 1.0) {
      chosen = dist <= config.boss.chargeRange ? 'charge' : 'ranged';
    }

    boss.bossPatternIndex += 1;
    boss.state = 'windup';
    boss.attackCooldown = stats.attackInterval;

    const attackId = createAttackId();
    const telegraphTicks = Math.max(1, Math.round(stats.telegraphSec * config.tickRate));
    const hitTick = tick + telegraphTicks;

    let atk: AttackInstance;

    if (chosen === 'sweep') {
      boss.facing = headingFromDir(
        primaryTarget.position.x - boss.position.x,
        primaryTarget.position.z - boss.position.z,
      );
      atk = {
        id: attackId,
        sourceId: boss.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: primaryTarget.id,
        shape: 'cone',
        origin: { x: boss.position.x, z: boss.position.z },
        targetPos: { x: primaryTarget.position.x, z: primaryTarget.position.z },
        heading: boss.facing,
        radius: config.boss.sweepRange + boss.radius,
        length: 0,
        width: 0,
        arcRad: config.boss.sweepArcRad,
        startTick: tick,
        hitTick,
        damage: stats.damage,
        parryable: true,
        isLocalBossPressure: true,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      };
    } else if (chosen === 'charge') {
      boss.facing = headingFromDir(
        primaryTarget.position.x - boss.position.x,
        primaryTarget.position.z - boss.position.z,
      );
      const fwd = forwardFromHeading(boss.facing);
      boss.chargeDir = fwd;
      // Armor becomes exposed after charge windup/impact (combo opportunity)
      boss.armorExposedTimer = config.boss.armorExposeDurationSec;
      events.emit({ type: 'boss_armor_exposed', tick, enemyId: boss.id });
      atk = {
        id: attackId,
        sourceId: boss.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: primaryTarget.id,
        shape: 'rect',
        origin: { x: boss.position.x, z: boss.position.z },
        targetPos: {
          x: boss.position.x + fwd.x * config.boss.chargeRange,
          z: boss.position.z + fwd.z * config.boss.chargeRange,
        },
        heading: boss.facing,
        radius: 0,
        length: config.boss.chargeRange,
        width: config.boss.chargeWidth,
        arcRad: 0,
        startTick: tick,
        hitTick,
        damage: stats.damage * 1.15,
        parryable: true,
        isLocalBossPressure: true,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      };
    } else if (chosen === 'aoe') {
      // Wide circular slam around boss (non-parryable -> Evade / SPREAD)
      atk = {
        id: attackId,
        sourceId: boss.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: null,
        shape: 'circle',
        origin: { x: boss.position.x, z: boss.position.z },
        targetPos: { x: boss.position.x, z: boss.position.z },
        heading: boss.facing,
        radius: config.boss.aoeRadius + boss.radius,
        length: 0,
        width: 0,
        arcRad: 0,
        startTick: tick,
        hitTick,
        damage: stats.damage * 1.1,
        parryable: false,
        isLocalBossPressure: true,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      };
    } else {
      // Ranged barrage targeting a backline Shooter (non-parryable -> Evade / SPREAD)
      const shooters = units.filter((u) => u.role === 'shooter');
      const rTarget = shooters[boss.bossPatternIndex % Math.max(1, shooters.length)] ?? primaryTarget;
      boss.facing = headingFromDir(
        rTarget.position.x - boss.position.x,
        rTarget.position.z - boss.position.z,
      );
      atk = {
        id: attackId,
        sourceId: boss.id,
        sourceKind: 'enemy',
        isCombo: false,
        targetId: rTarget.id,
        shape: 'circle',
        origin: { x: boss.position.x, z: boss.position.z },
        targetPos: { x: rTarget.position.x, z: rTarget.position.z },
        heading: boss.facing,
        radius: config.boss.rangedRadius,
        length: 0,
        width: 0,
        arcRad: 0,
        startTick: tick,
        hitTick,
        damage: stats.damage * 0.75,
        parryable: false,
        isLocalBossPressure: false,
        resolved: false,
        parried: false,
        hitEntityIds: new Set(),
      };
    }

    atk.isHeavy = true;
    atk.usesDirectorToken = true;
    activeAttacks.push(atk);
    boss.activeAttackId = attackId;
    director?.bindAttackToToken(boss.id, attackId);

    events.emit({
      type: 'attack_started',
      tick,
      attackId,
      sourceId: boss.id,
      sourceKind: 'enemy',
      origin: { x: atk.origin.x, z: atk.origin.z },
      targetPos: { x: atk.targetPos.x, z: atk.targetPos.z },
      targetId: atk.targetId,
    });
  }
}
