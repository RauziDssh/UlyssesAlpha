import { distVec2, type Vec2 } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { FrontlineSegment } from './FrontlineSystem';

export interface ActiveBreach {
  segmentId: string;
  gapCenter: Vec2;
  gapWidth: number;
  openedTick: number;
  maxPermitted: number;
  permittedEnemyIds: Set<string>;
}

/**
 * v0.3 Local Breach System (Section 7):
 * - Opens explicit Breach permits per segment ONLY when:
 *   (A) smoothedRho >= 1.4 for 0.75s AND actual bind overflow or passable gap exists, OR
 *   (B) actual ZOC gap >= enemy diameter persists for 0.5s.
 * - Limits simultaneous transiting enemies per breach (default 2).
 * - When gap closes for 1.0s, stops issuing new permits and returns un-transited enemies to Reserve,
 *   while leaving already BehindLine enemies behind the line (never teleporting them out).
 */
export class BreachSystem {
  private rhoOverloadTimers = new Map<string, number>();
  private gapOpenTimers = new Map<string, number>();
  private gapClosedTimers = new Map<string, number>();
  private activeBreaches = new Map<string, ActiveBreach>();

  totalPermitsIssued = 0;

  getActiveBreaches(): readonly ActiveBreach[] {
    return [...this.activeBreaches.values()];
  }

  getBreachForSegment(segmentId: string): ActiveBreach | undefined {
    return this.activeBreaches.get(segmentId);
  }

  update(
    tick: number,
    dt: number,
    segments: readonly FrontlineSegment[],
    enemies: readonly Enemy[],
    config: BalanceConfig,
  ): void {
    // v0.4 Section 5: When MagiRegion intrusion prohibition is active, BreachTransit/BehindLine is abolished
    if (!config.crowdAI.enabled || !config.crowdAI.breachEnabled || (config.v04.enabled && config.v04.magiRegionEnabled)) {
      this.activeBreaches.clear();
      return;
    }

    const enemyMap = new Map(enemies.map((e) => [e.id, e]));
    const segIds = new Set(segments.map((s) => s.id));

    // Clean up breaches for segments that no longer exist
    for (const segId of this.activeBreaches.keys()) {
      if (!segIds.has(segId)) {
        this.closeBreach(segId, enemyMap);
      }
    }

    for (const seg of segments) {
      const hasOverflow = seg.usedCapacity >= seg.capacity && seg.capacity > 0;
      const condAMet =
        seg.smoothedRho >= config.zoc.rhoRetreatMax && (seg.hasPassableGap || hasOverflow);
      const condBMet = seg.hasPassableGap;

      // Update condition timers (capped at threshold so closing hysteresis is strictly breachCloseHoldSec)
      const prevRhoT = this.rhoOverloadTimers.get(seg.id) ?? 0;
      this.rhoOverloadTimers.set(
        seg.id,
        condAMet ? Math.min(config.crowdAI.breachRhoHoldSec, prevRhoT + dt) : 0,
      );

      const prevGapT = this.gapOpenTimers.get(seg.id) ?? 0;
      this.gapOpenTimers.set(
        seg.id,
        condBMet ? Math.min(config.crowdAI.breachGapHoldSec, prevGapT + dt) : 0,
      );

      const shouldOpen =
        (this.rhoOverloadTimers.get(seg.id) ?? 0) >= config.crowdAI.breachRhoHoldSec ||
        (this.gapOpenTimers.get(seg.id) ?? 0) >= config.crowdAI.breachGapHoldSec;

      let breach = this.activeBreaches.get(seg.id);

      if (shouldOpen) {
        this.gapClosedTimers.set(seg.id, 0);
        if (!breach) {
          breach = {
            segmentId: seg.id,
            gapCenter: { ...seg.gapCenter },
            gapWidth: Math.max(seg.gapWidth, 1.2),
            openedTick: tick,
            maxPermitted: config.crowdAI.breachMaxSimultaneous,
            permittedEnemyIds: new Set(),
          };
          this.activeBreaches.set(seg.id, breach);
        } else {
          breach.gapCenter = { ...seg.gapCenter };
          breach.gapWidth = Math.max(seg.gapWidth, 1.2);
        }

        // Prune dead or already-BehindLine enemies from permitted set
        for (const eid of [...breach.permittedEnemyIds]) {
          const e = enemyMap.get(eid);
          if (!e || !e.isAlive || e.crowdState === 'BehindLine') {
            breach.permittedEnemyIds.delete(eid);
          }
        }

        // Issue permits up to maxPermitted to closest Reserve/Engage enemies assigned to THIS segment
        if (breach.permittedEnemyIds.size < breach.maxPermitted) {
          const candidates = enemies
            .filter(
              (e) =>
                e.isAlive &&
                e.kind !== 'large' &&
                e.assignedSegmentId === seg.id &&
                (e.crowdState === 'Reserve' || e.crowdState === 'Engage') &&
                !breach!.permittedEnemyIds.has(e.id) &&
                e.radius * 2 <= breach!.gapWidth + 0.4,
            )
            .sort((a, b) => distVec2(a.position, breach!.gapCenter) - distVec2(b.position, breach!.gapCenter));

          for (const cand of candidates) {
            if (breach.permittedEnemyIds.size >= breach.maxPermitted) break;
            breach.permittedEnemyIds.add(cand.id);
            cand.crowdState = 'BreachTransit';
            cand.breachSegmentId = seg.id;
            cand.assignedSlotId = null;
            this.totalPermitsIssued += 1;
          }
        }
      } else if (breach) {
        // Gap / overload closed -> wait breachCloseHoldSec (1.0s) then revoke un-transited permits
        const closedT = (this.gapClosedTimers.get(seg.id) ?? 0) + dt;
        this.gapClosedTimers.set(seg.id, closedT);
        if (closedT >= config.crowdAI.breachCloseHoldSec) {
          this.closeBreach(seg.id, enemyMap);
        }
      }
    }

    // Check if any BreachTransit enemy has crossed behind its target segment -> transition to BehindLine
    for (const e of enemies) {
      if (!e.isAlive || e.crowdState !== 'BreachTransit') continue;
      const seg = segments.find((s) => s.id === e.breachSegmentId);
      if (!seg) {
        e.crowdState = 'Reserve';
        e.breachSegmentId = null;
        continue;
      }
      // Signed distance along enemyNormal (negative = behind the frontline)
      const signed =
        (e.position.x - seg.center.x) * seg.enemyNormal.x +
        (e.position.z - seg.center.z) * seg.enemyNormal.z;
      if (signed < -1.8) {
        e.crowdState = 'BehindLine';
        const breach = this.activeBreaches.get(seg.id);
        breach?.permittedEnemyIds.delete(e.id);
        e.breachSegmentId = null;
      }
    }
  }

  private closeBreach(segmentId: string, enemyMap: Map<string, Enemy>): void {
    const breach = this.activeBreaches.get(segmentId);
    if (!breach) return;
    // Un-transited enemies return to Reserve; already BehindLine enemies stay behind the line!
    for (const eid of breach.permittedEnemyIds) {
      const e = enemyMap.get(eid);
      if (e && e.isAlive && e.crowdState === 'BreachTransit') {
        e.crowdState = 'Reserve';
        e.breachSegmentId = null;
      }
    }
    this.activeBreaches.delete(segmentId);
    this.gapClosedTimers.delete(segmentId);
  }
}
