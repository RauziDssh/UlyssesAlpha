import { LEADER_ID } from '../config/actions';
import type { Unit } from '../entities/Unit';

/**
 * Strictly separates fixed leaderId (A2) from currently controlledUnitId (Section 4 & 9.3).
 * Guarantees that at any moment, each unit has exactly one actionOwner ('player' or 'ai').
 */
export class ControlOwnership {
  readonly leaderId: string = LEADER_ID;
  controlledUnitId: string = LEADER_ID;
  leaderAutonomous = false;

  reset(leaderAutonomous = false): void {
    this.leaderAutonomous = leaderAutonomous;
    this.controlledUnitId = this.leaderId;
  }

  syncUnitOwners(units: readonly Unit[]): void {
    for (const u of units) {
      if (!this.leaderAutonomous && u.id === this.controlledUnitId) {
        u.actionOwner = 'player';
      } else {
        u.actionOwner = 'ai';
      }
    }
  }

  transferTo(unitId: string, units: readonly Unit[]): boolean {
    if (this.leaderAutonomous) return false;
    const target = units.find((u) => u.id === unitId);
    if (!target) return false;
    this.controlledUnitId = unitId;
    this.syncUnitOwners(units);
    return true;
  }

  returnToLeader(units: readonly Unit[]): void {
    this.controlledUnitId = this.leaderId;
    this.syncUnitOwners(units);
  }

  isControlled(unitId: string): boolean {
    return !this.leaderAutonomous && this.controlledUnitId === unitId;
  }

  isLeaderControlled(): boolean {
    return !this.leaderAutonomous && this.controlledUnitId === this.leaderId;
  }
}
