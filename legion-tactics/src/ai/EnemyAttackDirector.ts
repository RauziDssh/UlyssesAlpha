import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';

export interface ActiveTokenRecord {
  enemyId: string;
  attackId: number | null;
  acquiredTick: number;
}

export interface AttackDirectorDebugInfo {
  maxTokens: number;
  activeTokens: ActiveTokenRecord[];
  waitingEnemyIds: string[];
  cooldownSec: number;
  activeHeavyTelegraphs: number;
}

/**
 * v0.2 Enemy Attack Director:
 * - Limits simultaneous heavy/telegraphed attacks (medium heavy, large AoE/sweep/charge)
 *   via Attack Tokens (default 1 token, min 0.5s interval).
 * - Prevents starvation using wait-time priority.
 * - Guarantees zero token leaks by reconciling against living enemies & unresolved attacks every tick.
 * - Coordinates synchronized small-group rushes.
 */
export class EnemyAttackDirector {
  private activeTokens = new Map<string, ActiveTokenRecord>();
  private waitQueue = new Map<string, number>(); // enemyId -> first waiting tick
  private lastReleaseTick = -10000;
  private smallRushCooldown = 3.0;

  /**
   * Reconciles active tokens every tick so dead, staggered, or resolved-attack enemies
   * ALWAYS release their token with zero leaks.
   */
  update(
    tick: number,
    dt: number,
    enemies: readonly Enemy[],
    activeAttacks: readonly AttackInstance[],
    config: BalanceConfig,
  ): AttackDirectorDebugInfo {
    this.smallRushCooldown = Math.max(0, this.smallRushCooldown - dt);

    const enemyMap = new Map(enemies.map((e) => [e.id, e]));
    const unresolvedAttackIds = new Set(
      activeAttacks.filter((a) => !a.resolved && !a.parried).map((a) => a.id),
    );

    // Reconcile active tokens: release if enemy died, staggered, or its attack resolved
    for (const [enemyId, rec] of this.activeTokens.entries()) {
      const e = enemyMap.get(enemyId);
      const enemyInvalid = !e || !e.isAlive || e.state === 'stagger';
      const attackDone =
        rec.attackId !== null && !unresolvedAttackIds.has(rec.attackId);
      const staleUnbound = rec.attackId === null && tick - rec.acquiredTick > 2;

      if (enemyInvalid || attackDone || staleUnbound) {
        this.activeTokens.delete(enemyId);
        this.lastReleaseTick = tick;
      }
    }

    // Prune dead enemies from waitQueue
    for (const enemyId of this.waitQueue.keys()) {
      const e = enemyMap.get(enemyId);
      if (!e || !e.isAlive) {
        this.waitQueue.delete(enemyId);
      }
    }

    const activeHeavyTelegraphs = activeAttacks.filter(
      (a) => !a.resolved && !a.parried && a.sourceKind === 'enemy' && a.isHeavy,
    ).length;

    const minIntervalTicks = Math.round(config.attackDirector.minHeavyIntervalSec * config.tickRate);
    const ticksSinceRelease = tick - this.lastReleaseTick;
    const cooldownSec =
      this.activeTokens.size === 0 && ticksSinceRelease < minIntervalTicks
        ? (minIntervalTicks - ticksSinceRelease) / config.tickRate
        : 0;

    return {
      maxTokens: config.attackDirector.maxHeavyTokens,
      activeTokens: [...this.activeTokens.values()],
      waitingEnemyIds: [...this.waitQueue.keys()],
      cooldownSec,
      activeHeavyTelegraphs,
    };
  }

  /**
   * Attempts to acquire a heavy attack token for an enemy.
   * Uses wait-time priority so the longest-waiting eligible enemy gets the token first.
   */
  tryAcquireHeavyToken(
    tick: number,
    enemy: Enemy,
    config: BalanceConfig,
  ): boolean {
    if (this.activeTokens.has(enemy.id)) return true;

    // Register wait start tick for starvation prevention
    if (!this.waitQueue.has(enemy.id)) {
      this.waitQueue.set(enemy.id, tick);
    }

    // Enforce max simultaneous heavy tokens
    if (this.activeTokens.size >= config.attackDirector.maxHeavyTokens) {
      return false;
    }

    // Enforce minimum interval between heavy attacks
    const minIntervalTicks = Math.round(config.attackDirector.minHeavyIntervalSec * config.tickRate);
    if (tick - this.lastReleaseTick < minIntervalTicks) {
      return false;
    }

    // Check if another waiting enemy has waited strictly longer (starvation prevention)
    const myWaitStart = this.waitQueue.get(enemy.id) ?? tick;
    let earliestWait = myWaitStart;
    for (const waitStart of this.waitQueue.values()) {
      if (waitStart < earliestWait) earliestWait = waitStart;
    }
    // Allow large boss slight priority bonus of 30 ticks (0.5s), otherwise strict FIFO
    const priorityAdjustment = enemy.kind === 'large' ? 30 : 0;
    if (myWaitStart - priorityAdjustment > earliestWait) {
      return false;
    }

    this.waitQueue.delete(enemy.id);
    this.activeTokens.set(enemy.id, {
      enemyId: enemy.id,
      attackId: null,
      acquiredTick: tick,
    });
    return true;
  }

  /**
   * Binds an AttackInstance ID to an already-acquired token.
   */
  bindAttackToToken(enemyId: string, attackId: number): void {
    const rec = this.activeTokens.get(enemyId);
    if (rec) {
      rec.attackId = attackId;
    }
  }

  /**
   * Explicitly releases a token (e.g., on cancel/stagger/death).
   */
  releaseToken(tick: number, enemyId: string): void {
    if (this.activeTokens.delete(enemyId)) {
      this.lastReleaseTick = tick;
    }
  }

  /**
   * Checks if a synchronized small-group rush can be triggered this tick.
   */
  tryTriggerSmallGroupRush(config: BalanceConfig): boolean {
    if (this.smallRushCooldown > 0) return false;
    this.smallRushCooldown = config.attackDirector.smallRushIntervalSec;
    return true;
  }

  getActiveTokenCount(): number {
    return this.activeTokens.size;
  }

  getActiveTokenOwners(): string[] {
    return [...this.activeTokens.keys()];
  }
}
