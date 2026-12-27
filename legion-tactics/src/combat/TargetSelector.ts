import {
  angleDiff,
  distVec2,
  forwardFromHeading,
  headingFromDir,
  rightFromHeading,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';

export class TargetSelector {
  /**
   * Selects the closest living enemy near the aim world position within aimSnapRadius.
   * If none within snap radius, returns null (misfire will be reported on combo input).
   */
  selectAimTarget(
    aimWorldPos: Vec2,
    enemies: readonly Enemy[],
    config: BalanceConfig,
  ): Enemy | null {
    let best: Enemy | null = null;
    let bestDist = config.input.aimSnapRadius;

    for (const e of enemies) {
      if (!e.isAlive) continue;
      const d = distVec2(aimWorldPos, e.position) - e.radius;
      if (d <= bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  /**
   * Checks whether a world position (with entity radius) is inside an AttackInstance's geometry.
   */
  isPointInAttack(pos: Vec2, entityRadius: number, atk: AttackInstance): boolean {
    switch (atk.shape) {
      case 'point': {
        return distVec2(pos, atk.targetPos) <= Math.max(atk.radius, 1.0) + entityRadius;
      }
      case 'circle': {
        return distVec2(pos, atk.targetPos) <= atk.radius + entityRadius;
      }
      case 'cone': {
        const d = distVec2(pos, atk.origin);
        if (d > atk.radius + entityRadius) return false;
        if (d < 0.5) return true;
        const angleToPos = headingFromDir(pos.x - atk.origin.x, pos.z - atk.origin.z);
        return Math.abs(angleDiff(atk.heading, angleToPos)) <= atk.arcRad * 0.5 + 0.1;
      }
      case 'rect': {
        const fwd = forwardFromHeading(atk.heading);
        const right = rightFromHeading(atk.heading);
        const dx = pos.x - atk.origin.x;
        const dz = pos.z - atk.origin.z;
        const along = dx * fwd.x + dz * fwd.z;
        const across = Math.abs(dx * right.x + dz * right.z);
        return (
          along >= -entityRadius &&
          along <= atk.length + entityRadius &&
          across <= atk.width * 0.5 + entityRadius
        );
      }
    }
  }
}
