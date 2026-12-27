import { distVec2, headingFromDir, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { BalanceConfig, TacticalCommandType } from '../config/balance';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import { TACTICAL_COMMANDS } from '../legion/TacticalCommand';

export class StrikerAI {
  /**
   * 10Hz AI decision for Striker:
   * Wait -> Approach (within max 8m assault distance) -> Attack -> Return to slot -> Hold.
   * Continuous chasing is forbidden; if target moves beyond max assault distance, abort and Return.
   */
  decide(
    tick: number,
    unit: Unit,
    command: TacticalCommandType,
    isRingDefense: boolean,
    enemies: readonly Enemy[],
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
  ): void {
    if (unit.isUninterruptible() || unit.state === 'Defend') return;

    const stats = config.roles.striker;
    const distFromSlot = distVec2(unit.position, unit.slot);

    // If returning, keep returning until back inside slot deadzone
    if (unit.state === 'Return') {
      if (distFromSlot <= config.movement.positionDeadzoneStop) {
        unit.state = 'Hold';
        unit.assaultOrigin = null;
        unit.targetId = null;
        unit.isMovingToSlot = false;
      }
      return;
    }

    // Max assault distance shrinks during RingDefense so Strikers don't leave holes in the outer ring
    const maxRingDist = isRingDefense
      ? config.ringDefense.strikerMaxRingAssaultDist
      : config.movement.strikerMaxAssaultDist;

    // If striker drifted beyond max assault distance, force Return
    if (distFromSlot > maxRingDist + 1.0) {
      unit.state = 'Return';
      unit.targetId = null;
      return;
    }

    // Under RingDefense or HOLD, strikers stay tighter to their assigned slot
    const cmdMeta = TACTICAL_COMMANDS[command];
    const maxAssaultRange = isRingDefense
      ? config.ringDefense.strikerMaxRingAssaultDist
      : Math.min(
          config.movement.strikerMaxAssaultDist,
          command === 'HOLD' ? 5.5 : config.movement.strikerMaxAssaultDist + cmdMeta.strikerFlankBonus * 0.25,
        );

    // Only initiate a new assault if cooldown is ready and near slot (or already assaulting)
    const target = this.pickAssaultTarget(unit, enemies, maxAssaultRange);

    if (target && unit.attackCooldown <= 0) {
      const distToTarget = distVec2(unit.position, target.position) - target.radius;
      if (distToTarget <= stats.range) {
        this.startAutoAttack(tick, unit, target, config, events, createAttackId, activeAttacks);
        return;
      }
      // Approach target (without exceeding maxAssaultRange from slot)
      const targetDistFromSlot = distVec2(target.position, unit.slot) - target.radius;
      if (targetDistFromSlot <= maxAssaultRange) {
        unit.assaultOrigin = { x: unit.slot.x, z: unit.slot.z };
        unit.state = 'Move';
        return;
      }
    }

    // Otherwise hold or return to slot
    if (distFromSlot >= config.movement.positionDeadzoneResume) {
      unit.state = 'Return';
      unit.isMovingToSlot = true;
    } else if (distFromSlot <= config.movement.positionDeadzoneStop) {
      unit.state = 'Hold';
      unit.isMovingToSlot = false;
    }
  }

  computeDesiredVelocity(unit: Unit, enemies: readonly Enemy[], config: BalanceConfig): Vec2 {
    const stats = config.roles.striker;
    const speed = stats.speed * unit.moveSpeedMultiplier(config.hpPenaltyEnabled);

    if (unit.state === 'Return') {
      const dist = distVec2(unit.position, unit.slot);
      if (dist <= 0.15) return { x: 0, z: 0 };
      const dir = normalizeVec2({ x: unit.slot.x - unit.position.x, z: unit.slot.z - unit.position.z });
      unit.facing = headingFromDir(dir.x, dir.z);
      return { x: dir.x * speed, z: dir.z * speed };
    }

    if (unit.state === 'Move' && unit.targetId) {
      const target = enemies.find((e) => e.id === unit.targetId && e.isAlive);
      if (!target) {
        unit.state = 'Return';
        return { x: 0, z: 0 };
      }
      // Never extend assault beyond maxAssaultDist from slot
      if (distVec2(target.position, unit.slot) - target.radius > config.movement.strikerMaxAssaultDist) {
        unit.state = 'Return';
        return { x: 0, z: 0 };
      }
      const dir = normalizeVec2({
        x: target.position.x - unit.position.x,
        z: target.position.z - unit.position.z,
      });
      unit.facing = headingFromDir(dir.x, dir.z);
      return { x: dir.x * speed, z: dir.z * speed };
    }

    return { x: 0, z: 0 };
  }

  private pickAssaultTarget(
    unit: Unit,
    enemies: readonly Enemy[],
    maxAssaultRange: number,
  ): Enemy | null {
    if (unit.targetId && unit.targetHoldTimer > 0) {
      const cur = enemies.find((e) => e.id === unit.targetId && e.isAlive);
      if (cur && distVec2(cur.position, unit.slot) - cur.radius <= maxAssaultRange) {
        return cur;
      }
    }

    let best: Enemy | null = null;
    let bestScore = Infinity;

    for (const e of enemies) {
      if (!e.isAlive) continue;
      const distFromSlot = distVec2(e.position, unit.slot) - e.radius;
      if (distFromSlot > maxAssaultRange) continue;

      // Prefer breached enemies, staggered enemies, or exposed boss, then closest
      let score = distFromSlot;
      if (e.hasBreachedFrontline) score -= 4.0;
      if (e.state === 'stagger' || e.armorExposedTimer > 0) score -= 3.0;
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
    const stats = config.roles.striker;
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
      role: 'striker',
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
      role: 'striker',
      isCombo: false,
      origin: { x: unit.position.x, z: unit.position.z },
      targetPos: { x: target.position.x, z: target.position.z },
      targetId: target.id,
    });
  }
}
