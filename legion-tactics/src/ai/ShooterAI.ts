import { distVec2, headingFromDir, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';

export class ShooterAI {
  /**
   * 10Hz AI decision for Shooter:
   * - Continuously fires from backline.
   * - Never chases enemies; avoids unnecessary movement while an enemy is in range.
   */
  decide(
    tick: number,
    unit: Unit,
    enemies: readonly Enemy[],
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
  ): void {
    if (unit.isUninterruptible() || unit.state === 'Defend') return;

    const stats = config.roles.shooter;
    const distToSlot = distVec2(unit.position, unit.slot);

    // Deadzone hysteresis for formation tracking
    if (unit.isMovingToSlot) {
      if (distToSlot <= config.movement.positionDeadzoneStop) {
        unit.isMovingToSlot = false;
      }
    } else {
      if (distToSlot >= config.movement.positionDeadzoneResume * 1.2) {
        unit.isMovingToSlot = true;
      }
    }

    const target = this.pickShootTarget(unit, enemies, stats.range);

    // If an enemy is in range and we're reasonably close to our slot, shoot instead of fidgeting
    if (target && distToSlot < 2.4 && unit.attackCooldown <= 0) {
      this.startAutoAttack(tick, unit, target, config, events, createAttackId, activeAttacks);
      return;
    }

    // Move only when formation slot has actually shifted outside deadzone
    if (unit.isMovingToSlot) {
      unit.state = 'Move';
    } else {
      unit.state = 'Hold';
      if (target) {
        unit.facing = headingFromDir(
          target.position.x - unit.position.x,
          target.position.z - unit.position.z,
        );
      }
    }
  }

  computeDesiredVelocity(unit: Unit, config: BalanceConfig): Vec2 {
    if (unit.state !== 'Move' && unit.state !== 'Return') {
      return { x: 0, z: 0 };
    }
    const dist = distVec2(unit.position, unit.slot);
    if (dist <= 0.15) return { x: 0, z: 0 };

    const stats = config.roles.shooter;
    const baseSpeed =
      config.v04.enabled && dist > 1.8
        ? Math.max(stats.speed, config.v04.companionAnchorCatchupSpeed * 1.15)
        : stats.speed;
    const speed = baseSpeed * unit.moveSpeedMultiplier(config.hpPenaltyEnabled);
    const dir = normalizeVec2({ x: unit.slot.x - unit.position.x, z: unit.slot.z - unit.position.z });
    unit.facing = headingFromDir(dir.x, dir.z);
    return { x: dir.x * speed, z: dir.z * speed };
  }

  private pickShootTarget(
    unit: Unit,
    enemies: readonly Enemy[],
    range: number,
  ): Enemy | null {
    if (unit.targetId && unit.targetHoldTimer > 0) {
      const cur = enemies.find((e) => e.id === unit.targetId && e.isAlive);
      if (cur && distVec2(cur.position, unit.position) - cur.radius <= range + 0.5) {
        return cur;
      }
    }

    let best: Enemy | null = null;
    let bestScore = Infinity;

    for (const e of enemies) {
      if (!e.isAlive) continue;
      const dist = distVec2(e.position, unit.position) - e.radius;
      if (dist > range) continue;

      // Prioritize enemies that breached frontline or threaten shooters directly
      let score = dist;
      if (e.hasBreachedFrontline) score -= 8.0;
      if (e.kind === 'large' && e.armorExposedTimer > 0) score -= 5.0;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }

    if (best) {
      if (best.id !== unit.targetId) {
        unit.targetId = best.id;
        unit.targetHoldTimer = 1.0;
      }
    } else {
      unit.targetId = null;
    }
    return best;
  }

  private startAutoAttack(
    tick: number,
    unit: Unit,
    target: Enemy,
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
  ): void {
    const stats = config.roles.shooter;
    unit.state = 'AutoAttack';
    unit.attackPhase = 'windup';
    unit.stateTimer = stats.autoWindup;
    unit.attackCooldown = stats.autoInterval;
    unit.facing = headingFromDir(
      target.position.x - unit.position.x,
      target.position.z - unit.position.z,
    );

    const attackId = createAttackId();
    const hitTick = tick + Math.max(1, Math.round(stats.autoWindup * config.tickRate));
    const damage = stats.autoDamage * unit.attackPowerMultiplier(config.hpPenaltyEnabled);

    const atk: AttackInstance = {
      id: attackId,
      sourceId: unit.id,
      sourceKind: 'unit',
      role: 'shooter',
      isCombo: false,
      targetId: target.id,
      shape: 'point',
      origin: { x: unit.position.x, z: unit.position.z },
      targetPos: { x: target.position.x, z: target.position.z },
      heading: unit.facing,
      radius: stats.range,
      length: 0,
      width: 0,
      arcRad: 0,
      startTick: tick,
      hitTick,
      damage,
      parryable: false,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    };
    activeAttacks.push(atk);
    unit.activeAttackId = attackId;

    events.emit({
      type: 'attack_started',
      tick,
      attackId,
      sourceId: unit.id,
      sourceKind: 'unit',
      role: 'shooter',
      isCombo: false,
      origin: { x: unit.position.x, z: unit.position.z },
      targetPos: { x: target.position.x, z: target.position.z },
      targetId: target.id,
    });
  }
}
