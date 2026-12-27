import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { Enemy } from '../entities/Enemy';

/**
 * Manages enemy stagger gauge, stagger trigger, reset, and immunity window (Section 13.4).
 * Guarantees no infinite stunlock (resets gauge and applies staggerImmunitySec after stagger ends).
 */
export class StaggerSystem {
  applyStagger(
    enemy: Enemy,
    amount: number,
    config: BalanceConfig,
    events: EventBus,
    simTick: number,
  ): boolean {
    if (!enemy.isAlive || amount <= 0) return false;
    if (enemy.state === 'Staggered' || enemy.staggerImmunityTimer > 0) return false;

    enemy.stagger = Math.min(enemy.staggerMax, enemy.stagger + amount);
    if (enemy.stagger >= enemy.staggerMax) {
      this.triggerStagger(enemy, enemy.staggerDurationSec, config, events, simTick);
      return true;
    }
    return false;
  }

  /** Used for parry stagger (0.8s) or full gauge break */
  triggerStagger(
    enemy: Enemy,
    durationSec: number,
    config: BalanceConfig,
    events: EventBus,
    simTick: number,
    isParryStagger = false,
  ): void {
    if (!enemy.isAlive) return;
    enemy.state = 'Staggered';
    enemy.stateTimer = durationSec;
    enemy.currentAttackId = null;
    if (!isParryStagger) {
      enemy.stagger = 0;
      enemy.staggerImmunityTimer = durationSec + config.staggerImmunitySec;
    }
    events.emit({
      type: 'enemy_staggered',
      tick: simTick,
      enemyId: enemy.id,
      durationSec,
      position: { x: enemy.position.x, z: enemy.position.z },
    });
  }
}
