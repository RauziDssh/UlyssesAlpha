import { distVec2, headingFromDir, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';

export class AnchorAI {
  /**
   * 10Hz AI decision for Anchor:
   * - Never chases enemies beyond localInterceptRange from effective slot.
   * - Separates attack target from movement goal (slot).
   * - Uses deadzone hysteresis (stop 0.6m / resume 0.95m) to prevent jitter.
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

    const roleStats = config.roles.anchor;
    const effSlot = unit.getEffectiveSlot();
    const distToSlot = distVec2(unit.position, effSlot);

    // Deadzone hysteresis for slot return
    if (unit.isMovingToSlot) {
      if (distToSlot <= config.movement.positionDeadzoneStop) {
        unit.isMovingToSlot = false;
      }
    } else {
      if (distToSlot >= config.movement.positionDeadzoneResume) {
        unit.isMovingToSlot = true;
      }
    }

    // Select or maintain attack target (minimum hold 1s unless dead/out of range)
    const maxAttackDist = roleStats.range + config.zoc.localInterceptRange;
    let target = this.resolveTarget(unit, enemies, effSlot, maxAttackDist);

    if (target) {
      const distToTarget = distVec2(unit.position, target.position) - target.radius;
      if (distToTarget <= roleStats.range && unit.attackCooldown <= 0) {
        this.startAutoAttack(tick, unit, target, config, events, createAttackId, activeAttacks);
        return;
      }
    }

    // Movement state: stay planted at slot unless drifted outside deadzone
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

  /**
   * 60Hz movement execution for Anchor.
   */
  computeDesiredVelocity(unit: Unit, enemies: readonly Enemy[], config: BalanceConfig): Vec2 {
    if (unit.state !== 'Move' && unit.state !== 'Return') {
      return { x: 0, z: 0 };
    }

    const roleStats = config.roles.anchor;
    const effSlot = unit.getEffectiveSlot();
    const distToSlot = distVec2(unit.position, effSlot);
    // Non-leader Anchors can accelerate up to companionAnchorCatchupSpeed (4.2 m/s) when catching up to Leader
    const baseSpeed =
      config.v04.enabled && distToSlot > 1.2
        ? Math.max(roleStats.speed, config.v04.companionAnchorCatchupSpeed)
        : roleStats.speed;
    const speed = baseSpeed * unit.moveSpeedMultiplier(config.hpPenaltyEnabled);

    // Default movement goal is effective slot
    let goal: Vec2 = effSlot;

    // Allow tiny local intercept step within localInterceptRange of effSlot
    if (!unit.isMovingToSlot && unit.targetId) {
      const target = enemies.find((e) => e.id === unit.targetId && e.isAlive);
      if (target) {
        const dirToTarget = normalizeVec2({
          x: target.position.x - effSlot.x,
          z: target.position.z - effSlot.z,
        });
        const distFromSlot = Math.min(
          config.zoc.localInterceptRange,
          Math.max(0, distVec2(target.position, effSlot) - roleStats.range * 0.85 - target.radius),
        );
        goal = {
          x: effSlot.x + dirToTarget.x * distFromSlot,
          z: effSlot.z + dirToTarget.z * distFromSlot,
        };
      }
    }

    const dist = distVec2(unit.position, goal);
    if (dist <= 0.15) return { x: 0, z: 0 };

    const dir = normalizeVec2({ x: goal.x - unit.position.x, z: goal.z - unit.position.z });
    unit.facing = headingFromDir(dir.x, dir.z);
    return { x: dir.x * speed, z: dir.z * speed };
  }

  private resolveTarget(
    unit: Unit,
    enemies: readonly Enemy[],
    effSlot: Vec2,
    maxDistFromSlot: number,
  ): Enemy | null {
    // Keep existing target during hold timer if still alive and within reach
    if (unit.targetId && unit.targetHoldTimer > 0) {
      const current = enemies.find((e) => e.id === unit.targetId && e.isAlive);
      if (current && distVec2(current.position, effSlot) - current.radius <= maxDistFromSlot + 0.5) {
        return current;
      }
    }

    // Prefer bound enemies, then closest enemy within local intercept range
    let best: Enemy | null = null;
    let bestScore = Infinity;

    for (const e of enemies) {
      if (!e.isAlive) continue;
      const distFromSlot = distVec2(e.position, effSlot) - e.radius;
      if (distFromSlot > maxDistFromSlot) continue;

      const isBoundByMe = e.binderId === unit.id;
      const score = distFromSlot - (isBoundByMe ? 3.0 : 0);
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
      unit.targetHoldTimer = 0;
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
    const stats = config.roles.anchor;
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
      role: 'anchor',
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
      role: 'anchor',
      isCombo: false,
      origin: { x: unit.position.x, z: unit.position.z },
      targetPos: { x: target.position.x, z: target.position.z },
      targetId: target.id,
    });
  }
}
