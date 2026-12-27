import { distVec2, dotVec2, forwardFromHeading, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';

/**
 * Selects target among up to 5 living enemies using explicit lock-on, sightline, and distance (Section 6.1).
 * Maintains explicit lock unless enemy dies or leaves max range; never forces camera inversion.
 */
export class TargetSelector {
  lockedEnemyId: string | null = null;
  targetWeakPoint = false;

  reset(): void {
    this.lockedEnemyId = null;
    this.targetWeakPoint = false;
  }

  getLockedEnemy(enemies: readonly Enemy[], origin: Vec2, maxLockRange = 28): Enemy | null {
    if (!this.lockedEnemyId) return null;
    const found = enemies.find((e) => e.id === this.lockedEnemyId && e.isAlive);
    if (!found || distVec2(origin, found.position) > maxLockRange) {
      this.lockedEnemyId = null;
      this.targetWeakPoint = false;
      return null;
    }
    return found;
  }

  /** Cycles lock-on to next living enemy in stable ID order (or acquires best target if unlocked) */
  cycleLock(enemies: readonly Enemy[], origin: Vec2, facing: number): Enemy | null {
    const alive = enemies.filter((e) => e.isAlive).sort((a, b) => a.id.localeCompare(b.id));
    if (alive.length === 0) {
      this.lockedEnemyId = null;
      this.targetWeakPoint = false;
      return null;
    }

    if (!this.lockedEnemyId) {
      const best = this.selectBest(alive, origin, facing);
      this.lockedEnemyId = best ? best.id : alive[0].id;
      this.targetWeakPoint = false;
      return best ?? alive[0];
    }

    const curIdx = alive.findIndex((e) => e.id === this.lockedEnemyId);
    const next = alive[(curIdx + 1) % alive.length];
    this.lockedEnemyId = next.id;
    this.targetWeakPoint = false;
    return next;
  }

  clearLock(): void {
    this.lockedEnemyId = null;
    this.targetWeakPoint = false;
  }

  selectTarget(enemies: readonly Enemy[], origin: Vec2, facing: number): Enemy | null {
    const locked = this.getLockedEnemy(enemies, origin);
    if (locked) return locked;
    return this.selectBest(enemies, origin, facing);
  }

  selectBest(enemies: readonly Enemy[], origin: Vec2, facing: number): Enemy | null {
    const alive = enemies.filter((e) => e.isAlive);
    if (alive.length === 0) return null;

    const fwd = forwardFromHeading(facing);
    let best: Enemy | null = null;
    let bestScore = -Infinity;

    for (const e of alive) {
      const d = distVec2(origin, e.position);
      const dir = normalizeVec2({ x: e.position.x - origin.x, z: e.position.z - origin.z });
      const align = dotVec2(fwd, dir); // [-1, 1]
      const distScore = 1 / (1 + d * 0.15);
      const score = distScore * 2.0 + (align + 1) * 0.5;
      if (score > bestScore || (score === bestScore && best && e.id < best.id)) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }
}
