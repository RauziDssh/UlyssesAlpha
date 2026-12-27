import {
  angleDiff,
  clampVec2Arena,
  distVec2,
  formationToWorld,
  forwardFromHeading,
  headingFromDir,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig, TacticalCommandType } from '../config/balance';
import { FORMATIONS, type UnitId } from '../config/formations';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';

export type FormationMode = 'normal' | 'ring_defense' | 'transitioning';

/** Permutations of 3 items for exact minimum-distance slot assignment (3! = 6) */
const PERMS_3: readonly [number, number, number][] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

export class FormationSystem {
  /** Locked slot assignment for RingDefense (unitId -> slot index 0..2 within role) */
  private ringSlotAssignment = new Map<UnitId, number>();
  private ringAssignmentLocked = false;

  /**
   * Update legion facing with hysteresis so target switches don't spin the formation every frame.
   */
  updateHeading(
    currentHeading: number,
    anchor: Vec2,
    enemies: readonly Enemy[],
    config: BalanceConfig,
    dt: number,
  ): number {
    const alive = enemies.filter((e) => e.isAlive);
    if (alive.length === 0) return currentHeading;

    let sumX = 0;
    let sumZ = 0;
    let totalW = 0;
    for (const e of alive) {
      const dx = e.position.x - anchor.x;
      const dz = e.position.z - anchor.z;
      const dist = Math.hypot(dx, dz);
      const weight = (1 / (dist + 4)) * (1 + e.pressure / 100);
      sumX += e.position.x * weight;
      sumZ += e.position.z * weight;
      totalW += weight;
    }

    if (totalW <= 0) return currentHeading;
    const cx = sumX / totalW;
    const cz = sumZ / totalW;
    const desiredHeading = headingFromDir(cx - anchor.x, cz - anchor.z);
    const diff = angleDiff(currentHeading, desiredHeading);

    if (Math.abs(diff) < config.movement.facingHysteresisRad) {
      return currentHeading;
    }

    const maxStep = config.movement.facingTurnRate * dt;
    const step = Math.sign(diff) * Math.min(Math.abs(diff), maxStep);
    return currentHeading + step;
  }

  /**
   * Locks nearest-slot assignment when entering RingDefense to minimize crossing paths.
   */
  assignRingSlots(
    anchor: Vec2,
    heading: number,
    units: readonly Unit[],
    config: BalanceConfig,
  ): void {
    const { anchorPositions, strikerPositions, shooterPositions } = this.computeRingWorldPositions(
      anchor,
      heading,
      config,
    );

    this.assignRoleNearest(
      units.filter((u) => u.role === 'anchor'),
      anchorPositions,
      config.v04.enabled ? config.v04.leaderId : undefined,
    );
    this.assignRoleNearest(
      units.filter((u) => u.role === 'striker'),
      strikerPositions,
    );
    this.assignRoleNearest(
      units.filter((u) => u.role === 'shooter'),
      shooterPositions,
    );
    this.ringAssignmentLocked = true;
  }

  unlockRingSlots(): void {
    this.ringAssignmentLocked = false;
  }

  getRingAssignment(): ReadonlyMap<UnitId, number> {
    return this.ringSlotAssignment;
  }

