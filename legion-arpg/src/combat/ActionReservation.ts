export type ReservationOwner = 'manual_relay' | 'command' | 'auto_link' | 'ai_auto' | 'ally_control';

export interface ActionReservation {
  id: string;
  unitId: string;
  actionId: string;
  priority: number;
  owner: ReservationOwner;
  enemyId: string | null;
  createdTick: number;
  expiryTick: number;
}

/**
 * Single source of truth for per-unit action rights (Section 7.2, 8, 16.3).
 * Guarantees 1 active reservation per unit and priority resolution (manual/command > auto_link > ai_auto).
 */
export class ActionReservationLedger {
  private byUnit = new Map<string, ActionReservation>();
  private nextId = 1;
  conflictCount = 0;

  reset(): void {
    this.byUnit.clear();
    this.nextId = 1;
    this.conflictCount = 0;
  }

  get(unitId: string): ActionReservation | undefined {
    return this.byUnit.get(unitId);
  }

  has(unitId: string): boolean {
    return this.byUnit.has(unitId);
  }

  activeCount(): number {
    return this.byUnit.size;
  }

  getAll(): ActionReservation[] {
    return Array.from(this.byUnit.values());
  }

  canReserve(unitId: string, priority: number): boolean {
    const existing = this.byUnit.get(unitId);
    if (!existing) return true;
    return priority > existing.priority;
  }

  reserve(
    unitId: string,
    actionId: string,
    priority: number,
    owner: ReservationOwner,
    enemyId: string | null,
    currentTick: number,
    durationTicks: number,
  ): ActionReservation | null {
    const existing = this.byUnit.get(unitId);
    if (existing) {
      if (priority <= existing.priority) {
        this.conflictCount++;
        return null;
      }
      // Preempt lower-priority reservation
      this.byUnit.delete(unitId);
    }

    const res: ActionReservation = {
      id: `res_${this.nextId++}`,
      unitId,
      actionId,
      priority,
      owner,
      enemyId,
      createdTick: currentTick,
      expiryTick: currentTick + Math.max(1, durationTicks),
    };
    this.byUnit.set(unitId, res);
    return res;
  }

  release(unitId: string, reservationId?: string): boolean {
    const existing = this.byUnit.get(unitId);
    if (!existing) return false;
    if (reservationId && existing.id !== reservationId) return false;
    this.byUnit.delete(unitId);
    return true;
  }

  releaseByEnemy(enemyId: string): string[] {
    const releasedUnits: string[] = [];
    for (const [unitId, res] of this.byUnit.entries()) {
      if (res.enemyId === enemyId) {
        this.byUnit.delete(unitId);
        releasedUnits.push(unitId);
      }
    }
    return releasedUnits;
  }

  pruneExpired(currentTick: number): string[] {
    const expiredUnits: string[] = [];
    for (const [unitId, res] of this.byUnit.entries()) {
      if (currentTick >= res.expiryTick) {
        this.byUnit.delete(unitId);
        expiredUnits.push(unitId);
      }
    }
    return expiredUnits;
  }
}
