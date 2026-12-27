import type { BalanceConfig, EvaluationMode, UnitRole } from '../config/balance';
import type { EventBus, SimEvent } from '../core/EventBus';

export interface TelemetrySummary {
  seed: number;
  evalMode: EvaluationMode;
  result: string;
  combatTimeSec: number;
  realTimeSec: number;
  commandPauseTimeSec: number;
  totalDamageDealt: number;
  totalDamageTaken: number;
  dpsByRole: Record<UnitRole, number>;
  controlledUnitDamage: number;
  autoLinkCount: number;
  aiOriginatedAutoLinkCount: number;
  playerOriginatedAutoLinkCount: number;
  queueStartedManual: number;
  queueStartedHold: number;
  queueFailedCount: number;
  globalComboSteps: number;
  globalComboFinishes: number;
  formationChanges: number;
  statusAppliedCount: number;
  commandEnergySpent: number;
  parrySuccessCount: number;
  evadeCount: number;
  magiIntrusionCount: number;
  reservationConflicts: number;
  frameTimeP50Ms: number;
  frameTimeP95Ms: number;
}

/**
 * Collects v1.1 combat telemetry & exports JSON / CSV logs (Section 17).
 */
export class TelemetryCollector {
  private damageDealt = 0;
  private damageTaken = 0;
  private damageByRole: Record<UnitRole, number> = { anchor: 0, striker: 0, shooter: 0 };
  private controlledDamage = 0;

  autoLinkCount = 0;
  aiOriginatedAutoLinkCount = 0;
  playerOriginatedAutoLinkCount = 0;
  queueStartedManual = 0;
  queueStartedHold = 0;
  queueFailedCount = 0;
  globalComboSteps = 0;
  globalComboFinishes = 0;
  formationChanges = 0;
  statusAppliedCount = 0;
  parrySuccessCount = 0;
  evadeCount = 0;

  private frameTimesMs: number[] = [];
  private unitRoleMap = new Map<string, UnitRole>();

  reset(unitRoles: Array<{ id: string; role: UnitRole }>): void {
    this.damageDealt = 0;
    this.damageTaken = 0;
    this.damageByRole = { anchor: 0, striker: 0, shooter: 0 };
    this.controlledDamage = 0;
    this.autoLinkCount = 0;
    this.aiOriginatedAutoLinkCount = 0;
    this.playerOriginatedAutoLinkCount = 0;
    this.queueStartedManual = 0;
    this.queueStartedHold = 0;
    this.queueFailedCount = 0;
    this.globalComboSteps = 0;
    this.globalComboFinishes = 0;
    this.formationChanges = 0;
    this.statusAppliedCount = 0;
    this.parrySuccessCount = 0;
    this.evadeCount = 0;
    this.frameTimesMs = [];
    this.unitRoleMap.clear();
    for (const u of unitRoles) {
      this.unitRoleMap.set(u.id, u.role);
    }
  }

  recordFrameTime(ms: number): void {
    if (this.frameTimesMs.length >= 6000) this.frameTimesMs.shift();
    this.frameTimesMs.push(ms);
  }

  onEvent(event: SimEvent, controlledUnitId: string): void {
    switch (event.type) {
      case 'damage_dealt':
        if (event.targetIsEnemy) {
          this.damageDealt += event.damage;
          const role = this.unitRoleMap.get(event.sourceId);
          if (role) this.damageByRole[role] += event.damage;
          if (event.sourceId === controlledUnitId) {
            this.controlledDamage += event.damage;
          }
        } else {
          this.damageTaken += event.damage;
        }
        break;
      case 'auto_link_triggered':
        this.autoLinkCount++;
        if (event.sourceId === controlledUnitId) this.playerOriginatedAutoLinkCount++;
        else this.aiOriginatedAutoLinkCount++;
        break;
      case 'queue_entry_started':
        if (event.source === 'hold') this.queueStartedHold++;
        else this.queueStartedManual++;
        break;
      case 'queue_entry_failed':
        this.queueFailedCount++;
        break;
      case 'global_combo_step':
        this.globalComboSteps++;
        if (event.isFinish) this.globalComboFinishes++;
        break;
      case 'formation_changed':
        this.formationChanges++;
        break;
      case 'status_applied':
        this.statusAppliedCount++;
        break;
      case 'parry_success':
        this.parrySuccessCount++;
        break;
      case 'evade_performed':
        this.evadeCount++;
        break;
    }
  }

