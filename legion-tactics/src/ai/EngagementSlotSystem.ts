import { clampVec2Arena, distVec2, type Vec2 } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Enemy } from '../entities/Enemy';
import type { FrontlineSegment } from '../legion/FrontlineSystem';
import type { MagiRegion } from '../legion/MagiRegion';
import type { AssaultGroup } from './EnemyGroupController';

export interface EngagementSlot {
  id: string;
  segmentId: string;
  kind: 'engage' | 'reserve';
  row: number;
  col: number;
  position: Vec2;
  reservedByEnemyId: string | null;
  capacityCost: number;
}

/**
 * v0.3 Engagement & Reserve Slot Ledger (Sections 3 & 4):
 * - Shared atomic reservation ledger across all groups targeting the same segment.
 * - 1 slot = 1 enemy; small consumes 1 capacity, medium consumes 2 capacity.
 * - Updates assignments at 5Hz (minimum 1.0s hold) and immediately promotes Reserve front-row on death.
 * - Tracks moving frontline coordinates while keeping stable slot IDs.
 */
export class EngagementSlotSystem {
  private slots = new Map<string, EngagementSlot>();
  private enemyToSlot = new Map<string, string>();
  private vacatedTicks = new Map<string, number>();

  reservationConflicts = 0;
  refillTimeSamplesSec: number[] = [];

  getSlots(): readonly EngagementSlot[] {
    return [...this.slots.values()];
  }

  getSlotForEnemy(enemyId: string): EngagementSlot | undefined {
    const slotId = this.enemyToSlot.get(enemyId);
    return slotId ? this.slots.get(slotId) : undefined;
  }

  /**
   * Releases an enemy's slot immediately (called on death, breach transit, or invalidation).
   */
  releaseEnemySlot(tick: number, enemyId: string): void {
    const slotId = this.enemyToSlot.get(enemyId);
    if (!slotId) return;
    const slot = this.slots.get(slotId);
    if (slot && slot.reservedByEnemyId === enemyId) {
      slot.reservedByEnemyId = null;
      slot.capacityCost = 0;
      if (slot.kind === 'engage') {
        this.vacatedTicks.set(slot.segmentId, tick);
      }
    }
    this.enemyToSlot.delete(enemyId);
  }

