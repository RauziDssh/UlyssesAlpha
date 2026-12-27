import type { BalanceConfig } from '../config/balance';
import type { FormationPolicy } from '../command/FormationOrder';
import {
  angleDiff,
  distVec2,
  headingFromDir,
  lenVec2,
  type Vec2,
} from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import { MagiRegion } from './MagiRegion';
import { RolePositioning } from './RolePositioning';

export interface ReferenceFrame {
  origin: Vec2;
  combatHeading: number;
  /** Weighted macro centroid of all living enemies */
  enemyCentroid: Vec2 | null;
  /** Macro distance between party origin and enemy group centroid */
  macroEnemyDistance: number;
}

/**
 * Manages the 9-person party's smoothed reference frame (anchored to fixed Leader A2, NOT temporary ally),
 * macro combat heading (from party origin -> enemy group centroid so formation never spins erratically),
 * RolePositioning, and MagiRegion (Section 9 & 10).
 */
export class PartyController {
  readonly referenceFrame: ReferenceFrame = {
    origin: { x: 0, z: 9 },
    combatHeading: 0,
    enemyCentroid: null,
    macroEnemyDistance: 12,
  };
  readonly magiRegion = new MagiRegion();
  readonly positioning = new RolePositioning();

  private posEvalAccum = 0;

  reset(leaderPos: Vec2, config: BalanceConfig): void {
    this.referenceFrame.origin = { x: leaderPos.x, z: leaderPos.z };
    this.referenceFrame.combatHeading = 0;
    this.referenceFrame.enemyCentroid = null;
    this.referenceFrame.macroEnemyDistance = 12;
    this.magiRegion.reset(this.referenceFrame.origin, 0, config);
    this.positioning.reset();
    this.posEvalAccum = 0;
  }

  /**
   * Computes weighted macro centroid of living enemies (Large=3, Medium=2, Small=1).
   */
  computeEnemyCentroid(enemies: readonly Enemy[]): Vec2 | null {
    let wx = 0;
    let wz = 0;
    let totalW = 0;
    for (const e of enemies) {
      if (!e.isAlive) continue;
      const w = e.kind === 'large' ? 3.0 : e.kind === 'medium' ? 2.0 : 1.0;
      wx += e.position.x * w;
      wz += e.position.z * w;
      totalW += w;
    }
    if (totalW <= 0) return null;
    return { x: wx / totalW, z: wz / totalW };
  }

  /**
   * Updates reference frame toward fixed Leader position with time constant 0.3s (absorbs sudden dashes/evades).
   * Aligns combatHeading smoothly toward the macro enemy group centroid so the formation maintains its
   * role layers (Anchor front -> Leader/Striker wings -> Shooter rear) without collapsing.
   */
  updateReferenceFrameAndMagi(
    leader: Unit,
    enemies: readonly Enemy[],
    config: BalanceConfig,
    dt: number,
  ): { magiAccepted: boolean } {
    const alpha =
      leader.state === 'Evade'
        ? 0.08 * dt
        : 1 - Math.exp(-dt / Math.max(0.05, config.refFrameTimeConstantSec));
    const candOrigin: Vec2 = {
      x: this.referenceFrame.origin.x + (leader.position.x - this.referenceFrame.origin.x) * alpha,
      z: this.referenceFrame.origin.z + (leader.position.z - this.referenceFrame.origin.z) * alpha,
    };

    const centroid = this.computeEnemyCentroid(enemies);
    this.referenceFrame.enemyCentroid = centroid;

    let desiredHeading = this.referenceFrame.combatHeading;
    if (centroid) {
      const macroDist = distVec2(candOrigin, centroid);
      this.referenceFrame.macroEnemyDistance = macroDist;
      // Only rotate macro heading when enemy centroid is meaningfully separated (> 1.5m)
      if (macroDist > 1.5) {
        desiredHeading = headingFromDir(centroid.x - candOrigin.x, centroid.z - candOrigin.z);
      }
    } else if (lenVec2(leader.velocity) > 0.8) {
      desiredHeading = headingFromDir(leader.velocity.x, leader.velocity.z);
    }

    // Smooth, bounded angular velocity keeps the 9-unit formation cohesive
    const diff = angleDiff(this.referenceFrame.combatHeading, desiredHeading);
    const maxStep = 2.2 * dt;
    const clampedStep = Math.max(-maxStep, Math.min(maxStep, diff * Math.min(1, dt * 2.5)));
    const candHeading = this.referenceFrame.combatHeading + clampedStep;

    if (!config.flags.enableMagiRegion) {
      this.referenceFrame.origin = candOrigin;
      this.referenceFrame.combatHeading = candHeading;
      this.magiRegion.shape = this.magiRegion.computeCandidateShape(candOrigin, candHeading, config);
      return { magiAccepted: true };
    }

    const candShape = this.magiRegion.computeCandidateShape(candOrigin, candHeading, config);
    const res = this.magiRegion.tryUpdateShape(candShape, enemies, config.arenaHalfSize);
    if (res.accepted) {
      this.referenceFrame.origin = candOrigin;
      this.referenceFrame.combatHeading = candHeading;
      return { magiAccepted: true };
    }

    // Keep referenceFrame synced to the actual safe (non-pushing) MagiRegion center/heading
    const fwd = {
      x: Math.sin(this.magiRegion.shape.heading),
      z: -Math.cos(this.magiRegion.shape.heading),
    };
    this.referenceFrame.origin = {
      x: this.magiRegion.shape.center.x - fwd.x * config.magiCenterBackOffset,
      z: this.magiRegion.shape.center.z - fwd.z * config.magiCenterBackOffset,
    };
    this.referenceFrame.combatHeading = this.magiRegion.shape.heading;
    return { magiAccepted: false };
  }

  /** Evaluates role positions at positionEvalHz (5Hz default), respecting player movement & camera framing */
  updateRolePositions(
    units: readonly Unit[],
    controlledUnit: Unit,
    cameraYaw: number,
    enemies: readonly Enemy[],
    formationPolicy: FormationPolicy,
    config: BalanceConfig,
    dt: number,
  ): void {
    this.positioning.syncMeleeOccupancy(units, enemies, config);
    this.posEvalAccum += dt;
    const interval = 1 / Math.max(1, config.positionEvalHz);
    const forceEval = formationPolicy.regroupingTimerSec > 0;
    if (this.posEvalAccum < interval && !forceEval) return;
    this.posEvalAccum = 0;

    const primaryEnemy = this.findPrimaryEnemy(enemies);
    for (const u of units) {
      if (u.actionOwner === 'player') continue;
      this.positioning.updateDesiredPosition(
        u,
        this.referenceFrame.origin,
        this.referenceFrame.combatHeading,
        this.referenceFrame.enemyCentroid,
        controlledUnit,
        cameraYaw,
        primaryEnemy,
        units,
        formationPolicy,
        config,
      );
    }
  }

  private findPrimaryEnemy(enemies: readonly Enemy[]): Enemy | null {
    let best: Enemy | null = null;
    let bestDist = Infinity;
    for (const e of enemies) {
      if (!e.isAlive) continue;
      const d = distVec2(this.referenceFrame.origin, e.position);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }
}
