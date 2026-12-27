import {
  clamp,
  distVec2,
  forwardFromHeading,
  lenVec2,
  normalizeVec2,
  rightFromHeading,
  scaleVec2,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig, TacticalCommandType } from '../config/balance';
import type { UnitId } from '../config/formations';
import type { Unit, FrontlineStatus } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import { TACTICAL_COMMANDS } from './TacticalCommand';

export interface AnchorZocInfo {
  unitId: string;
  radius: number;
  capacity: number;
  usedCapacity: number;
  pressure: number;
  defense: number;
  rho: number;
  status: FrontlineStatus;
}

export interface FrontlineSegment {
  id: string;
  anchorId: UnitId;
  center: Vec2;
  start: Vec2;
  end: Vec2;
  width: number;
  /** Outward unit normal pointing toward the enemy side */
  enemyNormal: Vec2;
  /** Right-hand tangent perpendicular to enemyNormal */
  tangent: Vec2;
  zocRadius: number;
  defense: number;
  capacity: number;
  usedCapacity: number;
  directPressure: number;
  reservePressure: number;
  totalPressure: number;
  rawRho: number;
  smoothedRho: number;
  status: FrontlineStatus;
  /** Actual passable gap width (m) near this segment evaluated from real ZOC/spacing/retreat */
  gapWidth: number;
  gapCenter: Vec2;
  hasPassableGap: boolean;
}

export class FrontlineSystem {
  private smoothedRhoBySeg = new Map<string, number>();
  private lastSegments: FrontlineSegment[] = [];

  getSegments(): readonly FrontlineSegment[] {
    return this.lastSegments;
  }

  getSegmentById(id: string): FrontlineSegment | undefined {
    return this.lastSegments.find((s) => s.id === id);
  }

