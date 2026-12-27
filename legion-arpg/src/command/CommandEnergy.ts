import type { BalanceConfig } from '../config/balance';
import { clamp } from '../core/Math2D';

/**
 * Shared CommandEnergy gauge (0..100, start 50, +2/s combat time, +2 normal hit, +5 parry; Section 11.2).
 * Never regenerates during CommandPause or SystemPause; never goes negative.
 */
export class CommandEnergy {
  value: number;
  readonly max: number;
  totalSpent = 0;

  constructor(config: BalanceConfig) {
    this.max = config.commandEnergyMax;
    this.value = config.commandEnergyStart;
  }

  reset(config: BalanceConfig): void {
    this.value = config.commandEnergyStart;
    this.totalSpent = 0;
  }

  tick(dt: number, config: BalanceConfig, recoveryMultiplier = 1.0): void {
    this.value = clamp(
      this.value + config.commandEnergyRegenPerSec * recoveryMultiplier * dt,
      0,
      this.max,
    );
  }

  gain(amount: number): void {
    if (amount <= 0) return;
    this.value = clamp(this.value + amount, 0, this.max);
  }

  canAfford(cost: number): boolean {
    return this.value >= cost;
  }

  spend(cost: number): boolean {
    if (cost < 0 || this.value < cost) return false;
    this.value = clamp(this.value - cost, 0, this.max);
    this.totalSpent += cost;
    return true;
  }
}
