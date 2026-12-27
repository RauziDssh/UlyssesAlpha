import {
  clamp,
  clampVec2Arena,
  distVec2,
  dotVec2,
  forwardFromHeading,
  lenVec2,
  normalizeVec2,
  rightFromHeading,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';

export interface MagiRegionShape {
  kind: 'rounded_box' | 'circle';
  center: Vec2;
  heading: number;
  /** Half-extents of the inner core box (before cornerRadius) for rounded_box */
  halfWidth: number;
  halfDepth: number;
  cornerRadius: number;
  /** Total outer radius for circle (RingDefense) */
  circleRadius: number;
}

export interface MagiPushResult {
  position: Vec2;
  contacted: boolean;
  blockedByArena: boolean;
}

/**
 * v0.4 Magi High-Density Region (Section 5):
 * - Forms a rounded oriented box (Normal) or circle (RingDefense) around the stable formation core.
 * - Strictly forbids enemy intrusion (small, medium, AND large) via expanded signed distance >= enemyRadius.
 * - Swept boundary crossing stops high-speed movement/charges and slides along tangent/outward normal.
 * - Dynamic boundary updates predict collisions and push enemies outward or clamp squad advance (zero swallowing, zero teleport).
 * - Does NOT block enemy melee/ranged/AoE attacks or ally movement/attacks.
 */
export class MagiRegion {
  shape: MagiRegionShape = {
    kind: 'rounded_box',
    center: { x: 0, z: 14 },
    heading: 0,
    halfWidth: 4.6,
    halfDepth: 3.0,
    cornerRadius: 1.6,
    circleRadius: 4.9,
  };

  boundaryCollisions = 0;
  intrusionCount = 0;

  /**
   * Computes candidate MagiRegion shape from the stable formation reference frame.
   * Front edge aligns near the frontline Anchor slots (forward ~ +3.6m) so enemy melee can reach Anchors/Leader.
   */
  computeCandidateShape(
    legionAnchor: Vec2,
    heading: number,
    isRingDefense: boolean,
    config: BalanceConfig,
  ): MagiRegionShape {
    const cfg = config.v04;
    if (isRingDefense) {
      return {
        kind: 'circle',
        center: { x: legionAnchor.x, z: legionAnchor.z },
        heading,
        halfWidth: 0,
        halfDepth: 0,
        cornerRadius: 0,
        circleRadius: cfg.magiRingRadius,
      };
    }

    const fwd = forwardFromHeading(heading);
    // Offset slightly back from anchor so front edge sits at ~ +3.4m (just behind Anchor contact line at +4.0m)
    // and back edge protects Shooters at -5.0m (center at -0.8m, halfDepth 4.2m -> spans [-5.0m, +3.4m])
    const centerOffset = -0.8;
    const center: Vec2 = {
      x: legionAnchor.x + fwd.x * centerOffset,
      z: legionAnchor.z + fwd.z * centerOffset,
    };
    const r = cfg.magiCornerRadius;
    return {
      kind: 'rounded_box',
      center,
      heading,
      halfWidth: Math.max(0.5, cfg.magiHalfWidthNormal - r),
      halfDepth: Math.max(0.5, cfg.magiHalfDepthNormal - r),
      cornerRadius: r,
      circleRadius: cfg.magiRingRadius,
    };
  }

  /**
   * Signed distance from point p to the MagiRegion boundary (negative = inside, 0 = on edge, positive = outside).
   */
  signedDistance(p: Vec2, s: MagiRegionShape = this.shape): number {
    if (s.kind === 'circle') {
      return distVec2(p, s.center) - s.circleRadius;
    }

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

  /**
   * Outward unit normal at point p relative to the MagiRegion boundary.
   */
  outwardNormal(p: Vec2, s: MagiRegionShape = this.shape): Vec2 {
    if (s.kind === 'circle') {
      const n = normalizeVec2({ x: p.x - s.center.x, z: p.z - s.center.z });
      return lenVec2(n) > 0.01 ? n : forwardFromHeading(s.heading);
    }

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

  /**
   * True if an enemy center with enemyRadius is strictly inside the expanded boundary.
   */
  isEnemyIntruding(pos: Vec2, enemyRadius: number, s: MagiRegionShape = this.shape): boolean {
    return this.signedDistance(pos, s) < enemyRadius - 0.05;
  }

  /**
   * Swept boundary constraint for enemy movement prevPos -> nextPos.
   * Stops at boundary and slides only along tangent or outward normal (prevents tunneling).
   */
  sweptConstrainMove(
    prevPos: Vec2,
    nextPos: Vec2,
    enemyRadius: number,
    arenaHalfSize: number,
    s: MagiRegionShape = this.shape,
  ): MagiPushResult {
    const targetMargin = enemyRadius + 0.02;
    const sdNext = this.signedDistance(nextPos, s);
    const sdPrev = this.signedDistance(prevPos, s);

    // Fast path: both endpoints well outside and midpoint outside
    if (sdPrev >= targetMargin && sdNext >= targetMargin) {
      const mid: Vec2 = { x: (prevPos.x + nextPos.x) * 0.5, z: (prevPos.z + nextPos.z) * 0.5 };
      if (this.signedDistance(mid, s) >= targetMargin) {
        return { position: nextPos, contacted: false, blockedByArena: false };
      }
    }

    // Boundary contact or swept crossing: find contact point via binary search if prevPos was outside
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
        if (this.signedDistance(sample, s) >= targetMargin) {
          lo = midT;
        } else {
          hi = midT;
        }
      }
      const hitPos: Vec2 = {
        x: prevPos.x + (nextPos.x - prevPos.x) * lo,
        z: prevPos.z + (nextPos.z - prevPos.z) * lo,
      };
      // Project remaining displacement onto tangent / outward normal
      const remX = nextPos.x - hitPos.x;
      const remZ = nextPos.z - hitPos.z;
      const n = this.outwardNormal(hitPos, s);
      const vn = remX * n.x + remZ * n.z;
      const slideX = vn < 0 ? remX - n.x * vn : remX;
      const slideZ = vn < 0 ? remZ - n.z * vn : remZ;
      contactPos = { x: hitPos.x + slideX, z: hitPos.z + slideZ };
    }

    const pushed = this.pushOutward(contactPos, enemyRadius, arenaHalfSize, s);
    return {
      position: pushed.position,
      contacted: true,
      blockedByArena: pushed.blockedByArena,
    };
  }

  /**
   * Pushes a position cleanly to the exterior of the expanded Magi boundary (signedDistance >= enemyRadius + 0.02).
   */
  pushOutward(
    pos: Vec2,
    enemyRadius: number,
    arenaHalfSize: number,
    s: MagiRegionShape = this.shape,
  ): MagiPushResult {
    const targetMargin = enemyRadius + 0.02;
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
    const clamped = clampVec2Arena(rawOut, arenaHalfSize, enemyRadius + 0.5);
    const blockedByArena =
      distVec2(rawOut, clamped) > 0.15 && this.signedDistance(clamped, s) < enemyRadius - 0.05;

    return {
      position: clamped,
      contacted: true,
      blockedByArena,
    };
  }

  /**
   * Dynamic boundary update (Section 5 & T09):
   * Predicts whether advancing the boundary to candidateShape would swallow any living enemy.
   * - If all overlapping enemies can be pushed smoothly outward (no arena trap), pushes them and commits candidateShape.
   * - If any enemy would be trapped against the arena wall, keeps previous shape and returns accepted=false
   *   so the caller clamps the squad's forward advance instead of swallowing or teleporting enemies!
   */
  tryUpdateShape(
    candidateShape: MagiRegionShape,
    enemies: readonly Enemy[],
    arenaHalfSize: number,
  ): { accepted: boolean; pushedEnemyIds: string[] } {
    const pushes: Array<{ enemy: Enemy; newPos: Vec2 }> = [];

    for (const e of enemies) {
      if (!e.isAlive) continue;
      const sd = this.signedDistance(e.position, candidateShape);
      if (sd < e.radius + 0.02) {
        const res = this.pushOutward(e.position, e.radius, arenaHalfSize, candidateShape);
        // Never allow large teleport jumps (> 2.5m in 1 tick) or arena-trapped swallowing
        if (res.blockedByArena || distVec2(e.position, res.position) > 2.5) {
          return { accepted: false, pushedEnemyIds: [] };
        }
        pushes.push({ enemy: e, newPos: res.position });
      }
    }

    this.shape = candidateShape;
    const pushedEnemyIds: string[] = [];
    for (const p of pushes) {
      p.enemy.position.x = p.newPos.x;
      p.enemy.position.z = p.newPos.z;
      pushedEnemyIds.push(p.enemy.id);
    }
    return { accepted: true, pushedEnemyIds };
  }

  /**
   * Ensures a newly spawned enemy never spawns inside the MagiRegion.
   */
  enforceSpawnOutside(pos: Vec2, enemyRadius: number, arenaHalfSize: number): Vec2 {
    const margin = enemyRadius + 0.8;
    if (this.signedDistance(pos) >= margin) return pos;
    const n = this.outwardNormal(pos);
    const pushDist = margin - this.signedDistance(pos);
    return clampVec2Arena(
      { x: pos.x + n.x * pushDist, z: pos.z + n.z * pushDist },
      arenaHalfSize,
      enemyRadius + 0.6,
    );
  }

  /**
   * Returns outline sample points in world XZ for 3D rendering of the MagiRegion perimeter.
   */
  getOutlinePoints(segments = 36): Vec2[] {
    const s = this.shape;
    const pts: Vec2[] = [];
    if (s.kind === 'circle') {
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        pts.push({
          x: s.center.x + Math.sin(a) * s.circleRadius,
          z: s.center.z - Math.cos(a) * s.circleRadius,
        });
      }
      return pts;
    }

    const fwd = forwardFromHeading(s.heading);
    const right = rightFromHeading(s.heading);
    const corners: Array<{ cx: number; cz: number; startA: number }> = [
      { cx: s.halfWidth, cz: s.halfDepth, startA: 0 },
      { cx: s.halfWidth, cz: -s.halfDepth, startA: Math.PI * 0.5 },
      { cx: -s.halfWidth, cz: -s.halfDepth, startA: Math.PI },
      { cx: -s.halfWidth, cz: s.halfDepth, startA: Math.PI * 1.5 },
    ];
    const perCorner = Math.max(4, Math.floor(segments / 4));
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

  /** Helper: places a slot point just outside the MagiRegion along enemyNormal */
  projectPointOutside(pos: Vec2, enemyRadius: number, arenaHalfSize: number): Vec2 {
    const res = this.pushOutward(pos, enemyRadius + 0.15, arenaHalfSize);
    return res.position;
  }
}

// Keep unused clamp/dotVec2 import clean if needed
export { clamp, dotVec2 };
