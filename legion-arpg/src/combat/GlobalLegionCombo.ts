import type { BalanceConfig } from '../config/balance';
import { clamp, distVec2 } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { ActionReservationLedger } from './ActionReservation';

export interface GlobalComboState {
  active: boolean;
  parentEntryId: string | null;
  targetEnemyId: string | null;
  stepIndex: number; // 0 = Leader opening, 1..4 = Allies, 5 = Leader finish
  maxSteps: number;
  executedActorIds: string[];
  lastActorId: string | null;
  waitExpiryTick: number;
  spentCost: number;
}

/**
 * High-Power Global Legion Combo (Section 7.5 & T28/T29/T30):
 * - Triggered ONLY as a GlobalCombo queue entry (never by normal attack button).
 * - Structure: Leader Opening (30) -> up to 4 distinct Allies (A:38 / S:55 / R:42) -> Leader Finish (75, break x1.5, consumes vulnerable +15/stack).
 * - Cost 35 spent ONCE at launch, Cooldown 25s.
 * - Each E/Square press (or AutoDrain) executes 1 internal step; waits up to 3.0s combat time between inputs.
 */
export class GlobalLegionCombo {
  state: GlobalComboState = this.createEmpty();
  cooldownSec = 0;

  readonly waitTimeoutSec = 3.0;
  readonly cooldownDurationSec = 25.0;
  readonly minEligibleAlliesToStart = 2;

  readonly leaderOpeningDamage = 30;
  readonly finishBaseDamage = 75;
  readonly finishBreakMultiplier = 1.5;
  readonly finishBonusPerVulnerable = 15;

  reset(): void {
    this.state = this.createEmpty();
    this.cooldownSec = 0;
  }

  private createEmpty(): GlobalComboState {
    return {
      active: false,
      parentEntryId: null,
      targetEnemyId: null,
      stepIndex: 0,
      maxSteps: 6,
      executedActorIds: [],
      lastActorId: null,
      waitExpiryTick: 0,
      spentCost: 0,
    };
  }

  tick(dt: number, currentTick: number, enemies: readonly Enemy[]): { endedReason: string | null } {
    this.cooldownSec = Math.max(0, this.cooldownSec - dt);
    if (!this.state.active) return { endedReason: null };

    const enemy = enemies.find((e) => e.id === this.state.targetEnemyId && e.isAlive);
    if (!enemy) {
      this.end();
      return { endedReason: '対象撃破により全体コンボ終了' };
    }

    if (currentTick >= this.state.waitExpiryTick) {
      this.end();
      return { endedReason: '入力待機期限超過により全体コンボ終了' };
    }

    return { endedReason: null };
  }

  /** Evaluates eligible non-leader allies for GlobalCombo participation */
  evaluateAllyCandidates(
    units: readonly Unit[],
    enemy: Enemy,
    leaderId: string,
    reservations: ActionReservationLedger,
    config: BalanceConfig,
    combatTimeSec: number,
    excludeIds: readonly string[],
  ): Unit[] {
    const scored: Array<{ unit: Unit; score: number }> = [];

    for (const u of units) {
      if (u.id === leaderId) continue;
      if (excludeIds.includes(u.id)) continue;
      if (u.uninterruptible || u.state === 'Evade') continue;
      if (!reservations.canReserve(u.id, 95)) continue;

      const stats = config.roles[u.role];
      const dist = distVec2(u.position, enemy.position);
      const maxReach =
        u.role === 'shooter'
          ? stats.attackRange + enemy.radius + 2.0
          : stats.attackRange + enemy.radius + config.relayAssaultMaxDist;
      if (dist > maxReach) continue;

      const reach = clamp(1 - dist / Math.max(1, maxReach), 0, 1);
      const freshness = clamp((combatTimeSec - u.lastLinkTimeSec) / 5.0, 0, 1);
      const roleVal = u.role === 'striker' ? 1.0 : u.role === 'shooter' ? 0.85 : 0.75;
      const score = reach * 2 + freshness + roleVal;
      scored.push({ unit: u, score });
    }

    scored.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
      return a.unit.id.localeCompare(b.unit.id);
    });
    return scored.map((s) => s.unit);
  }

  canStart(
    units: readonly Unit[],
    enemy: Enemy | null,
    leaderId: string,
    reservations: ActionReservationLedger,
    config: BalanceConfig,
    combatTimeSec: number,
  ): { ok: boolean; reason: string } {
    if (this.state.active) return { ok: false, reason: '全体コンボ実行中' };
    if (this.cooldownSec > 0) return { ok: false, reason: `CD中 (${this.cooldownSec.toFixed(1)}s)` };
    if (!enemy || !enemy.isAlive) return { ok: false, reason: '有効な敵対象なし' };

    const eligible = this.evaluateAllyCandidates(
      units,
      enemy,
      leaderId,
      reservations,
      config,
      combatTimeSec,
      [],
    );
    if (eligible.length < this.minEligibleAlliesToStart) {
      return {
        ok: false,
        reason: `参加可能な仲間が不足 (${eligible.length}/${this.minEligibleAlliesToStart})`,
      };
    }
    return { ok: true, reason: '' };
  }

  start(
    parentEntryId: string,
    targetEnemyId: string,
    spentCost: number,
    currentTick: number,
    tickRate: number,
  ): void {
    this.state = {
      active: true,
      parentEntryId,
      targetEnemyId,
      stepIndex: 0,
      maxSteps: 6,
      executedActorIds: [],
      lastActorId: null,
      waitExpiryTick: currentTick + Math.round(this.waitTimeoutSec * tickRate),
      spentCost,
    };
    this.cooldownSec = this.cooldownDurationSec;
  }

  refreshWaitExpiry(currentTick: number, tickRate: number): void {
    this.state.waitExpiryTick = currentTick + Math.round(this.waitTimeoutSec * tickRate);
  }

  getAllyStepDamage(role: 'anchor' | 'striker' | 'shooter'): number {
    return role === 'anchor' ? 38 : role === 'striker' ? 55 : 42;
  }

  advanceStep(actorId: string, currentTick: number, tickRate: number): boolean {
    this.state.executedActorIds.push(actorId);
    this.state.lastActorId = actorId;
    this.state.stepIndex++;
    this.refreshWaitExpiry(currentTick, tickRate);
    if (this.state.stepIndex >= this.state.maxSteps) {
      this.end();
      return true; // Completed final step
    }
    return false;
  }

  end(): void {
    this.state = this.createEmpty();
  }
}