  /**
   * Synchronizes slot world coordinates every tick and runs 5Hz assignment + immediate vacancy promotion.
   */
  update(
    tick: number,
    dt: number,
    segments: readonly FrontlineSegment[],
    groups: readonly AssaultGroup[],
    enemies: readonly Enemy[],
    config: BalanceConfig,
    magiRegion?: MagiRegion,
  ): void {
    const enemyMap = new Map(enemies.map((e) => [e.id, e]));
    const segMap = new Map(segments.map((s) => [s.id, s]));

    // 1. Prune invalid/dead/breaching reservations immediately (zero slot leaks)
    for (const [eid, sid] of [...this.enemyToSlot.entries()]) {
      const e = enemyMap.get(eid);
      if (
        !e ||
        !e.isAlive ||
        e.kind === 'large' ||
        e.crowdState === 'BreachTransit' ||
        e.crowdState === 'BehindLine'
      ) {
        this.releaseEnemySlot(tick, eid);
      } else {
        e.slotHoldTimer = Math.max(0, e.slotHoldTimer - dt);
        const slot = this.slots.get(sid);
        if (!slot || !segMap.has(slot.segmentId)) {
          this.releaseEnemySlot(tick, eid);
          e.assignedSlotId = null;
        }
      }
    }

    // 2. Rebuild / update slot world positions for every active segment (preserving stable IDs & reservations)
    const activeSlotIds = new Set<string>();
    const engageColsPerSeg = Math.max(1, config.zoc.smallBindCapacity); // 3 direct engage slots per Anchor
    const reserveRows = 6;

    for (const seg of segments) {
      const colOffsets = this.computeColumnOffsets(engageColsPerSeg, config.crowdAI.engageSlotSpacing, seg.width);

      // Direct engage row (row = 0)
      for (let col = 0; col < engageColsPerSeg; col++) {
        const id = `${seg.id}_E_${col}`;
        activeSlotIds.add(id);
        const standOff = 1.75; // Contact distance on enemy side of Anchor
        const rawPos: Vec2 = {
          x: seg.center.x + seg.enemyNormal.x * standOff + seg.tangent.x * colOffsets[col],
          z: seg.center.z + seg.enemyNormal.z * standOff + seg.tangent.z * colOffsets[col],
        };
        let pos = clampVec2Arena(rawPos, config.arenaHalfSize, 1.2);
        // v0.4: Ensure direct engage slot lies strictly outside MagiRegion while staying in attack reach
        if (magiRegion && config.v04.enabled && config.v04.magiRegionEnabled) {
          pos = magiRegion.projectPointOutside(pos, config.enemies.small.radius, config.arenaHalfSize);
        }
        this.upsertSlot(id, seg.id, 'engage', 0, col, pos);
      }

      // Reserve rows (row = 1..reserveRows), strictly within segment lateral bounds
      for (let row = 1; row <= reserveRows; row++) {
        const resOffsets = this.computeColumnOffsets(engageColsPerSeg, config.crowdAI.reserveColSpacing, seg.width);
        const depth = 1.75 + row * config.crowdAI.reserveRowSpacing;
        for (let col = 0; col < engageColsPerSeg; col++) {
          const id = `${seg.id}_R_${row}_${col}`;
          activeSlotIds.add(id);
          const rawPos: Vec2 = {
            x: seg.center.x + seg.enemyNormal.x * depth + seg.tangent.x * resOffsets[col],
            z: seg.center.z + seg.enemyNormal.z * depth + seg.tangent.z * resOffsets[col],
          };
          let pos = clampVec2Arena(rawPos, config.arenaHalfSize, 1.2);
          if (magiRegion && config.v04.enabled && config.v04.magiRegionEnabled) {
            pos = magiRegion.projectPointOutside(pos, config.enemies.small.radius, config.arenaHalfSize);
          }
          this.upsertSlot(id, seg.id, 'reserve', row, col, pos);
        }
      }
    }

    // Remove slots belonging to disappeared segments
    for (const sid of [...this.slots.keys()]) {
      if (!activeSlotIds.has(sid)) {
        const s = this.slots.get(sid);
        if (s?.reservedByEnemyId) {
          this.enemyToSlot.delete(s.reservedByEnemyId);
        }
        this.slots.delete(sid);
      }
    }

    // 3. Immediate fast promotion when a direct engage slot was just vacated (ensures <= 0.5s refill!)
    const hasVacancy = this.vacatedTicks.size > 0;
    const isAssignTick = tick % config.crowdAI.slotAssignIntervalTicks === 0;
    if (!isAssignTick && !hasVacancy) return;

    const groupMap = new Map(groups.map((g) => [g.id, g]));

    // Promote front-row Reserve enemies within the same segment into vacant Engage slots first
    for (const seg of segments) {
      this.promoteReserveInSegment(tick, seg, enemies, config);
    }

    if (!isAssignTick) return;

    // 4. Assign unassigned living small/medium enemies to best Engage or Reserve slot in their group's segments
    const unassigned = enemies
      .filter(
        (e) =>
          e.isAlive &&
          e.kind !== 'large' &&
          e.crowdState !== 'BreachTransit' &&
          e.crowdState !== 'BehindLine' &&
          !this.enemyToSlot.has(e.id),
      )
      .sort((a, b) => a.id.localeCompare(b.id)); // Stable deterministic tie-break

    for (const e of unassigned) {
      const group = e.groupId ? groupMap.get(e.groupId) : undefined;
      const allowedSegIds =
        group && group.targetSegmentIds.length > 0
          ? group.targetSegmentIds
          : segments.map((s) => s.id);
      const allowedSegs = allowedSegIds
        .map((id) => segMap.get(id))
        .filter((s): s is FrontlineSegment => Boolean(s));
      if (allowedSegs.length === 0) continue;

      const cost = e.kind === 'medium' ? config.crowdAI.mediumSlotCapacityCost : 1;

      // Try direct engage slot first
      const bestEngage = this.findBestOpenSlot(e, allowedSegs, 'engage', cost);
      if (bestEngage) {
        this.reserveSlot(tick, e, bestEngage, cost, config);
        continue;
      }

      // Otherwise assign a Reserve slot behind the frontline (never bypassing flanks)
      const bestReserve = this.findBestOpenSlot(e, allowedSegs, 'reserve', 1);
      if (bestReserve) {
        this.reserveSlot(tick, e, bestReserve, 1, config);
      } else {
        // Overflow beyond reserve grid -> stay in Approach/Reserve waiting behind nearest allowed segment
        const nearestSeg = allowedSegs.sort(
          (a, b) => distVec2(e.position, a.center) - distVec2(e.position, b.center),
        )[0];
        e.assignedSegmentId = nearestSeg.id;
        e.crowdState = 'Reserve';
      }
    }
  }

