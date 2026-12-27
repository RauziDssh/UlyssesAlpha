import { STATUS_DEFS, type StatusId } from '../config/skills';
import type { EventBus } from '../core/EventBus';

export interface StatusInstance {
  statusId: StatusId;
  sourceId: string;
  targetId: string;
  stacks: number;
  expiryTick: number;
}

/**
 * Shared Status Effect System (Section 12.3):
 * - Manages buff/debuff instances on all 9 allies and enemies keyed by targetId.
 * - Enforces stack limits, refresh-on-reapply policies, consumption, and combat-tick-based expiry
 *   (automatically frozen during CommandPause / SystemPause since simTick does not advance).
 */
export class StatusEffectSystem {
  private byTarget = new Map<string, Map<StatusId, StatusInstance>>();

  reset(): void {
    this.byTarget.clear();
  }

  getAllForTarget(targetId: string): StatusInstance[] {
    const m = this.byTarget.get(targetId);
    return m ? Array.from(m.values()) : [];
  }

  getStatus(targetId: string, statusId: StatusId): StatusInstance | undefined {
    return this.byTarget.get(targetId)?.get(statusId);
  }

  getStacks(targetId: string, statusId: StatusId): number {
    return this.getStatus(targetId, statusId)?.stacks ?? 0;
  }

  hasStatus(targetId: string, statusId: StatusId): boolean {
    return this.getStacks(targetId, statusId) > 0;
  }

  applyStatus(
    sourceId: string,
    targetId: string,
    statusId: StatusId,
    addStacks: number,
    currentTick: number,
    tickRate: number,
    events?: EventBus,
  ): StatusInstance {
    const def = STATUS_DEFS[statusId];
    const durationTicks = Math.max(1, Math.round(def.durationSec * tickRate));
    let targetMap = this.byTarget.get(targetId);
    if (!targetMap) {
      targetMap = new Map();
      this.byTarget.set(targetId, targetMap);
    }

    const existing = targetMap.get(statusId);
    let inst: StatusInstance;
    if (existing) {
      existing.stacks = Math.min(def.stackLimit, existing.stacks + Math.max(1, addStacks));
      existing.expiryTick = currentTick + durationTicks;
      existing.sourceId = sourceId;
      inst = existing;
    } else {
      inst = {
        statusId,
        sourceId,
        targetId,
        stacks: Math.min(def.stackLimit, Math.max(1, addStacks)),
        expiryTick: currentTick + durationTicks,
      };
      targetMap.set(statusId, inst);
    }

    events?.emit({
      type: 'status_applied',
      tick: currentTick,
      sourceId,
      targetId,
      statusId,
      stacks: inst.stacks,
      durationSec: def.durationSec,
    });

    return inst;
  }

  /** Consumes all stacks of a consumable status and returns the number of stacks consumed */
  consumeStatus(targetId: string, statusId: StatusId): number {
    const targetMap = this.byTarget.get(targetId);
    if (!targetMap) return 0;
    const inst = targetMap.get(statusId);
    if (!inst) return 0;
    const count = inst.stacks;
    targetMap.delete(statusId);
    return count;
  }

  clearTarget(targetId: string): void {
    this.byTarget.delete(targetId);
  }

  pruneExpired(currentTick: number): void {
    for (const [targetId, map] of this.byTarget.entries()) {
      for (const [statusId, inst] of map.entries()) {
        if (currentTick >= inst.expiryTick) {
          map.delete(statusId);
        }
      }
      if (map.size === 0) {
        this.byTarget.delete(targetId);
      }
    }
  }

  /** Total attack multiplier bonus from output_boost on an ally (e.g. 0, 0.15, 0.30) */
  getAllyAttackBonus(unitId: string): number {
    const stacks = this.getStacks(unitId, 'output_boost');
    return stacks * STATUS_DEFS.output_boost.magnitudePerStack;
  }

  /** Total damage mitigation from barrier on an ally (e.g. 0 or 0.20) */
  getAllyBarrierMitigation(unitId: string): number {
    const stacks = this.getStacks(unitId, 'barrier');
    return stacks > 0 ? STATUS_DEFS.barrier.magnitudePerStack : 0;
  }

  /** Total damage-taken bonus from vulnerable on an enemy (e.g. 0, 0.10, 0.20) */
  getEnemyVulnerableBonus(enemyId: string): number {
    const stacks = this.getStacks(enemyId, 'vulnerable');
    return stacks * STATUS_DEFS.vulnerable.magnitudePerStack;
  }
}
