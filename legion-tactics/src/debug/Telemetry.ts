import { dotVec2, forwardFromHeading, lenVec2, distVec2, type Vec2 } from '../core/Math2D';
import type { BalanceConfig, EvaluationMode, UnitRole } from '../config/balance';
import type { UnitId } from '../config/formations';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { LegionController } from '../legion/LegionController';
import type { SimEvent } from '../core/EventBus';

export interface TelemetryReport {
  seed: number;
  mode: EvaluationMode;
  zocEnabled: boolean;
  hpPenaltyEnabled: boolean;
  cleared: boolean;
  victory: boolean;
  reason: string;
  elapsedSec: number;
  wavesCleared: number;
  totalDamageTaken: number;
  backlineDamageTaken: number;
  frontlineBreaches: number;
  totalBindTimeSec: number;
  autoDamageByUnit: Record<string, number>;
  comboDamageByUnit: Record<string, number>;
  comboParticipants: string[];
  comboParticipantCount: number;
  maxComboChain: number;
  comboInputs: number;
  comboMisfires: number;
  parrySuccesses: number;
  parryWindowsOpened: number;
  parryCandidateFallbacks: number;
  parrySuccessRate: number;
  parryFallbackRate: number;
  evadeSuccesses: number;
  squadEvadeCount: number;
  distanceByRole: Record<UnitRole, number>;
  directionReversalsByRole: Record<UnitRole, number>;
  anchorDeviationTimeSec: number;
  avgFormationSlotError: number;
  shooterOutsideProtectedSec: number;
  encirclementTransitions: number;
  ringDefenseTimeSec: number;
  maxSimultaneousHeavyTelegraphs: number;
  unauthorizedCrossings: number;
  flankBypasses: number;
  enemyDistanceMoved: number;
  enemyDirectionReversals: number;
  modeSwitchCount: number;
  leaderCombatTimeSec: number;
  legionTacticalTimeSec: number;
  tacticalCommandCount: number;
  unitsRemaining: number;
}

export class Telemetry {
  private seed: number;
  private mode: EvaluationMode;
  private config: BalanceConfig;

  cleared = false;
  victory = false;
  reason = 'in_progress';
  elapsedSec = 0;
  wavesCleared = 0;

  totalDamageTaken = 0;
  backlineDamageTaken = 0;
  frontlineBreaches = 0;
  totalBindTimeSec = 0;

  autoDamageByUnit: Record<string, number> = {};
  comboDamageByUnit: Record<string, number> = {};
  comboParticipants = new Set<string>();
  maxComboChain = 0;
  comboInputs = 0;
  comboMisfires = 0;
  parrySuccesses = 0;
  parryWindowsOpened = 0;
  parryCandidateFallbacks = 0;
  evadeSuccesses = 0;
  squadEvadeCount = 0;

  distanceByRole: Record<UnitRole, number> = { anchor: 0, striker: 0, shooter: 0 };
  directionReversalsByRole: Record<UnitRole, number> = { anchor: 0, striker: 0, shooter: 0 };
  anchorDeviationTimeSec = 0;
  formationErrorSum = 0;
  formationErrorSamples = 0;
  shooterOutsideProtectedSec = 0;
  encirclementTransitions = 0;
  ringDefenseTimeSec = 0;
  maxSimultaneousHeavyTelegraphs = 0;
  unauthorizedCrossings = 0;
  flankBypasses = 0;
  enemyDistanceMoved = 0;
  enemyDirectionReversals = 0;
  modeSwitchCount = 0;
  leaderCombatTimeSec = 0;
  legionTacticalTimeSec = 0;
  tacticalCommandCount = 0;

  /** Tracks movement trails for debug visualization (last 120 positions per unit) */
  trails = new Map<UnitId, Vec2[]>();
  /** Tracks previous significant velocity for direction reversal detection */
  private prevSampleVel = new Map<UnitId, Vec2>();
  private prevEnemyVel = new Map<string, Vec2>();
  private readonly reversalSpeedThreshold = 0.85;

  /** Recent combat event log strings */
  combatLog: string[] = [];
  private readonly maxLogEntries = 200;

  constructor(seed: number, mode: EvaluationMode, config: BalanceConfig) {
    this.seed = seed;
    this.mode = mode;
    this.config = config;
  }

  recordComboInput(): void {
    this.comboInputs += 1;
  }

