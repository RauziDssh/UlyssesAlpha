import type { BalanceConfig } from '../config/balance';
import {
  clampVec2Arena,
  distVec2,
  forwardFromHeading,
  lenVec2,
  normalizeVec2,
  rightFromHeading,
  type Vec2,
} from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';

export interface MagiRegionShape {
  center: Vec2;
  heading: number;
  halfWidth: number;
  halfDepth: number;
  cornerRadius: number;
}

export interface MagiPushResult {
  position: Vec2;
  contacted: boolean;
  blockedByArena: boolean;
}

/**
 * Magi High-Density Region (Section 10):
 * - Rounded oriented box generated from the fixed Leader's smoothed reference frame and stable party core.
 * - Strictly prevents enemy intrusion (normal move, knockback, charge, spawn, dynamic boundary update).
 * - Does NOT block enemy melee/ranged/AoE attacks or ally movement/assaults outside the core.
 * - Front edge sits just behind frontline Anchor/Leader contact zone so enemy melee can reach frontline allies.
 */
export class MagiRegion {
  shape: MagiRegionShape = {
    center: { x: 0, z: 8.2 },
    heading: 0,
    halfWidth: 2.8,
    halfDepth: 1.8,
    cornerRadius: 1.4,
  };

  boundaryCollisions = 0;
  intrusionCount = 0;

  reset(refOrigin: Vec2, heading: number, config: BalanceConfig): void {
    this.boundaryCollisions = 0;
    this.intrusionCount = 0;
    this.shape = this.computeCandidateShape(refOrigin, heading, config);
  }

  computeCandidateShape(
    refOrigin: Vec2,
    heading: number,
    config: BalanceConfig,
  ): MagiRegionShape {
    const fwd = forwardFromHeading(heading);
    const center: Vec2 = {
      x: refOrigin.x + fwd.x * config.magiCenterBackOffset,
      z: refOrigin.z + fwd.z * config.magiCenterBackOffset,
    };
    const r = config.magiCornerRadius;
    return {
      center,
      heading,
      halfWidth: Math.max(0.5, config.magiHalfWidth - r),
      halfDepth: Math.max(0.5, config.magiHalfDepth - r),
      cornerRadius: r,
    };
  }

  /** Signed distance: negative = inside, 0 = on boundary, positive = outside */
  signedDistance(p: Vec2, s: MagiRegionShape = this.shape): number {
    const fwd = forwardFromHeading(s.heading);
    const right = rightFromHeading(s.heading);
    const dx = p.x - s.center.x;
    const dz = p.z - s.center.z;
    const lx = dx * right.x + dz * right.z;
    const lz = dx * fwd.x + dz * fwd.z;

    const qx = Math.abs(lx) - s.halfWidth;
    const qz = Math.abs(lz) - s.halfDepth;
    const outDist = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
    const inDist = Math.min(Math.max(qx, qz), 0);
    return outDist + inDist - s.cornerRadius;
  }

  outwardNormal(p: Vec2, s: MagiRegionShape = this.shape): Vec2 {
    const fwd = forwardFromHeading(s.heading);
    const right = rightFromHeading(s.heading);
    const dx = p.x - s.center.x;
    const dz = p.z - s.center.z;
    const lx = dx * right.x + dz * right.z;
    const lz = dx * fwd.x + dz * fwd.z;

    const qx = Math.abs(lx) - s.halfWidth;
    const qz = Math.abs(lz) - s.halfDepth;

    let nlx = 0;
    let nlz = 0;
    if (qx > 0 || qz > 0) {
      nlx = Math.max(qx, 0) * (lx >= 0 ? 1 : -1);
      nlz = Math.max(qz, 0) * (lz >= 0 ? 1 : -1);
    } else if (qx > qz) {
      nlx = lx >= 0 ? 1 : -1;
    } else {
      nlz = lz >= 0 ? 1 : -1;
    }

    const worldN = normalizeVec2({
      x: right.x * nlx + fwd.x * nlz,
      z: right.z * nlx + fwd.z * nlz,
    });
    return lenVec2(worldN) > 0.01 ? worldN : fwd;
  }

  isEnemyIntruding(pos: Vec2, enemyRadius: number, s: MagiRegionShape = this.shape): boolean {
    return this.signedDistance(pos, s) < enemyRadius - 0.05;
  }

