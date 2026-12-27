import type { OperationConfig } from '../config/operation';
import type { Vec2 } from '../core/Math2D';
import type { MagiFieldSample, ReversalFieldParams } from './MagiField';

export interface ReversalState {
  active: boolean;
  center: Vec2;
  radius: number;
  startTick: number;
  expiryTick: number;
  cooldownUntilTick: number;
  spentCost: number;
  conversionFraction: number;
}

export interface ReversalValidation {
  ok: boolean;
  reason: string;
}

/**
 * Local Temporary Magi Reversal Controller (Section 22.5 & T39/T40):
 * - Reserved during CommandPause Strategy Map at current leader position (must be explicitly confirmed).
 * - Re-validated on first combat tick after resume; spends fixed 15 energy once (never discounted).
 * - Fixed center (does not follow leader), radius 18m, duration 10s, CD 35s, conversion 0.8.
 */
export class ReversalController {
  state: ReversalState = {
    active: false,
    center: { x: 0, z: 0 },
    radius: 18,
    startTick: 0,
    expiryTick: 0,
    cooldownUntilTick: 0,
    spentCost: 0,
    conversionFraction: 0.8,
  };

  /** Confirmed pending reversal reservation waiting for first combat tick after CommandPause */
  pendingConfirmed = false;

  reset(): void {
    this.state = {
      active: false,
      center: { x: 0, z: 0 },
      radius: 18,
      startTick: 0,
      expiryTick: 0,
      cooldownUntilTick: 0,
      spentCost: 0,
      conversionFraction: 0.8,
    };
    this.pendingConfirmed = false;
  }

  getCooldownRemainingSec(currentTick: number, tickRate: number): number {
    return Math.max(0, (this.state.cooldownUntilTick - currentTick) / tickRate);
  }

  getDurationRemainingSec(currentTick: number, tickRate: number): number {
    if (!this.state.active) return 0;
    return Math.max(0, (this.state.expiryTick - currentTick) / tickRate);
  }

  getFieldParams(): ReversalFieldParams | null {
    if (!this.state.active) return null;
    return {
      active: true,
      center: this.state.center,
      radius: this.state.radius,
      conversionFraction: this.state.conversionFraction,
    };
  }

  validate(
    sample: MagiFieldSample,
    currentEnergy: number,
    unlimitedEnergy: boolean,
    strategyEnvironmentEnabled: boolean,
    currentTick: number,
    tickRate: number,
    opConfig: OperationConfig,
  ): ReversalValidation {
    if (!strategyEnvironmentEnabled) {
      return { ok: false, reason: '環境補正OFFのため反転は無効' };
    }
    if (this.state.active) {
      return { ok: false, reason: '既に反転が展開中' };
    }
    const cd = this.getCooldownRemainingSec(currentTick, tickRate);
    if (cd > 0.05) {
      return { ok: false, reason: `反転CD中 (残り ${cd.toFixed(1)}s)` };
    }
    if (sample.rawN < opConfig.reversalMinRawN) {
      return { ok: false, reason: `負マギ不足 (N=${sample.rawN.toFixed(2)} < ${opConfig.reversalMinRawN})` };
    }
    if (!unlimitedEnergy && currentEnergy < opConfig.reversalCost) {
      return { ok: false, reason: `マギ不足 (固定費 ${opConfig.reversalCost})` };
    }
    return { ok: true, reason: '' };
  }

  activate(center: Vec2, currentTick: number, tickRate: number, opConfig: OperationConfig, paidCost: number): void {
    this.state = {
      active: true,
      center: { x: center.x, z: center.z },
      radius: opConfig.reversalRadius,
      startTick: currentTick,
      expiryTick: currentTick + Math.round(opConfig.reversalDurationSec * tickRate),
      cooldownUntilTick: currentTick + Math.round(opConfig.reversalCooldownSec * tickRate),
      spentCost: paidCost,
      conversionFraction: opConfig.reversalConversionFraction,
    };
    this.pendingConfirmed = false;
  }

  tick(currentTick: number): boolean {
    if (this.state.active && currentTick >= this.state.expiryTick) {
      this.state.active = false;
      return true; // Expired this tick
    }
    return false;
  }
}