  buildSummary(
    seed: number,
    evalMode: EvaluationMode,
    result: string,
    combatTimeSec: number,
    realTimeSec: number,
    commandPauseTimeSec: number,
    commandEnergySpent: number,
    magiIntrusionCount: number,
    reservationConflicts: number,
  ): TelemetrySummary {
    const safeCombat = Math.max(0.01, combatTimeSec);
    const sortedFrames = [...this.frameTimesMs].sort((a, b) => a - b);
    const p50 = sortedFrames.length > 0 ? sortedFrames[Math.floor(sortedFrames.length * 0.5)] : 0;
    const p95 = sortedFrames.length > 0 ? sortedFrames[Math.floor(sortedFrames.length * 0.95)] : 0;

    return {
      seed,
      evalMode,
      result,
      combatTimeSec: Number(combatTimeSec.toFixed(2)),
      realTimeSec: Number(realTimeSec.toFixed(2)),
      commandPauseTimeSec: Number(commandPauseTimeSec.toFixed(2)),
      totalDamageDealt: this.damageDealt,
      totalDamageTaken: this.damageTaken,
      dpsByRole: {
        anchor: Number((this.damageByRole.anchor / safeCombat).toFixed(1)),
        striker: Number((this.damageByRole.striker / safeCombat).toFixed(1)),
        shooter: Number((this.damageByRole.shooter / safeCombat).toFixed(1)),
      },
      controlledUnitDamage: this.controlledDamage,
      autoLinkCount: this.autoLinkCount,
      aiOriginatedAutoLinkCount: this.aiOriginatedAutoLinkCount,
      playerOriginatedAutoLinkCount: this.playerOriginatedAutoLinkCount,
      queueStartedManual: this.queueStartedManual,
      queueStartedHold: this.queueStartedHold,
      queueFailedCount: this.queueFailedCount,
      globalComboSteps: this.globalComboSteps,
      globalComboFinishes: this.globalComboFinishes,
      formationChanges: this.formationChanges,
      statusAppliedCount: this.statusAppliedCount,
      commandEnergySpent: Number(commandEnergySpent.toFixed(1)),
      parrySuccessCount: this.parrySuccessCount,
      evadeCount: this.evadeCount,
      magiIntrusionCount,
      reservationConflicts,
      frameTimeP50Ms: Number(p50.toFixed(2)),
      frameTimeP95Ms: Number(p95.toFixed(2)),
    };
  }

  exportJSON(summary: TelemetrySummary, config: BalanceConfig, events: EventBus): string {
    return JSON.stringify(
      {
        summary,
        configFlags: config.flags,
        eventCount: events.history.length,
        events: events.history,
      },
      null,
      2,
    );
  }

  exportCSV(events: EventBus): string {
    const header = 'tick,type,sourceId,targetId,damage,label';
    const rows = events.history.map((e) => {
      const src =
        'sourceId' in e
          ? e.sourceId
          : 'actorId' in e
            ? (e.actorId ?? '')
            : 'unitId' in e
              ? e.unitId
              : '';
      const tgt = 'targetId' in e ? (e.targetId ?? '') : 'enemyId' in e ? e.enemyId : '';
      const dmg = 'damage' in e ? String(e.damage) : '';
      const lbl =
        'label' in e
          ? e.label
          : 'actionDefId' in e
            ? e.actionDefId
            : 'statusId' in e
              ? e.statusId
              : '';
      return `${e.tick},${e.type},${src},${tgt},${dmg},"${String(lbl).replace(/"/g, '""')}"`;
    });
    return [header, ...rows].join('\n');
  }
}