  /**
   * Compute and assign formation slot for every unit, supporting both Normal and RingDefense modes.
   */
  updateFormationSlots(
    anchor: Vec2,
    heading: number,
    command: TacticalCommandType,
    useRingDefense: boolean,
    units: readonly Unit[],
    config: BalanceConfig,
  ): void {
    if (useRingDefense) {
      if (!this.ringAssignmentLocked) {
        this.assignRingSlots(anchor, heading, units, config);
      }
      const { anchorPositions, strikerPositions, shooterPositions } = this.computeRingWorldPositions(
        anchor,
        heading,
        config,
      );

      for (const u of units) {
        const idx = this.ringSlotAssignment.get(u.id) ?? 0;
        const rawSlot =
          u.role === 'anchor'
            ? anchorPositions[idx]
            : u.role === 'striker'
              ? strikerPositions[idx]
              : shooterPositions[idx];
        u.slot = clampVec2Arena(rawSlot, config.arenaHalfSize, 1.5);
      }
      return;
    }

    // Normal formation mode
    const offsets = FORMATIONS[command];
    const fwd = forwardFromHeading(heading);

    for (const unit of units) {
      const off = offsets[unit.id];
      const worldSlot = formationToWorld(anchor, heading, off.lateral, off.forward);
      unit.slot = clampVec2Arena(worldSlot, config.arenaHalfSize, 1.5);
    }

    // Ensure shooters stay behind the average actual Anchor frontline along forward axis
    const anchors = units.filter((u) => u.role === 'anchor');
    if (anchors.length === 0) return;

    let avgAnchorProj = 0;
    for (const a of anchors) {
      avgAnchorProj += (a.position.x - anchor.x) * fwd.x + (a.position.z - anchor.z) * fwd.z;
    }
    avgAnchorProj /= anchors.length;

    const minBehindFrontline = 4.0;
    const maxShooterProj = avgAnchorProj - minBehindFrontline;

    for (const unit of units) {
      if (unit.role !== 'shooter') continue;
      const proj = (unit.slot.x - anchor.x) * fwd.x + (unit.slot.z - anchor.z) * fwd.z;
      if (proj > maxShooterProj) {
        const pushBack = proj - maxShooterProj;
        unit.slot = clampVec2Arena(
          {
            x: unit.slot.x - fwd.x * pushBack,
            z: unit.slot.z - fwd.z * pushBack,
          },
          config.arenaHalfSize,
          1.5,
        );
      }
    }
  }

  /**
   * Computes the 9 RingDefense world positions:
   * - Outer ring (radius outerRadius): Anchors at 0°, 120°, 240° and Strikers alternating at 60°, 180°, 300°
   * - Inner ring (radius innerRadius): Shooters at 30°, 150°, 270°
   */
  private computeRingWorldPositions(
    anchor: Vec2,
    heading: number,
    config: BalanceConfig,
  ): { anchorPositions: Vec2[]; strikerPositions: Vec2[]; shooterPositions: Vec2[] } {
    const rOut = config.ringDefense.outerRadius;
    const rIn = config.ringDefense.innerRadius;
    const anchorPositions: Vec2[] = [];
    const strikerPositions: Vec2[] = [];
    const shooterPositions: Vec2[] = [];

    for (let i = 0; i < 3; i++) {
      const aAngle = heading + (i * Math.PI * 2) / 3;
      anchorPositions.push({
        x: anchor.x + Math.sin(aAngle) * rOut,
        z: anchor.z - Math.cos(aAngle) * rOut,
      });

      const sAngle = aAngle + Math.PI / 3; // Alternating 60 deg between Anchors
      strikerPositions.push({
        x: anchor.x + Math.sin(sAngle) * rOut,
        z: anchor.z - Math.cos(sAngle) * rOut,
      });

      const rAngle = heading + (i * Math.PI * 2) / 3 + Math.PI / 6;
      shooterPositions.push({
        x: anchor.x + Math.sin(rAngle) * rIn,
        z: anchor.z - Math.cos(rAngle) * rIn,
      });
    }

    return { anchorPositions, strikerPositions, shooterPositions };
  }

  private assignRoleNearest(
    roleUnits: readonly Unit[],
    slotPositions: readonly Vec2[],
    pinnedFrontCenterUnitId?: UnitId,
  ): void {
    if (roleUnits.length !== 3 || slotPositions.length !== 3) {
      roleUnits.forEach((u, i) => this.ringSlotAssignment.set(u.id, i % slotPositions.length));
      return;
    }

    let bestPerm = PERMS_3[0];
    let bestCost = Infinity;
    for (const perm of PERMS_3) {
      // In v0.4, pin fixed Leader (A2) to slot 0 (front-center of outer ring)
      if (pinnedFrontCenterUnitId) {
        const leaderIdx = roleUnits.findIndex((u) => u.id === pinnedFrontCenterUnitId);
        if (leaderIdx >= 0 && perm[leaderIdx] !== 0) continue;
      }
      const cost =
        distVec2(roleUnits[0].position, slotPositions[perm[0]]) +
        distVec2(roleUnits[1].position, slotPositions[perm[1]]) +
        distVec2(roleUnits[2].position, slotPositions[perm[2]]);
      if (cost < bestCost) {
        bestCost = cost;
        bestPerm = perm;
      }
    }

    for (let i = 0; i < 3; i++) {
      this.ringSlotAssignment.set(roleUnits[i].id, bestPerm[i]);
    }
  }
}
