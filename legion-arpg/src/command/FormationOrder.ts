import type { Enemy } from '../entities/Enemy';

export type FormationKind = 'neutral' | 'offensive' | 'defensive' | 'spread';

export interface FormationPolicy {
  kind: FormationKind;
  targetEnemyId: string | null;
  spacingScale: number;
  forwardBias: number;
  anchorCoverPriority: boolean;
  effectiveTick: number;
  regroupingTimerSec: number;
}

/**
 * Persistent Party Formation Policy (Section 11.4 & T31):
 * - Modifies AI positioning weights, spacing scale, and target priority without restoring fixed 3x3 locks.
 * - Offensive resets to neutral if its target enemy dies; all policies reset to neutral on encounter end.
 */
export class FormationOrderController {
  policy: FormationPolicy = this.createNeutral(0);

  reset(): void {
    this.policy = this.createNeutral(0);
  }

  private createNeutral(tick: number): FormationPolicy {
    return {
      kind: 'neutral',
      targetEnemyId: null,
      spacingScale: 1.0,
      forwardBias: 0.0,
      anchorCoverPriority: false,
      effectiveTick: tick,
      regroupingTimerSec: 0,
    };
  }

  applyOrder(
    kind: FormationKind,
    targetEnemyId: string | null,
    currentTick: number,
  ): FormationPolicy {
    if (kind === 'offensive') {
      this.policy = {
        kind: 'offensive',
        targetEnemyId,
        spacingScale: 1.0,
        forwardBias: 1.1,
        anchorCoverPriority: false,
        effectiveTick: currentTick,
        regroupingTimerSec: 1.5,
      };
    } else if (kind === 'defensive') {
      this.policy = {
        kind: 'defensive',
        targetEnemyId: null,
        spacingScale: 0.85,
        forwardBias: -0.6,
        anchorCoverPriority: true,
        effectiveTick: currentTick,
        regroupingTimerSec: 2.0,
      };
    } else if (kind === 'spread') {
      this.policy = {
        kind: 'spread',
        targetEnemyId: null,
        spacingScale: 1.3,
        forwardBias: 0.0,
        anchorCoverPriority: false,
        effectiveTick: currentTick,
        regroupingTimerSec: 1.5,
      };
    } else {
      this.policy = this.createNeutral(currentTick);
    }
    return this.policy;
  }

  tick(dt: number, enemies: readonly Enemy[], currentTick: number): void {
    this.policy.regroupingTimerSec = Math.max(0, this.policy.regroupingTimerSec - dt);
    if (this.policy.kind === 'offensive' && this.policy.targetEnemyId) {
      const alive = enemies.some((e) => e.id === this.policy.targetEnemyId && e.isAlive);
      if (!alive) {
        this.policy = this.createNeutral(currentTick);
      }
    }
  }

  get label(): string {
    const suffix = this.policy.regroupingTimerSec > 0 ? ' (再編中)' : ' (適用済)';
    switch (this.policy.kind) {
      case 'offensive':
        return `攻勢陣形${suffix}`;
      case 'defensive':
        return `防御・再編陣形${suffix}`;
      case 'spread':
        return `分散陣形${suffix}`;
      default:
        return '中立';
    }
  }
}
