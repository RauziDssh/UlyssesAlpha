import type { MagiFieldSample } from './MagiField';

export interface EconomyQuote {
  baseCost: number;
  costMultiplier: number;
  quotedCost: number;
  sampleTick: number;
}

/**
 * Shared Magi Economy calculator (Section 11.3 & 22.3):
 * - Computes effective action cost = ceil(baseCost * costMultiplier).
 * - Computes effective natural/hit/parry recovery scaled by recoveryMultiplier.
 */
export function computeEffectiveActionCost(baseCost: number, sample: MagiFieldSample | null): number {
  if (baseCost <= 0) return 0;
  const mult = sample ? sample.costMultiplier : 1.0;
  return Math.ceil(baseCost * mult);
}

export function quoteActionCost(baseCost: number, sample: MagiFieldSample): EconomyQuote {
  return {
    baseCost,
    costMultiplier: sample.costMultiplier,
    quotedCost: computeEffectiveActionCost(baseCost, sample),
    sampleTick: sample.tick,
  };
}

export function computeEffectiveRecovery(baseGain: number, sample: MagiFieldSample | null): number {
  const mult = sample ? sample.recoveryMultiplier : 1.0;
  return baseGain * mult;
}