  /**
   * Recomputes ZOC bindings, segment-level direct & reserve pressure, smoothed rho_i,
   * hysteresis transitions, local retreat deformation, ZOC gaps, and frontline breach detection.
   */
  update(
    tick: number,
    dt: number,
    legionAnchor: Vec2,
    heading: number,
    command: TacticalCommandType,
    isRingDefense: boolean,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    activeAttacks: readonly AttackInstance[],
    config: BalanceConfig,
    events: EventBus,
  ): AnchorZocInfo[] {
    const anchors = units.filter((u) => u.role === 'anchor');
    const strikers = units.filter((u) => u.role === 'striker');
    const cmdMeta = TACTICAL_COMMANDS[command];
    const fwd = forwardFromHeading(heading);
    const right = rightFromHeading(heading);

    // Clear previous frame bindings
    for (const u of units) {
      u.boundEnemyIds = [];
    }
    for (const e of enemies) {
      e.binderId = null;
    }

    if (!config.zocEnabled) {
      this.lastSegments = this.buildDisabledSegments(anchors, legionAnchor, fwd, right, isRingDefense);
      this.checkBreaches(tick, heading, anchors, enemies, events);
      return anchors.map((a) => ({
        unitId: a.id,
        radius: 0,
        capacity: 0,
        usedCapacity: 0,
        pressure: 0,
        defense: 0,
        rho: 0,
        status: 'stable',
      }));
    }

    const anchorCapacities = new Map<string, number>();
    const anchorUsed = new Map<string, number>();
    const directPressure = new Map<string, number>();
    const reservePressure = new Map<string, number>();
    const countedEnemyIds = new Set<string>();

    for (const a of anchors) {
      const stateFactor = this.getZocStateFactor(a);
      if (a.frontlineStatus === 'breached') {
        a.zocReformProgress = Math.max(0.2, a.zocReformProgress - dt / config.zoc.reformTimeSec);
      } else {
        a.zocReformProgress = Math.min(1.0, a.zocReformProgress + dt / config.zoc.reformTimeSec);
      }

      const rawCap = config.zoc.smallBindCapacity * a.zocReformProgress * stateFactor;
      const cap = Math.max(a.frontlineStatus === 'breached' ? 1 : 0, Math.round(rawCap));
      anchorCapacities.set(a.id, cap);
      anchorUsed.set(a.id, 0);
      directPressure.set(a.id, 0);
      reservePressure.set(a.id, 0);
    }

    // Assign each living enemy to at most one optimal Anchor (prevents double-binding & double pressure)
    const aliveEnemies = enemies.filter((e) => e.isAlive);
    const enemyAssignments = aliveEnemies.map((e) => {
      let bestDist = Infinity;
      for (const a of anchors) {
        const d = distVec2(e.position, a.position);
        if (d < bestDist) bestDist = d;
      }
      return { enemy: e, bestDist };
    });
    enemyAssignments.sort((a, b) => a.bestDist - b.bestDist);

    for (const { enemy } of enemyAssignments) {
      if (enemy.kind === 'large') continue;

      let chosen: Unit | null = null;
      let bestScore = Infinity;
      const weightCost = enemy.kind === 'medium' ? config.crowdAI.mediumSlotCapacityCost : 1;

      for (const a of anchors) {
        const d = distVec2(enemy.position, a.position);
        if (d > config.zoc.radius + enemy.radius) continue;

        const cap = anchorCapacities.get(a.id) ?? 0;
        const used = anchorUsed.get(a.id) ?? 0;
        if (used + weightCost <= cap || (enemy.kind === 'medium' && used < cap)) {
          const score = d + used * 0.9;
          if (score < bestScore) {
            bestScore = score;
            chosen = a;
          }
        }
      }

      if (chosen) {
        enemy.binderId = chosen.id;
        chosen.boundEnemyIds.push(enemy.id);
        anchorUsed.set(chosen.id, (anchorUsed.get(chosen.id) ?? 0) + weightCost);
        // Counted once as direct pressure
        directPressure.set(chosen.id, (directPressure.get(chosen.id) ?? 0) + enemy.pressure);
        countedEnemyIds.add(enemy.id);
      } else {
        // In RingDefense, outer-ring Strikers provide a weaker auxiliary intercept zone
        let auxChosen: Unit | null = null;
        if (isRingDefense && enemy.kind === 'small') {
          let bestAuxDist = Infinity;
          for (const s of strikers) {
            if (s.state === 'ComboAttack' || s.state === 'Evade') continue;
            if (s.boundEnemyIds.length >= config.ringDefense.strikerAuxBindCapacity) continue;
            const d = distVec2(enemy.position, s.position);
            if (d <= config.ringDefense.strikerAuxZocRadius + enemy.radius && d < bestAuxDist) {
              bestAuxDist = d;
              auxChosen = s;
            }
          }
        }
        if (auxChosen) {
          enemy.binderId = auxChosen.id;
          auxChosen.boundEnemyIds.push(enemy.id);
          countedEnemyIds.add(enemy.id);
        } else if (!config.crowdAI.enabled) {
          // Legacy v0.2 behavior: unbound enemy inside ZOC adds direct pressure to nearest Anchor
          let nearest: Unit | null = null;
          let nearestDist = Infinity;
          for (const a of anchors) {
            const d = distVec2(enemy.position, a.position);
            if (d <= config.zoc.radius + enemy.radius && d < nearestDist) {
              nearestDist = d;
              nearest = a;
            }
          }
          if (nearest) {
            directPressure.set(nearest.id, (directPressure.get(nearest.id) ?? 0) + enemy.pressure);
            countedEnemyIds.add(enemy.id);
          }
        }
      }
    }

    // v0.3 Segment-based Direct (Engaging) & Reserve (within 6m) pressure with strict single accounting
    if (config.crowdAI.enabled) {
      for (const enemy of aliveEnemies) {
        if (enemy.kind === 'large' || countedEnemyIds.has(enemy.id)) continue;
        if (!enemy.assignedSegmentId) continue;

        const anchorId = enemy.assignedSegmentId.replace(/^seg_/, '') as UnitId;
        const anchor = anchors.find((a) => a.id === anchorId);
        if (!anchor) continue;

        const distFromFront = Math.max(0, distVec2(enemy.position, anchor.position) - config.zoc.radius * 0.5 - enemy.radius);

        if (enemy.crowdState === 'Engage' && distFromFront <= config.zoc.radius + 1.5) {
          directPressure.set(anchor.id, (directPressure.get(anchor.id) ?? 0) + enemy.pressure);
          countedEnemyIds.add(enemy.id);
        } else if (enemy.crowdState === 'Reserve' && distFromFront <= config.crowdAI.reservePressureRange) {
          const distWeight = clamp(1 - distFromFront / config.crowdAI.reservePressureRange, 0, 1);
          const contrib = enemy.pressure * config.crowdAI.reservePressureWeight * distWeight;
          reservePressure.set(anchor.id, (reservePressure.get(anchor.id) ?? 0) + contrib);
          countedEnemyIds.add(enemy.id);
        }
      }
    }

    // Apply local Boss pressure once per active boss attack near specific Anchors
    for (const atk of activeAttacks) {
      if (atk.resolved || atk.sourceKind !== 'enemy' || !atk.isLocalBossPressure) continue;
      for (const a of anchors) {
        const d = distVec2(a.position, atk.targetPos);
        if (d <= Math.max(atk.radius, config.zoc.radius) + 1.5) {
          directPressure.set(
            a.id,
            (directPressure.get(a.id) ?? 0) + config.enemies.large.pressure * 0.6,
          );
        }
      }
    }

    // Compute per-Anchor defense, capped reserve pressure, smoothed rho, retreat & FrontlineSegments
    const infos: AnchorZocInfo[] = [];
    const segments: FrontlineSegment[] = [];
    const smoothAlpha =
      config.crowdAI.enabled && config.crowdAI.pressureSmoothTauSec > 0
        ? dt / (config.crowdAI.pressureSmoothTauSec + dt)
        : 1.0;

    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const segId = `seg_${a.id}`;
      const stateFactor = this.getZocStateFactor(a);
      const isMoving = lenVec2(a.velocity) > 0.6;
      const movePenalty = isMoving && command === 'PUSH' ? 0.85 : 1.0;
      const defense = Math.max(
        10,
        config.zoc.baseDefense *
          a.frontlineMultiplier(config.hpPenaltyEnabled) *
          cmdMeta.zocDefenseMultiplier *
          stateFactor *
          movePenalty,
      );

      const pDirect = directPressure.get(a.id) ?? 0;
      const reserveCap = defense * config.crowdAI.reserveCapDefenseRatio;
      const pReserve = Math.min(reserveCap, reservePressure.get(a.id) ?? 0);
      const pTotal = pDirect + pReserve;
      const rawRho = pTotal / defense;

      const prevSmooth = this.smoothedRhoBySeg.get(segId) ?? rawRho;
      const smoothedRho = prevSmooth + (rawRho - prevSmooth) * smoothAlpha;
      this.smoothedRhoBySeg.set(segId, smoothedRho);

      const effectiveRho = config.crowdAI.enabled ? smoothedRho : rawRho;
      a.pressureRatio = effectiveRho;

      a.frontlineHoldTimer = Math.max(0, a.frontlineHoldTimer - dt);
      if (a.frontlineHoldTimer <= 0) {
        const nextStatus = this.evaluateFrontlineStatus(a.frontlineStatus, effectiveRho, config);
        if (nextStatus !== a.frontlineStatus) {
          a.frontlineStatus = nextStatus;
          a.frontlineHoldTimer = config.zoc.rhoStateHoldSec;
        }
      }

      if (a.frontlineStatus === 'retreat' || a.frontlineStatus === 'breached') {
        const retreatRate =
          a.frontlineStatus === 'breached'
            ? config.zoc.maxRetreatSpeed
            : config.zoc.maxRetreatSpeed * 0.65;
        a.retreatOffset.x -= fwd.x * retreatRate * dt;
        a.retreatOffset.z -= fwd.z * retreatRate * dt;
        const offsetLen = lenVec2(a.retreatOffset);
        if (offsetLen > 3.5) {
          a.retreatOffset = scaleVec2(a.retreatOffset, 3.5 / offsetLen);
        }
      } else {
        const offsetLen = lenVec2(a.retreatOffset);
        if (offsetLen > 0.01) {
          const recover = Math.min(offsetLen, 0.9 * dt);
          a.retreatOffset.x *= (offsetLen - recover) / offsetLen;
          a.retreatOffset.z *= (offsetLen - recover) / offsetLen;
        } else {
          a.retreatOffset.x = 0;
          a.retreatOffset.z = 0;
        }
      }

      // Compute segment geometry & actual passable ZOC gap
      const enemyNormal = isRingDefense
        ? normalizeVec2({ x: a.position.x - legionAnchor.x, z: a.position.z - legionAnchor.z })
        : fwd;
      const segNormal = lenVec2(enemyNormal) > 0.01 ? enemyNormal : fwd;
      const segTangent: Vec2 = { x: -segNormal.z, z: segNormal.x }; // Right-hand tangent
      const halfW = config.zoc.anchorSpacing * 0.5;
      const start: Vec2 = {
        x: a.position.x - segTangent.x * halfW,
        z: a.position.z - segTangent.z * halfW,
      };
      const end: Vec2 = {
        x: a.position.x + segTangent.x * halfW,
        z: a.position.z + segTangent.z * halfW,
      };

      const { gapWidth, gapCenter } = this.evaluateSegmentGap(
        a,
        anchors,
        strikers,
        isRingDefense,
        config,
      );

      const cap = anchorCapacities.get(a.id) ?? 0;
      const used = anchorUsed.get(a.id) ?? 0;

      segments.push({
        id: segId,
        anchorId: a.id,
        center: { x: a.position.x, z: a.position.z },
        start,
        end,
        width: halfW * 2,
        enemyNormal: segNormal,
        tangent: segTangent,
        zocRadius: config.zoc.radius,
        defense,
        capacity: cap,
        usedCapacity: used,
        directPressure: pDirect,
        reservePressure: pReserve,
        totalPressure: pTotal,
        rawRho,
        smoothedRho,
        status: a.frontlineStatus,
        gapWidth,
        gapCenter,
        hasPassableGap: gapWidth >= config.enemies.small.radius * 2,
      });

      infos.push({
        unitId: a.id,
        radius: config.zoc.radius,
        capacity: cap,
        usedCapacity: used,
        pressure: pTotal,
        defense,
        rho: effectiveRho,
        status: a.frontlineStatus,
      });
    }

