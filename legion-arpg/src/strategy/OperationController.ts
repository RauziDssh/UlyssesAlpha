import type { BalanceConfig } from '../config/balance';
import { DEFAULT_OPERATION_CONFIG, type OperationConfig } from '../config/operation';
import type { EventBus } from '../core/EventBus';
import type { Vec2 } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { MagiRegion } from '../party/MagiRegion';
import { EncounterActivationManager } from './EncounterActivation';
import { MagiField, type MagiFieldSample, type MagiSource } from './MagiField';
import { PurificationController } from './Purification';
import { ReversalController } from './Reversal';
import { createTerritoryNode, type TerritoryNode } from './TerritoryNode';

export type OperationMissionState = 'playing' | 'victory' | 'timeout';

export interface OperationTickResult {
  spawnedEnemies: Enemy[] | null;
  disengaged: boolean;
  capturedNodeId: string | null;
  purifyingNodeId: string | null;
  purifyingProgressRatio: number;
  reversalActivated: boolean;
  reversalRejectedReason: string | null;
}

/**
 * Top-level Strategic Layer Controller (Section 22):
 * - Coordinates TerritoryNodes (B/W/E/H), MagiField, Purification, Temporary Reversal,
 *   EncounterActivation, and Operation victory/timeout.
 */
export class OperationController {
  readonly opConfig: OperationConfig;
  readonly magiField = new MagiField();
  readonly purification = new PurificationController();
  readonly reversal = new ReversalController();
  readonly activation = new EncounterActivationManager();

  nodes: TerritoryNode[] = [];
  missionState: OperationMissionState = 'playing';
  selectedWaypointId: string | null = 'H';
  strategyEnvironmentEnabled = true;

  currentSample: MagiFieldSample;
  purifyingNodeId: string | null = null;
  purifyingProgressRatio = 0;

  /** Strategic telemetry counters */
  captureOrder: string[] = [];
  reversalUseCount = 0;

  constructor(opConfig: OperationConfig = DEFAULT_OPERATION_CONFIG) {
    this.opConfig = opConfig;
    this.currentSample = {
      rawP: 0,
      rawN: 0,
      p: 0,
      n: 0,
      net: 0,
      recoveryMultiplier: 1,
      costMultiplier: 1,
      regionLabel: '中立',
      inReversal: false,
      tick: 0,
    };
  }

  reset(balance: BalanceConfig, strategyEnvironmentEnabled = true): void {
    this.strategyEnvironmentEnabled = strategyEnvironmentEnabled;
    this.missionState = 'playing';
    this.selectedWaypointId = 'H';
    this.purifyingNodeId = null;
    this.purifyingProgressRatio = 0;
    this.captureOrder = [];
    this.reversalUseCount = 0;

    this.nodes = this.opConfig.nodes.map((def) => createTerritoryNode(def));

    const sources: MagiSource[] = this.opConfig.nodes.map((def) => ({
      sourceId: `src_${def.nodeId}`,
      ownerId: def.initialState === 'Controlled' ? 'ally' : 'enemy',
      sign: def.initialSource.sign,
      amplitude: def.initialSource.amplitude,
      radius: def.initialSource.radius,
      center: { x: def.position.x, z: def.position.z },
      active: true,
    }));
    this.magiField.reset(sources);
    this.reversal.reset();
    this.activation.reset(this.opConfig, balance);

    this.currentSample = this.sampleAt(this.opConfig.leaderSpawnPos, 0);
  }

  sampleAt(pos: Vec2, simTick: number): MagiFieldSample {
    return this.magiField.sample(
      pos,
      simTick,
      this.reversal.getFieldParams(),
      this.strategyEnvironmentEnabled,
    );
  }

  getNode(nodeId: string): TerritoryNode | undefined {
    return this.nodes.find((n) => n.nodeId === nodeId);
  }

  setWaypoint(nodeId: string | null): void {
    this.selectedWaypointId = nodeId;
  }

  /** Step 1 of combat tick: validate & execute any confirmed Reversal reservation */
  processPendingReversal(
    leaderPos: Vec2,
    currentEnergy: number,
    spendEnergy: (cost: number) => boolean,
    unlimitedEnergy: boolean,
    simTick: number,
    tickRate: number,
    events: EventBus,
  ): { activated: boolean; rejectedReason: string | null } {
    if (!this.reversal.pendingConfirmed) {
      return { activated: false, rejectedReason: null };
    }
    this.reversal.pendingConfirmed = false;

    const sample = this.sampleAt(leaderPos, simTick);
    const val = this.reversal.validate(
      sample,
      currentEnergy,
      unlimitedEnergy,
      this.strategyEnvironmentEnabled,
      simTick,
      tickRate,
      this.opConfig,
    );
    if (!val.ok) {
      return { activated: false, rejectedReason: val.reason };
    }

    const paid = unlimitedEnergy ? 0 : this.opConfig.reversalCost;
    if (paid > 0 && !spendEnergy(paid)) {
      return { activated: false, rejectedReason: 'マギ不足' };
    }

    this.reversal.activate(leaderPos, simTick, tickRate, this.opConfig, paid);
    this.reversalUseCount++;
    // Immediately refresh field sample so same-tick actions see the reversed field (Section 16.4 step 1)
    this.currentSample = this.sampleAt(leaderPos, simTick);

    events.emit({
      type: 'reversal_activated',
      tick: simTick,
      center: { x: leaderPos.x, z: leaderPos.z },
      radius: this.opConfig.reversalRadius,
      durationSec: this.opConfig.reversalDurationSec,
      cost: paid,
    });
    return { activated: true, rejectedReason: null };
  }