  /**
   * Swept continuous collision check for enemy move prevPos -> nextPos.
   * Stops at boundary and slides along tangent/outward normal; prevents tunneling.
   */
  sweptConstrainMove(
    prevPos: Vec2,
    nextPos: Vec2,
    enemyRadius: number,
    arenaHalfSize: number,
    s: MagiRegionShape = this.shape,
  ): MagiPushResult {
    const targetMargin = enemyRadius + 0.03;
    const sdPrev = this.signedDistance(prevPos, s);
    const sdNext = this.signedDistance(nextPos, s);

    if (sdPrev >= targetMargin && sdNext >= targetMargin) {
      const mid: Vec2 = { x: (prevPos.x + nextPos.x) * 0.5, z: (prevPos.z + nextPos.z) * 0.5 };
      if (this.signedDistance(mid, s) >= targetMargin) {
        return { position: nextPos, contacted: false, blockedByArena: false };
      }
    }

    let contactPos = nextPos;
    if (sdPrev >= targetMargin) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 6; i++) {
        const midT = (lo + hi) * 0.5;
        const sample: Vec2 = {
          x: prevPos.x + (nextPos.x - prevPos.x) * midT,
          z: prevPos.z + (nextPos.z - prevPos.z) * midT,
        };
        if (this.signedDistance(sample, s) >= targetMargin) lo = midT;
        else hi = midT;
      }
      const hitPos: Vec2 = {
        x: prevPos.x + (nextPos.x - prevPos.x) * lo,
        z: prevPos.z + (nextPos.z - prevPos.z) * lo,
      };
      const remX = nextPos.x - hitPos.x;
      const remZ = nextPos.z - hitPos.z;
      const n = this.outwardNormal(hitPos, s);
      const vn = remX * n.x + remZ * n.z;
      const slideX = vn < 0 ? remX - n.x * vn : remX;
      const slideZ = vn < 0 ? remZ - n.z * vn : remZ;
      contactPos = { x: hitPos.x + slideX, z: hitPos.z + slideZ };
    }

    const pushed = this.pushOutward(contactPos, enemyRadius, arenaHalfSize, s);
    this.boundaryCollisions++;
    return {
      position: pushed.position,
      contacted: true,
      blockedByArena: pushed.blockedByArena,
    };
  }

  pushOutward(
    pos: Vec2,
    enemyRadius: number,
    arenaHalfSize: number,
    s: MagiRegionShape = this.shape,
  ): MagiPushResult {
    const targetMargin = enemyRadius + 0.03;
    const sd = this.signedDistance(pos, s);
    if (sd >= targetMargin) {
      return { position: pos, contacted: false, blockedByArena: false };
    }

    const n = this.outwardNormal(pos, s);
    const pushDist = targetMargin - sd;
    const rawOut: Vec2 = {
      x: pos.x + n.x * pushDist,
      z: pos.z + n.z * pushDist,
    };
    const clamped = clampVec2Arena(rawOut, arenaHalfSize, enemyRadius + 0.4);
    const blockedByArena =
      distVec2(rawOut, clamped) > 0.15 && this.signedDistance(clamped, s) < enemyRadius - 0.05;

    return { position: clamped, contacted: true, blockedByArena };
  }

  private overlapsAnyEnemy(shape: MagiRegionShape, enemies: readonly Enemy[]): boolean {
    for (const e of enemies) {
      if (!e.isAlive) continue;
      if (this.signedDistance(e.position, shape) < e.radius + 0.03) {
        return true;
      }
    }
    return false;
  }

  private lerpShape(a: MagiRegionShape, b: MagiRegionShape, t: number): MagiRegionShape {
    // Shortest angular interpolation for heading
    let dh = (b.heading - a.heading) % (Math.PI * 2);
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    return {
      center: {
        x: a.center.x + (b.center.x - a.center.x) * t,
        z: a.center.z + (b.center.z - a.center.z) * t,
      },
      heading: a.heading + dh * t,
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
      halfDepth: a.halfDepth + (b.halfDepth - a.halfDepth) * t,
      cornerRadius: a.cornerRadius + (b.cornerRadius - a.cornerRadius) * t,
    };
  }

  /**
   * Predicts interference before committing a new boundary shape (Section 10 & T16).
   * NEVER pushes enemies due to player/ally movement; instead constrains/slides the boundary
   * to the furthest non-overlapping pose so enemies hold their ground naturally with zero intrusion.
   */
  tryUpdateShape(
    candidateShape: MagiRegionShape,
    enemies: readonly Enemy[],
    _arenaHalfSize: number,
  ): { accepted: boolean; pushedEnemyIds: string[] } {
    // Fast path: no enemy overlaps candidateShape
    if (!this.overlapsAnyEnemy(candidateShape, enemies)) {
      this.shape = candidateShape;
      return { accepted: true, pushedEnemyIds: [] };
    }

    // Binary search for the furthest non-overlapping interpolated shape without pushing any enemy
    let lo = 0;
    let hi = 1;
    let bestShape: MagiRegionShape | null = null;
    if (!this.overlapsAnyEnemy(this.shape, enemies)) {
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) * 0.5;
        const sample = this.lerpShape(this.shape, candidateShape, mid);
        if (!this.overlapsAnyEnemy(sample, enemies)) {
          lo = mid;
          bestShape = sample;
        } else {
          hi = mid;
        }
      }
    }

    // Also try lateral/axis slide from the best safe pose so strafing around enemies stays smooth
    const base = bestShape ?? this.shape;
    const slideX: MagiRegionShape = {
      ...base,
      center: { x: candidateShape.center.x, z: base.center.z },
    };
    if (!this.overlapsAnyEnemy(slideX, enemies)) {
      this.shape = slideX;
      return { accepted: false, pushedEnemyIds: [] };
    }
    const slideZ: MagiRegionShape = {
      ...base,
      center: { x: base.center.x, z: candidateShape.center.z },
    };
    if (!this.overlapsAnyEnemy(slideZ, enemies)) {
      this.shape = slideZ;
      return { accepted: false, pushedEnemyIds: [] };
    }

    if (bestShape && lo > 0.02) {
      this.shape = bestShape;
    }
    return { accepted: false, pushedEnemyIds: [] };
  }

  enforceSpawnOutside(pos: Vec2, enemyRadius: number, arenaHalfSize: number): Vec2 {
    const margin = enemyRadius + 0.9;
    const sd = this.signedDistance(pos);
    if (sd >= margin) return clampVec2Arena(pos, arenaHalfSize, enemyRadius + 0.5);
    const n = this.outwardNormal(pos);
    const pushDist = margin - sd;
    return clampVec2Arena(
      { x: pos.x + n.x * pushDist, z: pos.z + n.z * pushDist },
      arenaHalfSize,
      enemyRadius + 0.5,
    );
  }

  projectPointOutside(pos: Vec2, enemyRadius: number, arenaHalfSize: number): Vec2 {
    return this.pushOutward(pos, enemyRadius + 0.12, arenaHalfSize).position;
  }

  getOutlinePoints(segments = 32): Vec2[] {
    const s = this.shape;
    const fwd = forwardFromHeading(s.heading);
    const right = rightFromHeading(s.heading);
    const corners = [
      { cx: s.halfWidth, cz: s.halfDepth, startA: 0 },
      { cx: s.halfWidth, cz: -s.halfDepth, startA: Math.PI * 0.5 },
      { cx: -s.halfWidth, cz: -s.halfDepth, startA: Math.PI },
      { cx: -s.halfWidth, cz: s.halfDepth, startA: Math.PI * 1.5 },
    ];
    const perCorner = Math.max(4, Math.floor(segments / 4));
    const pts: Vec2[] = [];
    for (const c of corners) {
      for (let i = 0; i <= perCorner; i++) {
        const a = c.startA + (i / perCorner) * (Math.PI * 0.5);
        const lx = c.cx + Math.sin(a) * s.cornerRadius;
        const lz = c.cz + Math.cos(a) * s.cornerRadius;
        pts.push({
          x: s.center.x + right.x * lx + fwd.x * lz,
          z: s.center.z + right.z * lx + fwd.z * lz,
        });
      }
    }
    if (pts.length > 0) pts.push({ ...pts[0] });
    return pts;
  }
}
