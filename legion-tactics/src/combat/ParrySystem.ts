import { distVec2, headingFromDir } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { UnitId } from '../config/formations';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import type { LegionController } from '../legion/LegionController';
import { TargetSelector } from './TargetSelector';

export type ParryOutcome = 'window_opened' | 'on_cooldown';

export interface ParryDebugInfo {
  windowRemainingSec: number;
  cooldownRemainingSec: number;
  eligibleUnitIds: UnitId[];
  reservedPairs: Array<{ unitId: UnitId; attackId: number }>;
}

/**
 * v0.2 Legion Parry:
 * - Single squad-wide parry input opens a 200ms interception window (0.6s legion cooldown).
 * - Automatically assigns eligible interceptors (target or nearby Anchor) per incoming parryable attack.
 * - Reserves each interceptor so one Lily cannot parry multiple simultaneous attacks.
 * - Multiple simultaneous attacks can be parried by distinct eligible Lilies.
 * - Insufficient candidates fall back cleanly to normal AI defense with zero double resolution.
 */
export class ParrySystem {
  private readonly targetSelector = new TargetSelector();

  /**
   * Opens the Legion-wide parry window on Right Click / R1 press.
   */
  triggerLegionParry(
    tick: number,
    legion: LegionController,
    config: BalanceConfig,
    events: EventBus,
  ): ParryOutcome {
    if (legion.parryWindowCooldown > 0) {
      return 'on_cooldown';
    }

    legion.parryWindowTimer = config.legionParry.windowSec;
    legion.parryWindowCooldown = config.legionParry.legionCooldownSec;
    legion.parryWindowHadSuccess = false;

    events.emit({
      type: 'legion_parry_window',
      tick,
      durationSec: config.legionParry.windowSec,
    });
    return 'window_opened';
  }

  /**
   * Resolves any incoming parryable attacks while the Legion parry window is active.
   * Must be called BEFORE DamageSystem.resolveAttacks on the same tick.
   */
  update(
    tick: number,
    dt: number,
    legion: LegionController,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    activeAttacks: AttackInstance[],
    config: BalanceConfig,
    events: EventBus,
  ): ParryDebugInfo {
    legion.parryWindowCooldown = Math.max(0, legion.parryWindowCooldown - dt);

    // Clear stale reservations for resolved attacks
    const activeIds = new Set(activeAttacks.filter((a) => !a.resolved).map((a) => a.id));
    for (const u of units) {
      if (u.reservedParryAttackId !== null && !activeIds.has(u.reservedParryAttackId)) {
        u.reservedParryAttackId = null;
      }
    }

    const reservedPairs: Array<{ unitId: UnitId; attackId: number }> = [];

    if (legion.parryWindowTimer > 0) {
      const justWindowTicks = Math.round(config.legionParry.windowSec * config.tickRate);
      const enemyMap = new Map(enemies.map((e) => [e.id, e]));

      // Sort unresolved parryable enemy attacks by soonest hitTick
      const parryable = activeAttacks
        .filter(
          (atk) =>
            !atk.resolved &&
            !atk.parried &&
            atk.sourceKind === 'enemy' &&
            atk.parryable &&
            atk.hitTick >= tick &&
            atk.hitTick - tick <= justWindowTicks,
        )
        .sort((a, b) => a.hitTick - b.hitTick);

      for (const atk of parryable) {
        const sourceEnemy = enemyMap.get(atk.sourceId);
        if (!sourceEnemy || !sourceEnemy.isAlive) continue;

        const interceptor = this.findInterceptor(atk, sourceEnemy, units, config);
        if (interceptor) {
          // Reserve interceptor and resolve this attack ONCE
          interceptor.reservedParryAttackId = atk.id;
          interceptor.parryRecovery = config.legionParry.unitRecoverySec;
          reservedPairs.push({ unitId: interceptor.id, attackId: atk.id });

          atk.parried = true;
          atk.resolved = true;

          sourceEnemy.state = 'stagger';
          sourceEnemy.staggerTimer = config.parry.staggerDurationSec;
          sourceEnemy.activeAttackId = null;
          sourceEnemy.isCharging = false;

          // Cancel any windup AutoAttack on interceptor
          if (interceptor.state === 'AutoAttack' && interceptor.activeAttackId !== null) {
            for (const a of activeAttacks) {
              if (a.id === interceptor.activeAttackId && !a.resolved) a.resolved = true;
            }
            interceptor.activeAttackId = null;
          }

          interceptor.state = 'Defend';
          interceptor.attackPhase = 'none';
          interceptor.stateTimer = 0.25;
          interceptor.guardTimer = 0.25;
          interceptor.facing = headingFromDir(
            sourceEnemy.position.x - interceptor.position.x,
            sourceEnemy.position.z - interceptor.position.z,
          );

          legion.parryWindowHadSuccess = true;
          events.emit({
            type: 'parry_success',
            tick,
            unitId: interceptor.id,
            enemyId: sourceEnemy.id,
            attackId: atk.id,
            position: { x: interceptor.position.x, z: interceptor.position.z },
          });
        } else if (atk.hitTick === tick) {
          // Insufficient eligible interceptors -> fall back cleanly to AI normal defense
          events.emit({
            type: 'legion_parry_fallback',
            tick,
            attackId: atk.id,
            reason: 'insufficient_candidates',
          });
        }
      }

      // Advance parry window timer
      legion.parryWindowTimer = Math.max(0, legion.parryWindowTimer - dt);
      if (legion.parryWindowTimer <= 0 && !legion.parryWindowHadSuccess) {
        events.emit({ type: 'legion_parry_miss', tick });
      }
    }

    const eligibleUnitIds = units
      .filter((u) => u.canBeDefenseInterrupted() && u.parryRecovery <= 0 && u.reservedParryAttackId === null)
      .map((u) => u.id);

    return {
      windowRemainingSec: legion.parryWindowTimer,
      cooldownRemainingSec: legion.parryWindowCooldown,
      eligibleUnitIds,
      reservedPairs,
    };
  }