  /** Step 7 of combat tick: update encounter activation, purification, reversal expiry, sources, and victory/timeout */
  updateEndOfTick(
    leaderPos: Vec2,
    units: readonly Unit[],
    liveEnemies: Enemy[],
    combatTimeSec: number,
    balance: BalanceConfig,
    magiRegion: MagiRegion,
    events: EventBus,
    simTick: number,
  ): OperationTickResult {
    const out: OperationTickResult = {
      spawnedEnemies: null,
      disengaged: false,
      capturedNodeId: null,
      purifyingNodeId: null,
      purifyingProgressRatio: 0,
      reversalActivated: false,
      reversalRejectedReason: null,
    };

    if (this.missionState !== 'playing') return out;

    // 1. Reversal expiry
    this.reversal.tick(simTick);

    // 2. Encounter activation / clear / disengage
    const actRes = this.activation.update(
      leaderPos,
      liveEnemies,
      this.opConfig,
      balance,
      magiRegion,
      simTick,
    );

    if (actRes.spawnedEnemies) {
      out.spawnedEnemies = actRes.spawnedEnemies;
    }
    if (actRes.disengagedNodeId) {
      out.disengaged = true;
    }
    if (actRes.clearedNodeId) {
      const clearedNode = this.getNode(actRes.clearedNodeId);
      if (clearedNode && clearedNode.state === 'Hostile') {
        clearedNode.state = 'Cleared';
        if (clearedNode.kind === 'boss') {
          // Boss defeated -> remove H negative source and win operation!
          this.magiField.deactivateSource(clearedNode.sourceId);
          clearedNode.state = 'Controlled';
          this.missionState = 'victory';
          this.currentSample = this.sampleAt(leaderPos, simTick);
          events.emit({
            type: 'match_ended',
            tick: simTick,
            result: 'victory',
            combatTimeSec,
          });
          return out;
        }
      }
    }

    // Keep Boss H negative source centered on live boss position (or saved position when inactive)
    const bossPos = this.activation.getBossPosition();
    if (bossPos && !this.activation.isBossDefeated()) {
      this.magiField.updateSourceCenter('src_H', bossPos);
    }

    // 3. Nest purification (Cleared -> Purifying -> Controlled)
    const isInCombat = this.activation.activeNodeId !== null;
    const purRes = this.purification.update(
      this.nodes,
      leaderPos,
      isInCombat,
      this.opConfig,
      balance.tickRate,
    );
    this.purifyingNodeId = purRes.purifyingNodeId;
    this.purifyingProgressRatio = purRes.purifyingProgressRatio;
    out.purifyingNodeId = purRes.purifyingNodeId;
    out.purifyingProgressRatio = purRes.purifyingProgressRatio;

    if (purRes.capturedNodeId) {
      const node = this.getNode(purRes.capturedNodeId);
      const def = this.opConfig.nodes.find((d) => d.nodeId === purRes.capturedNodeId);
      if (node && def && !node.rewardGranted) {
        node.rewardGranted = true;
        this.captureOrder.push(node.nodeId);

        // Flip source polarity from negative to positive once
        if (def.controlledSource) {
          this.magiField.setSourcePolarity(
            node.sourceId,
            def.controlledSource.sign,
            def.controlledSource.amplitude,
            def.controlledSource.radius,
            'ally',
          );
        }

        // First-capture one-time 30% maxHP party heal (Section 14 & T36)
        for (const u of units) {
          u.healRatio(this.opConfig.firstCaptureHealRatio);
        }

        out.capturedNodeId = node.nodeId;
        events.emit({
          type: 'territory_captured',
          tick: simTick,
          nodeId: node.nodeId,
          nodeName: node.name,
        });
      }
    }

    // 4. Refresh current leader field sample
    this.currentSample = this.sampleAt(leaderPos, simTick);

    // 5. Operation time limit (10 min; checked after boss defeat so same-tick victory wins; T45)
    if (combatTimeSec >= this.opConfig.timeLimitSec) {
      this.missionState = 'timeout';
      events.emit({
        type: 'match_ended',
        tick: simTick,
        result: 'timeout',
        combatTimeSec,
      });
    }

    return out;
  }
}
