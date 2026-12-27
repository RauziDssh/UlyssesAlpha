import {
  angleDiff,
  distVec2,
  dotVec2,
  headingFromDir,
  normalizeVec2,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { FrontlineSegment } from '../legion/FrontlineSystem';

export interface AssaultGroup {
  id: string;
  /** Fixed horizontal unit approach direction from spawn center -> initial legion anchor */
  approachDir: Vec2;
  /** Enemy-side outward normal n = -d */
  enemyNormal: Vec2;
  /** Tangent t orthogonal to n */
  tangent: Vec2;
  /** Target frontline center recorded at group creation / last reacquisition */
  targetFrontlineCenter: Vec2;
  /** Subset of FrontlineSegment IDs accessible from this group's approach direction */
  targetSegmentIds: string[];
  /** Lateral half-width of the approach corridor */
  corridorHalfWidth: number;
  unreachableTimer: number;
  reacquireCount: number;
}

/**
 * v0.3 Enemy Group Controller (Section 2):
 * - Groups enemies spawned from the same direction into an AssaultGroup.
 * - Fixes approach direction d at spawn (does NOT spin with individual Lily movement or minor rotation).
 * - Only reacquires target frontline when displaced >= 6m or unreachable for 2s (max turn 45 deg/s).
 * - Keeps distinct reinforcement directions as independent groups.
 */
export class EnemyGroupController {
  private groups = new Map<string, AssaultGroup>();
  private nextGroupId = 1;
  totalReacquisitions = 0;

  getGroups(): readonly AssaultGroup[] {
    return [...this.groups.values()];
  }

  getGroup(id: string | null): AssaultGroup | undefined {
    return id ? this.groups.get(id) : undefined;
  }

  /**
   * Registers a new AssaultGroup from a spawn cluster center toward the current legion anchor.
   */
  createGroup(
    spawnCenter: Vec2,
    legionAnchor: Vec2,
    segments: readonly FrontlineSegment[],
  ): AssaultGroup {
    const id = `G${this.nextGroupId++}`;
    const rawDir = normalizeVec2({
      x: legionAnchor.x - spawnCenter.x,
      z: legionAnchor.z - spawnCenter.z,
    });
    const approachDir =
      Math.hypot(rawDir.x, rawDir.z) > 0.01 ? rawDir : { x: 0, z: 1 };
    const enemyNormal: Vec2 = { x: -approachDir.x, z: -approachDir.z };
    const tangent: Vec2 = { x: -enemyNormal.z, z: enemyNormal.x };

    const { segIds, center, halfWidth } = this.selectAccessibleSegments(
      enemyNormal,
      tangent,
      segments,
      legionAnchor,
    );

    const group: AssaultGroup = {
      id,
      approachDir,
      enemyNormal,
      tangent,
      targetFrontlineCenter: center,
      targetSegmentIds: segIds,
      corridorHalfWidth: halfWidth,
      unreachableTimer: 0,
      reacquireCount: 0,
    };
    this.groups.set(id, group);
    return group;
  }

  /**
   * Low-frequency update of group target segments (keeps approachDir fixed unless frontline displaced >= 6m
   * or unreachable for 2s; caps direction change at 45 deg/s).
   */
  update(
    dt: number,
    legionAnchor: Vec2,
    segments: readonly FrontlineSegment[],
    enemies: readonly Enemy[],
    config: BalanceConfig,
  ): void {
    // Prune groups with zero living members
    const activeGroupIds = new Set<string>();
    for (const e of enemies) {
      if (e.isAlive && e.groupId) activeGroupIds.add(e.groupId);
    }
    for (const gid of [...this.groups.keys()]) {
      if (!activeGroupIds.has(gid)) {
        this.groups.delete(gid);
      }
    }

    if (segments.length === 0) return;

    for (const group of this.groups.values()) {
      const { segIds, center, halfWidth } = this.selectAccessibleSegments(
        group.enemyNormal,
        group.tangent,
        segments,
        legionAnchor,
      );

      // Update segment IDs & corridor width smoothly without flipping approachDir
      if (segIds.length > 0) {
        group.targetSegmentIds = segIds;
        group.corridorHalfWidth = halfWidth;
        group.unreachableTimer = 0;
      } else {
        group.unreachableTimer += dt;
      }

      const disp = distVec2(group.targetFrontlineCenter, center);
      const needsReacquire =
        disp >= config.crowdAI.groupReacquireDist ||
        group.unreachableTimer >= config.crowdAI.groupUnreachableSec;

      if (needsReacquire) {
        // Compute centroid of living enemies in this group to smoothly turn toward new frontline
        const members = enemies.filter((e) => e.isAlive && e.groupId === group.id);
        if (members.length > 0) {
          let mx = 0;
          let mz = 0;
          for (const m of members) {
            mx += m.position.x;
            mz += m.position.z;
          }
          mx /= members.length;
          mz /= members.length;

          const desiredHeading = headingFromDir(center.x - mx, center.z - mz);
          const curHeading = headingFromDir(group.approachDir.x, group.approachDir.z);
          const diff = angleDiff(curHeading, desiredHeading);
          const maxStep = config.crowdAI.groupMaxTurnRateRad * dt;
          const newHeading = curHeading + Math.sign(diff) * Math.min(Math.abs(diff), maxStep);

          group.approachDir = { x: Math.sin(newHeading), z: -Math.cos(newHeading) };
          group.enemyNormal = { x: -group.approachDir.x, z: -group.approachDir.z };
          group.tangent = { x: -group.enemyNormal.z, z: group.enemyNormal.x };
        }
        group.targetFrontlineCenter = center;
        group.unreachableTimer = 0;
        group.reacquireCount += 1;
        this.totalReacquisitions += 1;
      }
    }
  }

  private selectAccessibleSegments(
    enemyNormal: Vec2,
    tangent: Vec2,
    segments: readonly FrontlineSegment[],
    fallbackCenter: Vec2,
  ): { segIds: string[]; center: Vec2; halfWidth: number } {
    if (segments.length === 0) {
      return { segIds: [], center: { ...fallbackCenter }, halfWidth: 9.0 };
    }

    // Pick segments whose outward normal faces this group (dot > -0.25); fallback to best-aligned segment
    let accessible = segments.filter((s) => dotVec2(s.enemyNormal, enemyNormal) > -0.25);
    if (accessible.length === 0) {
      const sorted = [...segments].sort(
        (a, b) => dotVec2(b.enemyNormal, enemyNormal) - dotVec2(a.enemyNormal, enemyNormal),
      );
      accessible = [sorted[0]];
    }

    let cx = 0;
    let cz = 0;
    for (const s of accessible) {
      cx += s.center.x;
      cz += s.center.z;
    }
    cx /= accessible.length;
    cz /= accessible.length;
    const center = { x: cx, z: cz };

    // Compute lateral half-width of the accessible frontline span
    let maxLat = 3.0;
    for (const s of accessible) {
      const latStart = Math.abs(dotVec2({ x: s.start.x - cx, z: s.start.z - cz }, tangent));
      const latEnd = Math.abs(dotVec2({ x: s.end.x - cx, z: s.end.z - cz }, tangent));
      maxLat = Math.max(maxLat, latStart, latEnd);
    }

    return {
      segIds: accessible.map((s) => s.id),
      center,
      halfWidth: maxLat,
    };
  }
}
