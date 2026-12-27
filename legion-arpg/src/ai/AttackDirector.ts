import type { BalanceConfig } from '../config/balance';

/**
 * Attack Director for Heavy Enemy Attacks (Section 13.3):
 * - Enforces heavyAttackTokenMax = 1 simultaneous heavy attack telegraph/execution.
 * - Enforces heavyAttackMinGapSec = 0.5s after token release before next heavy attack.
 * - Always releases token on attack completion, interruption (stagger), or enemy death.
 */
export class AttackDirector {
  private activeTokenOwners = new Set<string>();
  private gapCooldownSec = 0;

  reset(): void {
    this.activeTokenOwners.clear();
    this.gapCooldownSec = 0;
  }

  tick(dt: number): void {
    if (this.activeTokenOwners.size === 0 && this.gapCooldownSec > 0) {
      this.gapCooldownSec = Math.max(0, this.gapCooldownSec - dt);
    }
  }

  activeCount(): number {
    return this.activeTokenOwners.size;
  }

  hasToken(enemyId: string): boolean {
    return this.activeTokenOwners.has(enemyId);
  }

  tryAcquire(enemyId: string, config: BalanceConfig): boolean {
    if (this.activeTokenOwners.has(enemyId)) return true;
    if (this.activeTokenOwners.size >= config.heavyAttackTokenMax) return false;
    if (this.gapCooldownSec > 0) return false;
    this.activeTokenOwners.add(enemyId);
    return true;
  }

  release(enemyId: string, config: BalanceConfig): void {
    if (this.activeTokenOwners.delete(enemyId)) {
      this.gapCooldownSec = Math.max(this.gapCooldownSec, config.heavyAttackMinGapSec);
    }
  }
}