  private findInterceptor(
    atk: AttackInstance,
    sourceEnemy: Enemy,
    units: readonly Unit[],
    config: BalanceConfig,
  ): Unit | null {
    const candidates: Array<{ unit: Unit; priority: number }> = [];

    for (const u of units) {
      // Respect action state (attacking Lilies keep defense tradeoff), individual recovery, and reservation
      if (!u.canBeDefenseInterrupted()) continue;
      if (u.parryRecovery > 0) continue;
      if (u.reservedParryAttackId !== null) continue;

      const isDirectTarget =
        atk.targetId === u.id ||
        this.targetSelector.isPointInAttack(u.position, u.radius + 0.5, atk);

      // Avoid pulling a breached Anchor away from its own line unless it is the direct target
      if (u.role === 'anchor' && u.frontlineStatus === 'breached' && !isDirectTarget) {
        continue;
      }

      const roleStats = config.roles[u.role];
      const reachLimit =
        (u.role === 'anchor'
          ? roleStats.range + config.legionParry.maxReachBonus + 2.0
          : roleStats.range + config.legionParry.maxReachBonus) + sourceEnemy.radius;

      const distToEnemy = distVec2(u.position, sourceEnemy.position);
      const distToTargetPos = distVec2(u.position, atk.targetPos);

      if (isDirectTarget || distToEnemy <= reachLimit || (u.role === 'anchor' && distToTargetPos <= reachLimit)) {
        let prio = Math.min(distToEnemy, distToTargetPos);
        // Prefer direct target or Anchor with spare frontline capacity
        if (isDirectTarget) prio -= 4.5;
        if (u.role === 'anchor') prio -= 3.0;
        if (u.role === 'anchor' && u.pressureRatio > 1.0) prio += 2.0;
        candidates.push({ unit: u, priority: prio });
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.priority - b.priority);
    return candidates[0].unit;
  }
}