  onEvent(event: SimEvent, units: readonly Unit[]): void {
    const unitMap = new Map(units.map((u) => [u.id as string, u]));

    switch (event.type) {
      case 'attack_hit': {
        const targetUnit = unitMap.get(event.targetId);
        if (targetUnit) {
          this.totalDamageTaken += event.damage;
          if (targetUnit.role === 'shooter') {
            this.backlineDamageTaken += event.damage;
          }
          if (event.evaded) {
            this.evadeSuccesses += 1;
          }
        } else {
          // Unit hit an enemy
          if (event.isCombo) {
            this.comboDamageByUnit[event.sourceId] =
              (this.comboDamageByUnit[event.sourceId] ?? 0) + event.damage;
          } else {
            this.autoDamageByUnit[event.sourceId] =
              (this.autoDamageByUnit[event.sourceId] ?? 0) + event.damage;
          }
        }
        break;
      }
      case 'combo_started': {
        this.comboParticipants.add(event.unitId);
        if (event.chainCount > this.maxComboChain) {
          this.maxComboChain = event.chainCount;
        }
        this.pushLog(`[T${event.tick}] COMBO #${event.chainCount}: ${event.unitId} -> ${event.targetId}`);
        break;
      }
      case 'combo_misfire': {
        this.comboMisfires += 1;
        this.pushLog(`[T${event.tick}] COMBO MISFIRE (${event.reason})`);
        break;
      }
      case 'parry_success': {
        this.parrySuccesses += 1;
        this.pushLog(`[T${event.tick}] PARRY! ${event.unitId} staggered ${event.enemyId}`);
        break;
      }
      case 'legion_parry_window': {
        this.parryWindowsOpened += 1;
        break;
      }
      case 'legion_parry_fallback': {
        this.parryCandidateFallbacks += 1;
        this.pushLog(`[T${event.tick}] PARRY FALLBACK (${event.reason})`);
        break;
      }
      case 'squad_evade_started': {
        this.squadEvadeCount += 1;
        this.pushLog(`[T${event.tick}] SQUAD EVADE`);
        break;
      }
      case 'combat_mode_changed': {
        this.modeSwitchCount += 1;
        this.pushLog(`[T${event.tick}] MODE -> ${event.mode}`);
        break;
      }
      case 'formation_mode_changed': {
        if (event.mode === 'transitioning' && event.targetMode === 'ring_defense') {
          this.encirclementTransitions += 1;
        }
        this.pushLog(`[T${event.tick}] FORMATION: ${event.mode} -> ${event.targetMode}`);
        break;
      }
      case 'frontline_breach': {
        this.frontlineBreaches += 1;
        this.pushLog(`[T${event.tick}] BREACH: ${event.enemyId} passed frontline`);
        break;
      }
      case 'tactical_command': {
        if (event.byPlayer) {
          this.tacticalCommandCount += 1;
        }
        this.pushLog(`[T${event.tick}] TACTIC: ${event.command}${event.byPlayer ? '' : ' (auto)'}`);
        break;
      }
      case 'wave_cleared': {
        this.wavesCleared = Math.max(this.wavesCleared, event.waveNumber);
        this.pushLog(`[T${event.tick}] WAVE ${event.waveNumber} CLEARED`);
        break;
      }
      case 'wave_started': {
        this.pushLog(`[T${event.tick}] ${event.name}`);
        break;
      }
      case 'game_over': {
        this.cleared = event.victory;
        this.victory = event.victory;
        this.reason = event.reason;
        this.pushLog(`[T${event.tick}] GAME OVER: ${event.victory ? 'VICTORY' : 'DEFEAT'} (${event.reason})`);
        break;
      }
    }
  }

