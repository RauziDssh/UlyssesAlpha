import type { Simulation } from '../core/Simulation';

/**
 * Toggleable Debug Overlay (F3 / Backquote) displaying v1.1 ownership, formation policy,
 * queue & GlobalCombo cursor, AutoDrain state, statuses, reservations, and Magi region (Section 17).
 */
export class DebugOverlay {
  private readonly root: HTMLElement;
  visible = false;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  toggle(): void {
    this.visible = !this.visible;
    if (!this.visible) {
      this.root.innerHTML = '';
    }
  }

  render(sim: Simulation): void {
    if (!this.visible) return;

    const summary = sim.getTelemetrySummary();
    const resList = sim.reservations
      .getAll()
      .map((r) => `${r.unitId}:${r.owner}(p${r.priority})`)
      .join(', ');
    const occList = sim.partyController.positioning
      .getAllOccupancy()
      .map((o) => `${o.enemyId}[${o.unitIds.join(',')}]`)
      .join(' ');
    const qList = sim.actionQueue.committedPending
      .map((q) => `${q.actorId ?? 'G'}:${q.actionDefId.replace('skill_', '').replace('global_', '')}`)
      .join(' -> ');

    const leaderStatuses = sim.statuses
      .getAllForTarget(sim.ownership.leaderId)
      .map((s) => `${s.statusId}x${s.stacks}`)
      .join(',');

    const unitLines = sim.units
      .map(
        (u) =>
          `${u.id}(${u.actionOwner[0].toUpperCase()}): ${u.state} [${u.weaponMode[0].toUpperCase()}${u.isTransformingWeapon ? '->' : ''}] HP=${u.hp} CD=${u.cooldowns.skill.toFixed(1)} pos=(${u.position.x.toFixed(1)},${u.position.z.toFixed(1)})`,
      )
      .join('\n');

    const opDebug =
      sim.gameMode === 'operation'
        ? (() => {
            const s = sim.operation.currentSample;
            const nodesStr = sim.operation.nodes
              .map(
                (n) =>
                  `${n.nodeId}:${n.state[0]}${
                    n.state === 'Purifying' && sim.operation.purifyingNodeId === n.nodeId
                      ? `(${Math.round(sim.operation.purifyingProgressRatio * 100)}%)`
                      : ''
                  }`,
              )
              .join(' ');
            const revRem = sim.operation.reversal.getDurationRemainingSec(sim.clock.simTick, sim.config.tickRate);
            const revCd = sim.operation.reversal.getCooldownRemainingSec(sim.clock.simTick, sim.config.tickRate);
            return `\n[STRATEGY v1.2] Env=${sim.operation.strategyEnvironmentEnabled ? 'ON' : 'OFF'} | ActiveZone=${sim.operation.activation.activeNodeId ?? 'none'} | WP=${sim.operation.selectedWaypointId ?? 'none'}
MagiField: P=${s.rawP.toFixed(2)} N=${s.rawN.toFixed(2)} M=${s.net.toFixed(2)} (${s.regionLabel}) | Rec×${s.recoveryMultiplier.toFixed(2)} Cost×${s.costMultiplier.toFixed(2)}
Nodes: ${nodesStr} | Reversal: ${sim.operation.reversal.state.active ? `ACTIVE ${revRem.toFixed(1)}s` : `CD ${revCd.toFixed(1)}s`}`;
          })()
        : '';

    this.root.innerHTML = `
      <pre class="debug-panel">
[DEBUG OVERLAY - F3 | v1.2]
Tick: ${sim.clock.simTick} | Combat: ${sim.clock.combatTimeSec.toFixed(2)}s | Real: ${sim.clock.realTimeSec.toFixed(2)}s
Mode: ${sim.modeManager.state.mode} | Game: ${sim.gameMode} | Eval: ${sim.evalMode} | Formation: ${sim.formationOrder.label}
Energy: ${sim.commandEnergy.value.toFixed(1)}/${sim.commandEnergy.max} (Res=${sim.actionQueue.reservedEnergy}) | AutoDrain=${sim.queueExecutor.autoDrainActive}
Queue (${sim.actionQueue.committedPending.length}): ${qList || 'empty'}
GlobalCombo: ${sim.globalCombo.state.active ? `step ${sim.globalCombo.state.stepIndex}/${sim.globalCombo.state.maxSteps}` : `idle (CD=${sim.globalCombo.cooldownSec.toFixed(1)}s)`}
LeaderBuffs: ${leaderStatuses || 'none'} | HeavyTokens: ${sim.attackDirector.activeCount()}/${sim.config.heavyAttackTokenMax}
MagiCore: center=(${sim.partyController.magiRegion.shape.center.x.toFixed(1)},${sim.partyController.magiRegion.shape.center.z.toFixed(1)}) intrusions=${sim.partyController.magiRegion.intrusionCount}${opDebug}
Reservations (${sim.reservations.activeCount()}): ${resList || 'none'}
MeleeSlots: ${occList || 'none'}
DPS (A/S/R): ${summary.dpsByRole.anchor} / ${summary.dpsByRole.striker} / ${summary.dpsByRole.shooter}
${unitLines}
      </pre>
    `;
  }
}
