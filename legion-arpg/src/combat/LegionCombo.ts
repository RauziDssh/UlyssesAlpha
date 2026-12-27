import type { BalanceConfig } from '../config/balance';
import { clamp, distVec2 } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { ActionReservationLedger } from './ActionReservation';

export interface RelayCandidateScore {
  unit: Unit;
  score: number;
  reachable: boolean;
  needsAssault: boolean;
}

/**
 * Manual Legion Combo / Attack Relay (Section 7):
 * - Hit 1 is always the Leader's personal attack.
 * - After Leader hit, within [0.15s, 1.5s] window, subsequent attack presses relay to eligible allies.
 * - Up to 4 allies participate, then next eligible press performs Leader Finish.
 * - Candidate scoring uses weights [2, 2, 1, 1, 1, -2], excludes previous participant, stable ID tiebreak.
 * - Both UI preview and actual selection call selectBestCandidate() (same function).
 */
export class LegionComboSystem {
  active = false;
  targetEnemyId: string | null = null;
  lastParticipantId: string | null = null;
  allyRelayCount = 0;
  totalChainCount = 0;
  windowRemainingSec = 0;
  minDelayRemainingSec = 0;
  minIntervalRemainingSec = 0;
  readyForFinish = false;

  reset(): void {
    this.active = false;
    this.targetEnemyId = null;
    this.lastParticipantId = null;
    this.allyRelayCount = 0;
    this.totalChainCount = 0;
    this.windowRemainingSec = 0;
    this.minDelayRemainingSec = 0;
    this.minIntervalRemainingSec = 0;
    this.readyForFinish = false;
  }

  tick(dt: number): void {
    this.minDelayRemainingSec = Math.max(0, this.minDelayRemainingSec - dt);
    this.minIntervalRemainingSec = Math.max(0, this.minIntervalRemainingSec - dt);

    if (this.active) {
      this.windowRemainingSec = Math.max(0, this.windowRemainingSec - dt);
      if (this.windowRemainingSec <= 0) {
        this.endRelay();
      }
    }
  }

  /** Called when Leader's opening hit lands on an enemy */
  onLeaderOpeningHit(enemyId: string, leaderId: string, config: BalanceConfig): void {
    this.active = true;
    this.targetEnemyId = enemyId;
    this.lastParticipantId = leaderId;
    this.allyRelayCount = 0;
    this.totalChainCount = 1;
    this.windowRemainingSec = config.relayWindowSec;
    this.minDelayRemainingSec = config.relayMinDelaySec;
    this.minIntervalRemainingSec = 0;
    this.readyForFinish = false;
  }

  onEnemyDefeated(enemyId: string): void {
    if (this.targetEnemyId === enemyId) {
      this.endRelay();
    }
  }

  endRelay(): void {
    this.active = false;
    this.targetEnemyId = null;
    this.lastParticipantId = null;
    this.allyRelayCount = 0;
    this.totalChainCount = 0;
    this.windowRemainingSec = 0;
    this.minDelayRemainingSec = 0;
    this.readyForFinish = false;
  }

  canAcceptRelayPress(): boolean {
    if (!this.active || !this.targetEnemyId) return false;
    if (this.windowRemainingSec <= 0) return false;
    if (this.minDelayRemainingSec > 0) return false;
    if (this.minIntervalRemainingSec > 0) return false;
    return true;
  }

  /**
   * Evaluates and ranks all eligible ally candidates for manual relay (Section 7.2).
   * Used both for HUD preview and actual relay execution.
   */
  evaluateCandidates(
    units: readonly Unit[],
    enemy: Enemy | null,
    controlledUnitId: string,
    reservations: ActionReservationLedger,
    config: BalanceConfig,
    combatTimeSec: number,
  ): RelayCandidateScore[] {
    if (!enemy || !enemy.isAlive) return [];

    const results: RelayCandidateScore[] = [];

    for (const u of units) {
      if (u.id === controlledUnitId) continue;
      if (u.id === this.lastParticipantId) continue;
      if (u.cooldowns.linkRecovery > 0) continue;
      if (u.uninterruptible) continue;
      if (u.state === 'Evade') continue;
      if (!reservations.canReserve(u.id, 80)) continue;

      const stats = config.roles[u.role];
      const dist = distVec2(u.position, enemy.position);
      const effectiveRange = stats.attackRange + enemy.radius;
      const maxReach =
        u.role === 'shooter'
          ? effectiveRange
          : effectiveRange + config.relayAssaultMaxDist;

      if (dist > maxReach) continue;

      const needsAssault = u.role !== 'shooter' && dist > effectiveRange;

      // 6 scoring factors in [0, 1] with weights [2, 2, 1, 1, 1, -2]
      const reachability = clamp(1 - dist / Math.max(1, maxReach), 0, 1);
      const effectiveness =
        u.role === 'striker'
          ? enemy.boundTimer > 0 || enemy.state === 'Staggered'
            ? 1.0
            : 0.85
          : u.role === 'shooter'
            ? enemy.launchTimer > 0 || enemy.weakPoint.active
              ? 1.0
              : 0.75
            : enemy.kind !== 'small'
              ? 0.9
              : 0.7;
      const diffFromPrev = u.id !== this.lastParticipantId ? 1.0 : 0.0;
      const timeSinceLast = clamp((combatTimeSec - u.lastLinkTimeSec) / 6.0, 0, 1);
      const synergy =
        (u.role === 'striker' && enemy.boundTimer > 0) ||
        (u.role === 'shooter' && (enemy.launchTimer > 0 || enemy.weakPoint.active)) ||
        (u.role === 'anchor' && enemy.armorBrokenTimer > 0)
          ? 1.0
          : 0.4;
      const defensePenalty = u.coveringUnitId !== null || (u.role === 'anchor' && u.state === 'Defend') ? 1.0 : 0.0;

      const score =
        2 * reachability +
        2 * effectiveness +
        1 * diffFromPrev +
        1 * timeSinceLast +
        1 * synergy -
        2 * defensePenalty;

      results.push({
        unit: u,
        score,
        reachable: true,
        needsAssault,
      });
    }

    // Sort descending by score; deterministic tiebreak by stable unit ID
    results.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
      return a.unit.id.localeCompare(b.unit.id);
    });

    return results;
  }

  selectBestCandidate(
    units: readonly Unit[],
    enemy: Enemy | null,
    controlledUnitId: string,
    reservations: ActionReservationLedger,
    config: BalanceConfig,
    combatTimeSec: number,
  ): RelayCandidateScore | null {
    const candidates = this.evaluateCandidates(
      units,
      enemy,
      controlledUnitId,
      reservations,
      config,
      combatTimeSec,
    );
    return candidates.length > 0 ? candidates[0] : null;
  }

  recordAllyRelay(unitId: string, config: BalanceConfig): void {
    this.lastParticipantId = unitId;
    this.allyRelayCount++;
    this.totalChainCount++;
    this.windowRemainingSec = config.relayWindowSec;
    this.minIntervalRemainingSec = config.relayMinIntervalSec;
    if (this.allyRelayCount >= config.relayMaxAllies) {
      this.readyForFinish = true;
    }
  }
}
