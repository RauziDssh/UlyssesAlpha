import type { BalanceConfig, EnemyKind } from '../config/balance';
import type { OperationConfig } from '../config/operation';
import { distVec2, type Vec2 } from '../core/Math2D';
import { Enemy } from '../entities/Enemy';
import type { MagiRegion } from '../party/MagiRegion';

export interface SavedEnemyRecord {
  id: string;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  position: Vec2;
  defeated: boolean;
}

export interface EncounterSnapshot {
  nodeId: string;
  leashCenter: Vec2;
  records: SavedEnemyRecord[];
  active: boolean;
  cleared: boolean;
  lastSimTick: number;
}

export interface ActivationUpdateResult {
  activatedNodeId: string | null;
  spawnedEnemies: Enemy[] | null;
  disengagedNodeId: string | null;
  clearedNodeId: string | null;
}

/**
 * Operation-mode Encounter Activation & Disengage Manager (Section 22.6 & T42):
 * - At most 1 zone encounter active at a time (guarantees <= 5 active enemies).
 * - Preserves enemy HP, positions, and defeated flags across disengage & re-entry (never resets or respawns).
 * - Spawns outside MagiRegion so enemies never appear inside the party's protection core.
 */
export class EncounterActivationManager {
  snapshots = new Map<string, EncounterSnapshot>();
  activeNodeId: string | null = null;
  private exitHoldTicks = 0;

  reset(opConfig: OperationConfig, balance: BalanceConfig): void {
    this.snapshots.clear();
    this.activeNodeId = null;
    this.exitHoldTicks = 0;

    for (const nodeDef of opConfig.nodes) {
      if (nodeDef.guards.length === 0) continue;
      const records: SavedEnemyRecord[] = nodeDef.guards.map((g) => {
        const stats = balance.enemies[g.kind];
        return {
          id: `${nodeDef.nodeId}_${g.idSuffix}`,
          kind: g.kind,
          hp: stats.maxHp,
          maxHp: stats.maxHp,
          position: {
            x: nodeDef.position.x + g.offset.x,
            z: nodeDef.position.z + g.offset.z,
          },
          defeated: false,
        };
      });
      this.snapshots.set(nodeDef.nodeId, {
        nodeId: nodeDef.nodeId,
        leashCenter: { x: nodeDef.position.x, z: nodeDef.position.z },
        records,
        active: false,
        cleared: false,
        lastSimTick: 0,
      });
    }
  }

  getActiveSnapshot(): EncounterSnapshot | null {
    return this.activeNodeId ? (this.snapshots.get(this.activeNodeId) ?? null) : null;
  }

  getBossPosition(): Vec2 | null {
    const h = this.snapshots.get('H');
    if (!h || h.records.length === 0) return null;
    return { ...h.records[0].position };
  }

  isBossDefeated(): boolean {
    const h = this.snapshots.get('H');
    return Boolean(h && h.cleared);
  }

  /** Syncs live Enemy instances back into the active snapshot every tick */
  syncLiveEnemies(liveEnemies: readonly Enemy[], simTick: number): void {
    const snap = this.getActiveSnapshot();
    if (!snap) return;
    snap.lastSimTick = simTick;
    for (const rec of snap.records) {
      const live = liveEnemies.find((e) => e.id === rec.id);
      if (live) {
        rec.hp = live.hp;
        rec.defeated = !live.isAlive;
        rec.position = { x: live.position.x, z: live.position.z };
      }
    }
  }

  update(
    leaderPos: Vec2,
    liveEnemies: Enemy[],
    opConfig: OperationConfig,
    balance: BalanceConfig,
    magiRegion: MagiRegion,
    simTick: number,
  ): ActivationUpdateResult {
    const res: ActivationUpdateResult = {
      activatedNodeId: null,
      spawnedEnemies: null,
      disengagedNodeId: null,
      clearedNodeId: null,
    };

    // 1. If an encounter is active, sync live enemies and check clear or disengage
    if (this.activeNodeId) {
      this.syncLiveEnemies(liveEnemies, simTick);
      const snap = this.snapshots.get(this.activeNodeId)!;
      const anyAlive = snap.records.some((r) => !r.defeated && r.hp > 0);

      if (!anyAlive) {
        snap.active = false;
        snap.cleared = true;
        res.clearedNodeId = snap.nodeId;
        this.activeNodeId = null;
        this.exitHoldTicks = 0;
        return res;
      }

      const distToCenter = distVec2(leaderPos, snap.leashCenter);
      if (distToCenter > opConfig.leashExitRadius) {
        this.exitHoldTicks++;
        const requiredExitTicks = Math.max(1, Math.round(opConfig.leashExitHoldSec * balance.tickRate));
        if (this.exitHoldTicks >= requiredExitTicks) {
          snap.active = false;
          res.disengagedNodeId = snap.nodeId;
          this.activeNodeId = null;
          this.exitHoldTicks = 0;
        }
      } else {
        this.exitHoldTicks = 0;
      }
      return res;
    }

    // 2. No active encounter -> check if leader entered any uncleared node's triggerRadius (18m)
    let bestSnap: EncounterSnapshot | null = null;
    let bestDist = Infinity;

    for (const snap of this.snapshots.values()) {
      if (snap.cleared) continue;
      const d = distVec2(leaderPos, snap.leashCenter);
      if (d <= opConfig.triggerRadius) {
        if (
          d < bestDist - 1e-4 ||
          (Math.abs(d - bestDist) <= 1e-4 && bestSnap && snap.nodeId < bestSnap.nodeId)
        ) {
          bestDist = d;
          bestSnap = snap;
        }
      }
    }

    if (bestSnap) {
      bestSnap.active = true;
      bestSnap.lastSimTick = simTick;
      this.activeNodeId = bestSnap.nodeId;
      this.exitHoldTicks = 0;

      const spawned: Enemy[] = [];
      for (const rec of bestSnap.records) {
        if (rec.defeated || rec.hp <= 0) continue;
        if (spawned.length >= balance.maxSimultaneousEnemies) break;
        const stats = balance.enemies[rec.kind];
        const safePos = balance.flags.enableMagiRegion
          ? magiRegion.enforceSpawnOutside(rec.position, stats.radius, balance.arenaHalfSize)
          : { ...rec.position };
        const enemy = new Enemy(rec.id, rec.kind, safePos, balance);
        enemy.hp = rec.hp;
        spawned.push(enemy);
      }

      res.activatedNodeId = bestSnap.nodeId;
      res.spawnedEnemies = spawned;
    }

    return res;
  }
}
