import { distVec2, type Vec2 } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';

export interface EncirclementSnapshot {
  /** Threat weight per angular sector (0..sectorCount-1) */
  sectorWeights: number[];
  /** Number of sectors exceeding minSectorThreatWeight */
  activeSectorCount: number;
  /** True if threats span > 180 degrees (cannot fit inside a single half-plane) */
  spansBeyondHalfPlane: boolean;
  /** Raw encirclement condition this tick (before hysteresis) */
  rawEncircled: boolean;
  /** Confirmed encircled state after hysteresis */
  isEncircled: boolean;
  /** Accumulated time meeting enter condition */
  enterTimer: number;
  /** Accumulated time meeting exit condition */
  exitTimer: number;
}

/**
 * Classifies threats within threatRadius into 8 angular sectors around the Legion anchor
 * and applies enter/exit hysteresis (0.75s enter / 2.0s exit) to prevent oscillation.
 */
export class EncirclementDetector {
  private isEncircled = false;
  private enterTimer = 0;
  private exitTimer = 0;
  private lastSnapshot: EncirclementSnapshot;

  constructor(sectorCount = 8) {
    this.lastSnapshot = {
      sectorWeights: new Array(sectorCount).fill(0),
      activeSectorCount: 0,
      spansBeyondHalfPlane: false,
      rawEncircled: false,
      isEncircled: false,
      enterTimer: 0,
      exitTimer: 0,
    };
  }

  update(
    anchor: Vec2,
    enemies: readonly Enemy[],
    config: BalanceConfig,
    dt: number,
  ): EncirclementSnapshot {
    const cfg = config.encirclement;
    const N = cfg.sectorCount;
    const weights = new Array<number>(N).fill(0);

    for (const e of enemies) {
      if (!e.isAlive) continue;
      const d = distVec2(anchor, e.position) - e.radius;
      if (d > cfg.threatRadius) continue;

      // Angle in [0, 2*PI) from anchor to enemy
      const dx = e.position.x - anchor.x;
      const dz = e.position.z - anchor.z;
      let angle = Math.atan2(dx, -dz); // 0 = North (-Z), clockwise
      if (angle < 0) angle += Math.PI * 2;
      const sector = Math.min(N - 1, Math.floor((angle / (Math.PI * 2)) * N));

      // Weight combines distance proximity and enemy pressure
      const distFactor = Math.max(0.25, 1 - Math.max(0, d) / cfg.threatRadius);
      const pressureFactor = Math.max(0.5, e.pressure / 20);
      weights[sector] += distFactor * pressureFactor;
    }

    const activeIndices: number[] = [];
    for (let i = 0; i < N; i++) {
      if (weights[i] >= cfg.minSectorThreatWeight) {
        activeIndices.push(i);
      }
    }

    const spansBeyondHalfPlane = this.checkSpansBeyondHalfPlane(activeIndices, N);
    const rawEncircled =
      activeIndices.length >= cfg.minThreatSectors && spansBeyondHalfPlane;

    if (!this.isEncircled) {
      if (rawEncircled) {
        this.enterTimer += dt;
        this.exitTimer = 0;
        if (this.enterTimer >= cfg.enterHoldSec) {
          this.isEncircled = true;
          this.enterTimer = cfg.enterHoldSec;
        }
      } else {
        this.enterTimer = Math.max(0, this.enterTimer - dt * 1.5);
      }
    } else {
      if (!rawEncircled) {
        this.exitTimer += dt;
        if (this.exitTimer >= cfg.exitHoldSec) {
          this.isEncircled = false;
          this.exitTimer = 0;
          this.enterTimer = 0;
        }
      } else {
        this.exitTimer = 0;
      }
    }

    this.lastSnapshot = {
      sectorWeights: weights,
      activeSectorCount: activeIndices.length,
      spansBeyondHalfPlane,
      rawEncircled,
      isEncircled: this.isEncircled,
      enterTimer: this.enterTimer,
      exitTimer: this.exitTimer,
    };
    return this.lastSnapshot;
  }

  getSnapshot(): EncirclementSnapshot {
    return this.lastSnapshot;
  }

  /**
   * True iff active sectors cannot all fit inside a single 180-degree half-plane.
   * For N=8 sectors (45 deg each), fitting in a 180-deg half-plane means at most 4 consecutive
   * sectors are spanned, i.e., there exists an empty gap of at least N/2 sectors between consecutive active sectors.
   */
  private checkSpansBeyondHalfPlane(activeIndices: readonly number[], N: number): boolean {
    if (activeIndices.length < 2) return false;
    let maxGap = 0;
    for (let i = 0; i < activeIndices.length; i++) {
      const cur = activeIndices[i];
      const next = activeIndices[(i + 1) % activeIndices.length];
      const gap = (next - cur + N) % N;
      if (gap > maxGap) maxGap = gap;
    }
    // If maxGap > N / 2 (strictly > 4 for N=8), all active sectors lie within < 180 degrees.
    // If maxGap === N / 2 (gap of 4 -> span of 4 sectors = 180 degrees boundary), treat as half-plane.
    return maxGap < N / 2;
  }
}
