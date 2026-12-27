import type { BalanceConfig, UnitRole } from '../config/balance';

export interface AllyActionSession {
  active: boolean;
  unitId: string;
  role: UnitRole;
  /** Remaining finite uses of the role technique (prevents infinite power; Section 12) */
  remainingUses: number;
  maxUses: number;
  /** Striker combo index (0..2) */
  strikerStep: number;
  /** Whether Anchor has executed its heavy strike */
  completed: boolean;
  /** Total combat time spent in this session */
  elapsedCombatSec: number;
  /** Brief grace timer after final hit before returning to leader */
  finishDelaySec: number;
}

/**
 * Manages temporary direct control of one of the 8 non-leader allies (Section 12):
 * - Anchor: Directional heavy guard (70% mitigation) + 1 Heavy Strike (55 dmg)
 * - Striker: Short-range assault (up to 5m) + up to 3-hit slash combo (22/24/38 dmg)
 * - Shooter: Over-the-shoulder aim + up to 3 precision shots (25x3, 1.5x weak point)
 */
export class AllyActionController {
  session: AllyActionSession | null = null;

  reset(): void {
    this.session = null;
  }

  isActive(): boolean {
    return this.session !== null && this.session.active;
  }

  start(unitId: string, role: UnitRole, config: BalanceConfig): AllyActionSession {
    const maxUses =
      role === 'anchor' ? 1 : role === 'striker' ? 3 : config.allyShooterShotCount;
    this.session = {
      active: true,
      unitId,
      role,
      remainingUses: maxUses,
      maxUses,
      strikerStep: 0,
      completed: false,
      elapsedCombatSec: 0,
      finishDelaySec: 0,
    };
    return this.session;
  }

  consumeUse(): { stepIndex: number; isFinal: boolean } | null {
    if (!this.session || !this.session.active || this.session.remainingUses <= 0) {
      return null;
    }
    const stepIndex = this.session.maxUses - this.session.remainingUses;
    this.session.remainingUses--;
    if (this.session.role === 'striker') {
      this.session.strikerStep = stepIndex + 1;
    }
    const isFinal = this.session.remainingUses <= 0;
    if (isFinal) {
      this.session.completed = true;
      this.session.finishDelaySec = 0.35;
    }
    return { stepIndex, isFinal };
  }

  tick(dt: number): boolean {
    if (!this.session || !this.session.active) return false;
    this.session.elapsedCombatSec += dt;
    if (this.session.completed) {
      this.session.finishDelaySec -= dt;
      if (this.session.finishDelaySec <= 0) {
        this.end();
        return true; // Signals caller to return control to leader
      }
    }
    return false;
  }

  end(): void {
    if (this.session) {
      this.session.active = false;
    }
    this.session = null;
  }
}