  private promoteReserveInSegment(
    tick: number,
    seg: FrontlineSegment,
    enemies: readonly Enemy[],
    config: BalanceConfig,
  ): void {
    const usedCap = this.getSegmentEngageUsedCapacity(seg.id);
    const maxCap = Math.max(1, seg.capacity || config.zoc.smallBindCapacity);
    if (usedCap >= maxCap) return;

    const openEngage = [...this.slots.values()]
      .filter((s) => s.segmentId === seg.id && s.kind === 'engage' && s.reservedByEnemyId === null)
      .sort((a, b) => a.col - b.col);

    if (openEngage.length === 0) return;

    // Pick front-most Reserve enemies in the same segment
    const reserves = enemies
      .filter(
        (e) =>
          e.isAlive &&
          e.kind !== 'large' &&
          e.crowdState === 'Reserve' &&
          e.assignedSegmentId === seg.id,
      )
      .sort((a, b) => {
        if (a.reserveRow !== b.reserveRow) return a.reserveRow - b.reserveRow;
        return distVec2(a.position, seg.center) - distVec2(b.position, seg.center);
      });

    let remainingCap = maxCap - usedCap;
    for (const slot of openEngage) {
      const cand = reserves.find((r) => {
        const cost = r.kind === 'medium' ? config.crowdAI.mediumSlotCapacityCost : 1;
        return cost <= remainingCap && r.crowdState === 'Reserve';
      });
      if (!cand) break;

      const cost = cand.kind === 'medium' ? config.crowdAI.mediumSlotCapacityCost : 1;
      // Release old reserve slot and atomically reserve engage slot
      this.releaseEnemySlot(tick, cand.id);
      this.reserveSlot(tick, cand, slot, cost, config);
      remainingCap -= cost;

      const vacTick = this.vacatedTicks.get(seg.id);
      if (vacTick !== undefined) {
        this.refillTimeSamplesSec.push((tick - vacTick) / config.tickRate);
        this.vacatedTicks.delete(seg.id);
      }
    }
  }

  private findBestOpenSlot(
    enemy: Enemy,
    allowedSegs: readonly FrontlineSegment[],
    kind: 'engage' | 'reserve',
    cost: number,
  ): EngagementSlot | null {
    let best: EngagementSlot | null = null;
    let bestScore = Infinity;

    for (const seg of allowedSegs) {
      if (kind === 'engage') {
        const usedCap = this.getSegmentEngageUsedCapacity(seg.id);
        const maxCap = Math.max(1, seg.capacity);
        if (usedCap + cost > maxCap) continue;
      }

      for (const slot of this.slots.values()) {
        if (slot.segmentId !== seg.id || slot.kind !== kind || slot.reservedByEnemyId !== null) {
          continue;
        }
        const d = distVec2(enemy.position, slot.position);
        // Prefer front-most reserve rows, closer slots, and slightly less congested segments
        const score = d + slot.row * 2.5 + seg.smoothedRho * 1.2;
        if (score < bestScore) {
          bestScore = score;
          best = slot;
        }
      }
    }
    return best;
  }

  private reserveSlot(
    tick: number,
    enemy: Enemy,
    slot: EngagementSlot,
    cost: number,
    config: BalanceConfig,
  ): void {
    if (slot.reservedByEnemyId !== null) {
      this.reservationConflicts += 1;
      return;
    }
    slot.reservedByEnemyId = enemy.id;
    slot.capacityCost = cost;
    this.enemyToSlot.set(enemy.id, slot.id);

    enemy.assignedSegmentId = slot.segmentId;
    enemy.assignedSlotId = slot.id;
    enemy.reserveRow = slot.row;
    enemy.reserveCol = slot.col;
    enemy.slotHoldTimer = config.crowdAI.slotHoldMinSec;
    enemy.crowdState = slot.kind === 'engage' ? 'Engage' : 'Reserve';
  }

  private getSegmentEngageUsedCapacity(segmentId: string): number {
    let sum = 0;
    for (const s of this.slots.values()) {
      if (s.segmentId === segmentId && s.kind === 'engage' && s.reservedByEnemyId !== null) {
        sum += Math.max(1, s.capacityCost);
      }
    }
    return sum;
  }

  private upsertSlot(
    id: string,
    segmentId: string,
    kind: 'engage' | 'reserve',
    row: number,
    col: number,
    position: Vec2,
  ): void {
    const existing = this.slots.get(id);
    if (existing) {
      existing.position = position;
    } else {
      this.slots.set(id, {
        id,
        segmentId,
        kind,
        row,
        col,
        position,
        reservedByEnemyId: null,
        capacityCost: 0,
      });
    }
  }

  private computeColumnOffsets(count: number, spacing: number, segWidth: number): number[] {
    const maxSpan = Math.max(0.5, segWidth - 0.8);
    const effectiveSpacing = count > 1 ? Math.min(spacing, maxSpan / (count - 1)) : 0;
    const offsets: number[] = [];
    for (let i = 0; i < count; i++) {
      offsets.push((i - (count - 1) * 0.5) * effectiveSpacing);
    }
    return offsets;
  }
}
