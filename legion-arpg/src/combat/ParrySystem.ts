import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { AttackInstance } from '../entities/AttackInstance';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { StaggerSystem } from './StaggerSystem';

/**
 * Personal Parry System (Section 6.3):
 * - Only attacks actually hitting the currently controlled character can be manually parried.
 * - Window 200ms, cooldown 0.6s.
 * - Early press transitions to a short guard mitigation window (no QTE).
 * - Success negates damage for the controlled character ONLY (does NOT make other allies in an AoE invulnerable),
 *   staggers the attacking enemy for 0.8s, and triggers parry_success event.
 */
export class ParrySystem {
  triggerParry(unit: Unit, config: BalanceConfig, isAnchorHeavyGuard = false): boolean {
    if (unit.cooldowns.parry > 0) return false;
    if (unit.state === 'Evade') return false;
    if (unit.uninterruptible && !unit.attackCancelable) return false;

    unit.parryWindowTimer = config.parryWindowSec;
    unit.guardTimer = isAnchorHeavyGuard
      ? config.parryWindowSec + 0.55
      : config.parryWindowSec + config.earlyGuardDurationSec;
    unit.guardMitigation = isAnchorHeavyGuard
      ? config.allyAnchorGuardMitigation
      : config.earlyGuardMitigation;
    unit.cooldowns.parry = config.parryCooldownSec;
    unit.state = 'Defend';
    unit.stateTimer = Math.max(config.parryWindowSec, 0.25);
    return true;
  }

  /**
   * Checks if the controlled unit parries an incoming enemy attack.
   * Returns true if parried (attack damage negated for this unit).
   */
  tryResolveParry(
    attack: AttackInstance,
    unit: Unit,
    isControlledUnit: boolean,
    attacker: Enemy | undefined,
    config: BalanceConfig,
    staggerSystem: StaggerSystem,
    events: EventBus,
    simTick: number,
  ): boolean {
    if (!isControlledUnit) return false;
    if (!attack.parryable) return false;
    if (unit.parryWindowTimer <= 0) return false;

    // Mark unit as handled so it takes zero damage from this attackId
    attack.hitTargetSet.add(unit.id);
    unit.parryWindowTimer = 0;

    if (attacker && attacker.isAlive) {
      staggerSystem.triggerStagger(
        attacker,
        config.parryEnemyStaggerSec,
        config,
        events,
        simTick,
        true,
      );
      events.emit({
        type: 'parry_success',
        tick: simTick,
        unitId: unit.id,
        enemyId: attacker.id,
        position: { x: unit.position.x, z: unit.position.z },
      });
    }
    return true;
  }
}