  sampleTick(
    tick: number,
    dt: number,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    legion?: LegionController,
    activeAttacks?: readonly AttackInstance[],
  ): void {
    this.elapsedSec += dt;

    // Track peak simultaneous heavy enemy telegraphs
    if (activeAttacks) {
      let heavyCount = 0;
      for (const a of activeAttacks) {
        if (!a.resolved && !a.parried && a.sourceKind === 'enemy' && a.isHeavy) {
          heavyCount += 1;
        }
      }
      if (heavyCount > this.maxSimultaneousHeavyTelegraphs) {
        this.maxSimultaneousHeavyTelegraphs = heavyCount;
      }
    }

    // Bind time accumulation
    for (const e of enemies) {
      if (e.isAlive && e.binderId !== null) {
        this.totalBindTimeSec += dt;
      }
    }

    // Track Mode duration, RingDefense duration & Shooter time outside protected area
    if (legion) {
      if (legion.combatMode === 'LeaderCombat') {
        this.leaderCombatTimeSec += dt;
      } else {
        this.legionTacticalTimeSec += dt;
      }
      if (legion.isRingDefenseActive) {
        this.ringDefenseTimeSec += dt;
      }
      const anchors = units.filter((u) => u.role === 'anchor');
      const shooters = units.filter((u) => u.role === 'shooter');
      if (legion.isRingDefenseActive) {
        const safeR = this.config.ringDefense.outerRadius;
        for (const r of shooters) {
          if (distVec2(r.position, legion.effectiveAnchor) > safeR) {
            this.shooterOutsideProtectedSec += dt;
          }
        }
      } else if (anchors.length > 0) {
        const fwd = forwardFromHeading(legion.heading);
        let avgAnchorProj = 0;
        for (const a of anchors) {
          avgAnchorProj +=
            (a.position.x - legion.effectiveAnchor.x) * fwd.x +
            (a.position.z - legion.effectiveAnchor.z) * fwd.z;
        }
        avgAnchorProj /= anchors.length;
        for (const r of shooters) {
          const rProj =
            (r.position.x - legion.effectiveAnchor.x) * fwd.x +
            (r.position.z - legion.effectiveAnchor.z) * fwd.z;
          if (rProj > avgAnchorProj) {
            this.shooterOutsideProtectedSec += dt;
          }
        }

        // Check unauthorized crossings & flank bypasses for non-breaching small/medium enemies
        const right = { x: -fwd.z, z: fwd.x };
        for (const e of enemies) {
          if (!e.isAlive || e.kind === 'large') continue;
          if (e.crowdState === 'BreachTransit' || e.crowdState === 'BehindLine') continue;
          const relX = e.position.x - legion.effectiveAnchor.x;
          const relZ = e.position.z - legion.effectiveAnchor.z;
          const proj = relX * fwd.x + relZ * fwd.z;
          const lat = Math.abs(relX * right.x + relZ * right.z);
          if (!e.unauthorizedCrossLogged && proj < avgAnchorProj - 1.8 && lat < 12) {
            e.unauthorizedCrossLogged = true;
            this.unauthorizedCrossings += 1;
          }
          if (!e.flankBypassLogged && proj < avgAnchorProj + 0.5 && lat > 11.0 && lat < 18.0) {
            e.flankBypassLogged = true;
            this.flankBypasses += 1;
          }
        }
      }
    }

    // Track enemy distance & direction reversals (10Hz)
    for (const e of enemies) {
      if (!e.isAlive) continue;
      this.enemyDistanceMoved += distVec2(e.prevPosition, e.position);
      if (tick % 6 === 0) {
        const speed = lenVec2(e.velocity);
        const prevVel = this.prevEnemyVel.get(e.id);
        if (speed >= this.reversalSpeedThreshold) {
          if (prevVel && lenVec2(prevVel) >= this.reversalSpeedThreshold) {
            if (dotVec2(prevVel, e.velocity) < -0.1) {
              this.enemyDirectionReversals += 1;
            }
          }
          this.prevEnemyVel.set(e.id, { x: e.velocity.x, z: e.velocity.z });
        } else {
          this.prevEnemyVel.delete(e.id);
        }
      }
    }

    // Per-unit distance, slot error, anchor deviation, trails, and direction reversals
    for (const u of units) {
      const stepDist = distVec2(u.prevPosition, u.position);
      this.distanceByRole[u.role] += stepDist;

      this.formationErrorSum += distVec2(u.position, u.slot);
      this.formationErrorSamples += 1;

      if (u.role === 'anchor') {
        const dev = distVec2(u.position, u.getEffectiveSlot());
        if (dev > 2.0) {
          this.anchorDeviationTimeSec += dt;
        }
      }

      if (tick % 6 === 0) {
        // Trail
        let trail = this.trails.get(u.id);
        if (!trail) {
          trail = [];
          this.trails.set(u.id, trail);
        }
        trail.push({ x: u.position.x, z: u.position.z });
        if (trail.length > 120) trail.shift();

        // Direction reversal: only when both consecutive velocity samples exceed threshold & dot < 0
        const speed = lenVec2(u.velocity);
        const prevVel = this.prevSampleVel.get(u.id);
        if (speed >= this.reversalSpeedThreshold) {
          if (prevVel && lenVec2(prevVel) >= this.reversalSpeedThreshold) {
            if (dotVec2(prevVel, u.velocity) < -0.1) {
              this.directionReversalsByRole[u.role] += 1;
            }
          }
          this.prevSampleVel.set(u.id, { x: u.velocity.x, z: u.velocity.z });
        } else {
          this.prevSampleVel.delete(u.id);
        }
      }
    }
  }

  getCurrentFormationError(units: readonly Unit[]): number {
    if (units.length === 0) return 0;
    let sum = 0;
    for (const u of units) sum += distVec2(u.position, u.slot);
    return sum / units.length;
  }