    this.lastSegments = segments;
    this.checkBreaches(tick, heading, anchors, enemies, events);
    return infos;
  }

  /**
   * Evaluates actual ZOC gap width between this Anchor and its nearest neighbor Anchor
   * (accounting for Striker auxiliary ZOC in RingDefense, SPREAD widening, or local retreat).
   */
  private evaluateSegmentGap(
    anchor: Unit,
    anchors: readonly Unit[],
    strikers: readonly Unit[],
    isRingDefense: boolean,
    config: BalanceConfig,
  ): { gapWidth: number; gapCenter: Vec2 } {
    let maxGap = 0;
    let gapCenter: Vec2 = { x: anchor.position.x, z: anchor.position.z };

    for (const other of anchors) {
      if (other.id === anchor.id) continue;
      const d = distVec2(anchor.position, other.position);
      // Only consider adjacent anchors (ignore A1<->A3 across the full line)
      if (d > config.zoc.anchorSpacing * 2.1) continue;

      const mid: Vec2 = {
        x: (anchor.position.x + other.position.x) * 0.5,
        z: (anchor.position.z + other.position.z) * 0.5,
      };

      // Skip non-adjacent pairs when a third Anchor already covers the midpoint (e.g. A1<->A3 with A2 between them)
      const coveredByOtherAnchor = anchors.some(
        (k) =>
          k.id !== anchor.id &&
          k.id !== other.id &&
          distVec2(k.position, mid) <= config.zoc.radius,
      );
      if (coveredByOtherAnchor) continue;

      // In RingDefense, check if an outer-ring Striker covers this midpoint
      let strikerCover = 0;
      if (isRingDefense) {
        for (const s of strikers) {
          if (distVec2(s.position, mid) <= config.ringDefense.strikerAuxZocRadius) {
            strikerCover = config.ringDefense.strikerAuxZocRadius * 1.4;
            break;
          }
        }
      }

      const rawGap = d - config.zoc.radius * 2 - strikerCover;
      if (rawGap > maxGap) {
        maxGap = rawGap;
        gapCenter = mid;
      }
    }

    // Also evaluate local opening if Anchor retreated far back (> 1.4m) creating a pocket
    const retreatLen = lenVec2(anchor.retreatOffset);
    if (retreatLen > 1.4 && retreatLen - 0.6 > maxGap) {
      maxGap = retreatLen - 0.6;
      gapCenter = { x: anchor.position.x, z: anchor.position.z };
    }

    return { gapWidth: Math.max(0, maxGap), gapCenter };
  }

  private buildDisabledSegments(
    anchors: readonly Unit[],
    legionAnchor: Vec2,
    fwd: Vec2,
    right: Vec2,
    isRingDefense: boolean,
  ): FrontlineSegment[] {
    return anchors.map((a) => {
      const n = isRingDefense
        ? normalizeVec2({ x: a.position.x - legionAnchor.x, z: a.position.z - legionAnchor.z })
        : fwd;
      const segN = lenVec2(n) > 0.01 ? n : fwd;
      const segT = isRingDefense ? { x: -segN.z, z: segN.x } : right;
      return {
        id: `seg_${a.id}`,
        anchorId: a.id,
        center: { x: a.position.x, z: a.position.z },
        start: { x: a.position.x - segT.x * 3, z: a.position.z - segT.z * 3 },
        end: { x: a.position.x + segT.x * 3, z: a.position.z + segT.z * 3 },
        width: 6,
        enemyNormal: segN,
        tangent: segT,
        zocRadius: 0,
        defense: 10,
        capacity: 0,
        usedCapacity: 0,
        directPressure: 0,
        reservePressure: 0,
        totalPressure: 0,
        rawRho: 0,
        smoothedRho: 0,
        status: 'breached',
        gapWidth: 6.0,
        gapCenter: { x: a.position.x, z: a.position.z },
        hasPassableGap: true,
      };
    });
  }

  getZocStateFactor(anchor: Unit): number {
    switch (anchor.state) {
      case 'Hold':
      case 'Defend':
        return 1.0;
      case 'Move':
      case 'Return':
        return 0.85;
      case 'AutoAttack':
        return 0.9;
      case 'ComboAttack':
        return 0.65;
      case 'Recovery':
        return 0.75;
      case 'Evade':
        return 0.45;
    }
  }

  evaluateFrontlineStatus(
    current: FrontlineStatus,
    rho: number,
    config: BalanceConfig,
  ): FrontlineStatus {
    const h = config.zoc.rhoHysteresis;
    const tStable = config.zoc.rhoStableMax;
    const tContested = config.zoc.rhoContestedMax;
    const tRetreat = config.zoc.rhoRetreatMax;

    switch (current) {
      case 'stable':
        if (rho >= tRetreat) return 'breached';
        if (rho > tContested) return 'retreat';
        if (rho >= tStable) return 'contested';
        return 'stable';
      case 'contested':
        if (rho >= tRetreat) return 'breached';
        if (rho > tContested) return 'retreat';
        if (rho < tStable - h) return 'stable';
        return 'contested';
      case 'retreat':
        if (rho >= tRetreat) return 'breached';
        if (rho < tStable - h) return 'stable';
        if (rho <= tContested - h) return 'contested';
        return 'retreat';
      case 'breached':
        if (rho < tStable - h) return 'stable';
        if (rho <= tContested - h) return 'contested';
        if (rho < tRetreat - h) return 'retreat';
        return 'breached';
    }
  }

  private checkBreaches(
    tick: number,
    heading: number,
    anchors: readonly Unit[],
    enemies: readonly Enemy[],
    events: EventBus,
  ): void {
    if (anchors.length === 0) return;
    const fwd = forwardFromHeading(heading);

    let sumX = 0;
    let sumZ = 0;
    for (const a of anchors) {
      sumX += a.position.x;
      sumZ += a.position.z;
    }
    const center = { x: sumX / anchors.length, z: sumZ / anchors.length };

    for (const e of enemies) {
      if (!e.isAlive || e.hasBreachedFrontline) continue;
      const proj = (e.position.x - center.x) * fwd.x + (e.position.z - center.z) * fwd.z;
      const lateral = Math.abs((e.position.x - center.x) * -fwd.z + (e.position.z - center.z) * fwd.x);
      if (proj < -2.2 && lateral < 16) {
        e.hasBreachedFrontline = true;
        events.emit({
          type: 'frontline_breach',
          tick,
          enemyId: e.id,
          position: { x: e.position.x, z: e.position.z },
        });
      }
    }
  }

  static summarizeFrontline(anchors: readonly Unit[]): FrontlineStatus {
    let worst: FrontlineStatus = 'stable';
    const order: Record<FrontlineStatus, number> = {
      stable: 0,
      contested: 1,
      retreat: 2,
      breached: 3,
    };
    for (const a of anchors) {
      if (order[a.frontlineStatus] > order[worst]) {
        worst = a.frontlineStatus;
      }
    }
    return worst;
  }

  static defenseReserveRatio(anchors: readonly Unit[]): number {
    if (anchors.length === 0) return 0;
    let sum = 0;
    for (const a of anchors) {
      const busyPenalty =
        a.state === 'ComboAttack' || a.state === 'Recovery' || a.state === 'Evade' ? 0.45 : 1.0;
      const pressureMargin = clamp(1 - a.pressureRatio / 1.4, 0, 1);
      sum += busyPenalty * (0.4 + 0.6 * pressureMargin);
    }
    return sum / anchors.length;
  }
}
