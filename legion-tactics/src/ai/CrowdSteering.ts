import {
  clamp,
  distVec2,
  dotVec2,
  headingFromDir,
  lenVec2,
  normalizeVec2,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { FrontlineSegment } from '../legion/FrontlineSystem';
import type { ActiveBreach } from '../legion/BreachSystem';
import type { AssaultGroup } from './EnemyGroupController';
import type { EngagementSlot } from './EngagementSlotSystem';

/**
 * v0.3 Corridor-Constrained Crowd Steering (Section 6):
 *   v_desired = w_goal * slotSeek + w_cohesion * cohesion + w_sep * separation + w_align * alignment
 *   v_final   = constrainToCorridor(v_desired)
 * - Keeps non-breaching enemies on the enemy side of the frontline and within segment lateral bounds.
 * - Prevents separation forces from spilling enemies around frontline flanks.
 */
export class CrowdSteering {
  computeVelocity(
    enemy: Enemy,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    group: AssaultGroup | undefined,
    segment: FrontlineSegment | undefined,
    slot: EngagementSlot | undefined,
    breach: ActiveBreach | undefined,
    config: BalanceConfig,
  ): Vec2 {
    if (!enemy.isAlive || enemy.state === 'stagger' || enemy.state === 'windup') {
      return { x: 0, z: 0 };
    }

    const stats = config.enemies[enemy.kind];
    let maxSpeed = stats.speed;
    if (enemy.binderId) {
      const binder = units.find((u) => u.id === enemy.binderId);
      if (binder?.role === 'striker') {
        maxSpeed *= config.ringDefense.strikerAuxSlowMultiplier;
      } else {
        maxSpeed *= enemy.kind === 'small' ? config.zoc.boundSpeedMultiplier : 0.45;
      }
    }

    // 1. BehindLine: already passed through a valid Breach -> fight backline freely
    if (enemy.crowdState === 'BehindLine') {
      const target = units.find((u) => u.id === enemy.targetId) ?? units[0];
      if (!target) return { x: 0, z: 0 };
      const dist = distVec2(enemy.position, target.position) - enemy.radius - target.radius;
      if (dist <= stats.range * 0.85) {
        enemy.facing = headingFromDir(target.position.x - enemy.position.x, target.position.z - enemy.position.z);
        return { x: 0, z: 0 };
      }
      const dir = normalizeVec2({ x: target.position.x - enemy.position.x, z: target.position.z - enemy.position.z });
      enemy.facing = headingFromDir(dir.x, dir.z);
      return { x: dir.x * maxSpeed, z: dir.z * maxSpeed };
    }

    // 2. BreachTransit: move directly through the permitted Breach opening toward the backline
    if (enemy.crowdState === 'BreachTransit' && breach && segment) {
      const throughPoint: Vec2 = {
        x: breach.gapCenter.x - segment.enemyNormal.x * 2.5,
        z: breach.gapCenter.z - segment.enemyNormal.z * 2.5,
      };
      const dir = normalizeVec2({
        x: throughPoint.x - enemy.position.x,
        z: throughPoint.z - enemy.position.z,
      });
      enemy.facing = headingFromDir(dir.x, dir.z);
      return { x: dir.x * maxSpeed, z: dir.z * maxSpeed };
    }

    // 3. Approach / Reserve / Engage: steer toward assigned slot with local flock terms + corridor constraint
    // If an independent reinforcement group approaches from a different side than the segment's normal
    // (e.g., East/South reinforcement before RingDefense activates), stay on the group's own approach side!
    const isFlankReinforcement =
      group && segment && dotVec2(group.enemyNormal, segment.enemyNormal) < 0.25;

    let goalPos: Vec2;
    if (isFlankReinforcement && group && segment) {
      const standOff = 1.9 + enemy.reserveRow * config.crowdAI.reserveRowSpacing;
      goalPos = {
        x: segment.center.x + group.enemyNormal.x * standOff,
        z: segment.center.z + group.enemyNormal.z * standOff,
      };
    } else if (slot) {
      goalPos = slot.position;
    } else if (segment) {
      // Fallback waiting spot on enemy side of assigned segment
      goalPos = {
        x: segment.center.x + segment.enemyNormal.x * 4.5,
        z: segment.center.z + segment.enemyNormal.z * 4.5,
      };
    } else if (group) {
      goalPos = {
        x: group.targetFrontlineCenter.x + group.enemyNormal.x * 4.5,
        z: group.targetFrontlineCenter.z + group.enemyNormal.z * 4.5,
      };
    } else {
      return { x: 0, z: 0 };
    }

    const toGoal = { x: goalPos.x - enemy.position.x, z: goalPos.z - enemy.position.z };
    const distToGoal = Math.hypot(toGoal.x, toGoal.z);

    // If already settled in Engage or Reserve slot, stop fidgeting and face the frontline
    if (distToGoal <= 0.35) {
      if (segment) {
        enemy.facing = headingFromDir(-segment.enemyNormal.x, -segment.enemyNormal.z);
      }
      return { x: 0, z: 0 };
    }

    const slotSeek = normalizeVec2(toGoal);
    const arrivalScale = clamp(distToGoal / 1.2, 0.25, 1.0);

    // Local separation, cohesion, alignment from nearby groupmates
    let sepX = 0;
    let sepZ = 0;
    let cohX = 0;
    let cohZ = 0;
    let aliX = 0;
    let aliZ = 0;
    let neighbors = 0;

    const neighborRadius = 2.6;
    for (const other of enemies) {
      if (other.id === enemy.id || !other.isAlive || other.kind === 'large') continue;
      if (enemy.groupId && other.groupId !== enemy.groupId) continue;
      const dx = enemy.position.x - other.position.x;
      const dz = enemy.position.z - other.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.001 && d < neighborRadius) {
        neighbors++;
        cohX += other.position.x;
        cohZ += other.position.z;
        aliX += other.velocity.x;
        aliZ += other.velocity.z;
        const minSep = enemy.radius + other.radius + 0.5;
        if (d < minSep) {
          const push = (minSep - d) / minSep;
          sepX += (dx / d) * push;
          sepZ += (dz / d) * push;
        }
      }
    }

    let cohDir: Vec2 = { x: 0, z: 0 };
    let aliDir: Vec2 = { x: 0, z: 0 };
    if (neighbors > 0) {
      cohDir = normalizeVec2({
        x: cohX / neighbors - enemy.position.x,
        z: cohZ / neighbors - enemy.position.z,
      });
      aliDir = normalizeVec2({ x: aliX / neighbors, z: aliZ / neighbors });
    }

    // Weighted blend (slotSeek dominates so units commit cleanly to their reserved slot)
    let vx = slotSeek.x * 1.4 * arrivalScale + cohDir.x * 0.12 + sepX * 0.65 + aliDir.x * 0.12;
    let vz = slotSeek.z * 1.4 * arrivalScale + cohDir.z * 0.12 + sepZ * 0.65 + aliDir.z * 0.12;

    const vLen = Math.hypot(vx, vz);
    if (vLen > 0.01) {
      const speed = Math.min(maxSpeed, vLen * maxSpeed);
      vx = (vx / vLen) * speed;
      vz = (vz / vLen) * speed;
    } else {
      return { x: 0, z: 0 };
    }

    // Constrain desired velocity to approach corridor (no flanking around ends, no unauthorized crossing)
    const finalVel = this.constrainVelocityToCorridor(
      { x: vx, z: vz },
      enemy,
      group,
      segment,
      maxSpeed,
      config,
    );

    if (lenVec2(finalVel) > 0.08) {
      enemy.facing = headingFromDir(finalVel.x, finalVel.z);
    } else if (segment) {
      enemy.facing = headingFromDir(-segment.enemyNormal.x, -segment.enemyNormal.z);
    }
    return finalVel;
  }

  /**
   * Constrains velocity to stay inside the group's approach corridor and on the enemy side of the frontline.
   */
  private constrainVelocityToCorridor(
    vel: Vec2,
    enemy: Enemy,
    group: AssaultGroup | undefined,
    segment: FrontlineSegment | undefined,
    maxSpeed: number,
    config: BalanceConfig,
  ): Vec2 {
    if (!group) return vel;

    const n = group.enemyNormal;
    const t = group.tangent;
    const refCenter = segment ? segment.center : group.targetFrontlineCenter;
    const rel = { x: enemy.position.x - group.targetFrontlineCenter.x, z: enemy.position.z - group.targetFrontlineCenter.z };
    const lat = dotVec2(rel, t);
    const maxLat = Math.max(1.8, group.corridorHalfWidth + config.crowdAI.corridorMargin - enemy.radius);

    const relSeg = { x: enemy.position.x - refCenter.x, z: enemy.position.z - refCenter.z };
    const normalDist = dotVec2(relSeg, n);

    let vNorm = dotVec2(vel, n);
    let vTan = dotVec2(vel, t);

    // 1. Prevent spilling past corridor lateral edges (flank bypass suppression)
    if (lat > maxLat && vTan > 0) {
      vTan = -Math.min(maxSpeed * 0.5, (lat - maxLat) * 2.0);
    } else if (lat < -maxLat && vTan < 0) {
      vTan = Math.min(maxSpeed * 0.5, (-maxLat - lat) * 2.0);
    } else if (Math.abs(lat) > maxLat - 0.6 && Math.sign(vTan) === Math.sign(lat)) {
      // Dampen lateral velocity near corridor wall
      vTan *= 0.25;
    }

    // 2. Prevent unauthorized crossing past the frontline plane (enemyNormal < minStandoff)
    const minStandoff = 1.15 + enemy.radius * 0.5;
    if (normalDist < minStandoff && vNorm < 0) {
      vNorm = 0;
    }

    // 3. Arena-edge waiting: if Reserve enemy is near arena boundary, slow down rather than flank
    const limit = config.arenaHalfSize - enemy.radius - 1.2;
    if (Math.abs(enemy.position.x) > limit || Math.abs(enemy.position.z) > limit) {
      vTan *= 0.2;
    }

    return {
      x: n.x * vNorm + t.x * vTan,
      z: n.z * vNorm + t.z * vTan,
    };
  }

  /**
   * Post-collision position constraint (Section 6): ensures separation pushout never shoves
   * a non-breaching enemy across the frontline or outside the approach corridor (no teleportation, smooth clamp).
   */
  constrainPostCollisionPosition(
    enemy: Enemy,
    group: AssaultGroup | undefined,
    segment: FrontlineSegment | undefined,
    config: BalanceConfig,
  ): void {
    if (
      !enemy.isAlive ||
      enemy.kind === 'large' ||
      enemy.crowdState === 'BreachTransit' ||
      enemy.crowdState === 'BehindLine' ||
      !group
    ) {
      return;
    }

    const n = group.enemyNormal;
    const t = group.tangent;
    const refCenter = segment ? segment.center : group.targetFrontlineCenter;

    // Gentle clamp against crossing frontline plane
    const relSeg = { x: enemy.position.x - refCenter.x, z: enemy.position.z - refCenter.z };
    const normalDist = dotVec2(relSeg, n);
    const minStandoff = 1.05 + enemy.radius * 0.4;
    if (normalDist < minStandoff) {
      const push = Math.min(0.35, minStandoff - normalDist);
      enemy.position.x += n.x * push;
      enemy.position.z += n.z * push;
    }

    // Gentle clamp against lateral spill outside corridor
    const relGrp = { x: enemy.position.x - group.targetFrontlineCenter.x, z: enemy.position.z - group.targetFrontlineCenter.z };
    const lat = dotVec2(relGrp, t);
    const maxLat = Math.max(1.8, group.corridorHalfWidth + config.crowdAI.corridorMargin - enemy.radius);
    if (Math.abs(lat) > maxLat) {
      const pull = Math.min(0.35, Math.abs(lat) - maxLat) * Math.sign(lat);
      enemy.position.x -= t.x * pull;
      enemy.position.z -= t.z * pull;
    }
  }
}