  getReport(units: readonly Unit[]): TelemetryReport {
    const totalParryAttempts = this.parrySuccesses + this.parryCandidateFallbacks;
    return {
      seed: this.seed,
      mode: this.mode,
      zocEnabled: this.config.zocEnabled,
      hpPenaltyEnabled: this.config.hpPenaltyEnabled,
      cleared: this.cleared,
      victory: this.victory,
      reason: this.reason,
      elapsedSec: Math.round(this.elapsedSec * 100) / 100,
      wavesCleared: this.wavesCleared,
      totalDamageTaken: Math.round(this.totalDamageTaken * 10) / 10,
      backlineDamageTaken: Math.round(this.backlineDamageTaken * 10) / 10,
      frontlineBreaches: this.frontlineBreaches,
      totalBindTimeSec: Math.round(this.totalBindTimeSec * 100) / 100,
      autoDamageByUnit: { ...this.autoDamageByUnit },
      comboDamageByUnit: { ...this.comboDamageByUnit },
      comboParticipants: [...this.comboParticipants],
      comboParticipantCount: this.comboParticipants.size,
      maxComboChain: this.maxComboChain,
      comboInputs: this.comboInputs,
      comboMisfires: this.comboMisfires,
      parrySuccesses: this.parrySuccesses,
      parryWindowsOpened: this.parryWindowsOpened,
      parryCandidateFallbacks: this.parryCandidateFallbacks,
      parrySuccessRate:
        this.parryWindowsOpened > 0
          ? Math.round((this.parrySuccesses / this.parryWindowsOpened) * 1000) / 1000
          : 0,
      parryFallbackRate:
        totalParryAttempts > 0
          ? Math.round((this.parryCandidateFallbacks / totalParryAttempts) * 1000) / 1000
          : 0,
      evadeSuccesses: this.evadeSuccesses,
      squadEvadeCount: this.squadEvadeCount,
      distanceByRole: {
        anchor: Math.round(this.distanceByRole.anchor * 10) / 10,
        striker: Math.round(this.distanceByRole.striker * 10) / 10,
        shooter: Math.round(this.distanceByRole.shooter * 10) / 10,
      },
      directionReversalsByRole: { ...this.directionReversalsByRole },
      anchorDeviationTimeSec: Math.round(this.anchorDeviationTimeSec * 100) / 100,
      avgFormationSlotError:
        this.formationErrorSamples > 0
          ? Math.round((this.formationErrorSum / this.formationErrorSamples) * 100) / 100
          : 0,
      shooterOutsideProtectedSec: Math.round(this.shooterOutsideProtectedSec * 100) / 100,
      encirclementTransitions: this.encirclementTransitions,
      ringDefenseTimeSec: Math.round(this.ringDefenseTimeSec * 100) / 100,
      maxSimultaneousHeavyTelegraphs: this.maxSimultaneousHeavyTelegraphs,
      unauthorizedCrossings: this.unauthorizedCrossings,
      flankBypasses: this.flankBypasses,
      enemyDistanceMoved: Math.round(this.enemyDistanceMoved * 10) / 10,
      enemyDirectionReversals: this.enemyDirectionReversals,
      modeSwitchCount: this.modeSwitchCount,
      leaderCombatTimeSec: Math.round(this.leaderCombatTimeSec * 100) / 100,
      legionTacticalTimeSec: Math.round(this.legionTacticalTimeSec * 100) / 100,
      tacticalCommandCount: this.tacticalCommandCount,
      unitsRemaining: units.length,
    };
  }

  toJSON(units: readonly Unit[]): string {
    return JSON.stringify(
      {
        report: this.getReport(units),
        config: {
          zocEnabled: this.config.zocEnabled,
          hpPenaltyEnabled: this.config.hpPenaltyEnabled,
          timeLimitSec: this.config.timeLimitSec,
        },
      },
      null,
      2,
    );
  }

  toCSV(units: readonly Unit[]): string {
    const r = this.getReport(units);
    const headers = [
      'seed',
      'mode',
      'zocEnabled',
      'victory',
      'elapsedSec',
      'wavesCleared',
      'totalDamageTaken',
      'backlineDamageTaken',
      'frontlineBreaches',
      'totalBindTimeSec',
      'comboParticipantCount',
      'maxComboChain',
      'comboInputs',
      'comboMisfires',
      'parrySuccesses',
      'evadeSuccesses',
      'anchorReversals',
      'anchorDeviationTimeSec',
      'tacticalCommandCount',
    ];
    const values = [
      r.seed,
      r.mode,
      r.zocEnabled,
      r.victory,
      r.elapsedSec,
      r.wavesCleared,
      r.totalDamageTaken,
      r.backlineDamageTaken,
      r.frontlineBreaches,
      r.totalBindTimeSec,
      r.comboParticipantCount,
      r.maxComboChain,
      r.comboInputs,
      r.comboMisfires,
      r.parrySuccesses,
      r.evadeSuccesses,
      r.directionReversalsByRole.anchor,
      r.anchorDeviationTimeSec,
      r.tacticalCommandCount,
    ];
    return `${headers.join(',')}\n${values.join(',')}`;
  }

  private pushLog(line: string): void {
    this.combatLog.push(line);
    if (this.combatLog.length > this.maxLogEntries) {
      this.combatLog.shift();
    }
  }
}
