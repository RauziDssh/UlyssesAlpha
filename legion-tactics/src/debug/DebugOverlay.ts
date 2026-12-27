import type { Simulation } from '../core/Simulation';
import type { GameLoop } from '../core/GameLoop';

export class DebugOverlay {
  private root: HTMLElement;
  private visible = false;
  private onToggle3DDebug: (enabled: boolean) => void;
  private onTimeScaleChange: (scale: number) => void;

  private bodyEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    callbacks: {
      onToggle3DDebug: (enabled: boolean) => void;
      onTimeScaleChange: (scale: number) => void;
    },
  ) {
    this.root = root;
    this.onToggle3DDebug = callbacks.onToggle3DDebug;
    this.onTimeScaleChange = callbacks.onTimeScaleChange;
    this.mount();
  }

  private mount(): void {
    this.root.classList.add('debug-panel', 'hidden');
    this.root.innerHTML = `
      <div class="debug-header">
        <strong>DEBUG / TELEMETRY</strong>
        <div class="debug-scales">
          <button data-scale="0.25">0.25x</button>
          <button data-scale="1" class="active">1x</button>
          <button data-scale="2">2x</button>
          <button data-scale="4">4x</button>
        </div>
      </div>
      <div id="debug-body" class="debug-body"></div>
    `;
    this.bodyEl = this.root.querySelector('#debug-body')!;

    this.root.querySelectorAll<HTMLButtonElement>('[data-scale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const scale = Number(btn.dataset.scale);
        this.onTimeScaleChange(scale);
        this.root.querySelectorAll('[data-scale]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.classList.toggle('hidden', !this.visible);
    this.onToggle3DDebug(this.visible);
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(sim: Simulation, loop: GameLoop, cameraBlend = 0): void {
    if (!this.visible) return;

    const avgMs = loop.getAverageFrameMs();
    const fps = avgMs > 0 ? Math.round(1000 / avgMs) : 60;
    const zocRows = sim.lastZocInfo
      .map(
        (z) =>
          `${z.unitId}: rho=${z.rho.toFixed(2)} (${z.status}) bind=${z.usedCapacity}/${z.capacity}`,
      )
      .join('<br/>');

    const candRows = sim.allComboCandidates
      .slice(0, 4)
      .map(
        (c) =>
          `${c.unit.id}: score=${c.score.toFixed(2)} (R:${c.reachScore.toFixed(1)} A:${c.effectivenessScore.toFixed(1)} V:${c.varietyScore.toFixed(1)} F:-${c.frontlineImpact.toFixed(1)})`,
      )
      .join('<br/>');

    const unitRows = sim.units
      .map((u) => `${u.id}[${u.state}] hp:${Math.ceil(u.hp)} cd:${u.comboRecovery.toFixed(1)}`)
      .join(' | ');

    const recentLogs = sim.telemetry.combatLog.slice(-6).join('<br/>');

    const enc = sim.legion.getEncirclementSnapshot();
    const sectorStr = enc.sectorWeights.map((w, i) => `${i}:${w.toFixed(1)}`).join(' ');
    const ringAssign = [...sim.legion.formationSystem.getRingAssignment().entries()]
      .map(([id, idx]) => `${id}->#${idx}`)
      .join(' ');
    const formErr = sim.telemetry.getCurrentFormationError(sim.units);
    const dir = sim.lastDirectorDebug;
    const tokenOwners =
      dir.activeTokens.map((t) => `${t.enemyId}(atk#${t.attackId ?? '-'})`).join(', ') || 'None';
    const parryDbg = sim.lastParryDebug;

    const groups = sim.groupController.getGroups();
    const groupRows = groups
      .map(
        (g) =>
          `${g.id}: dir=(${g.approachDir.x.toFixed(1)},${g.approachDir.z.toFixed(1)}) segs=[${g.targetSegmentIds.join(',')}] w=${g.corridorHalfWidth.toFixed(1)}m`,
      )
      .join('<br/>');
    const segRows = sim.frontlineSystem
      .getSegments()
      .map(
        (s) =>
          `${s.id}: P=${s.directPressure.toFixed(0)}+${s.reservePressure.toFixed(0)} rho=${s.smoothedRho.toFixed(2)} gap=${s.gapWidth.toFixed(1)}m (${s.status})`,
      )
      .join('<br/>');
    const breaches = sim.breachSystem.getActiveBreaches();
    const breachRows =
      breaches
        .map(
          (b) =>
            `${b.segmentId} w=${b.gapWidth.toFixed(1)}m perm=[${[...b.permittedEnemyIds].join(',')}]`,
        )
        .join(' | ') || 'None';

    const leader = sim.getLeader();
    const leaderPosStr = leader
      ? `(${leader.position.x.toFixed(1)},${leader.position.z.toFixed(1)})`
      : '--';
    const controlOwner =
      sim.config.v04.enabled && sim.mode !== 'A' && sim.legion.combatMode === 'LeaderCombat'
        ? `Player->${sim.config.v04.leaderId}`
        : 'AI(all 9)';

    this.bodyEl.innerHTML = `
      <div>Tick: ${sim.tick} | Mode: <strong>${sim.legion.combatMode}</strong> (${controlOwner}) | CamBlend: ${(cameraBlend * 100).toFixed(0)}% | ${fps}fps</div>
      <div>Leader ${leaderPosStr} | Anchor (${sim.legion.effectiveAnchor.x.toFixed(1)},${sim.legion.effectiveAnchor.z.toFixed(1)}) | Form: <strong>${sim.legion.formationMode}</strong> Err:${formErr.toFixed(2)}m</div>
      <div>MagiRegion: col=${sim.magiRegion.boundaryCollisions} intrusions=${sim.magiRegion.intrusionCount} | Eval:${sim.mode} Seed:${sim.rng.seed}</div>
      <div>Encircled: ${enc.isEncircled} (raw:${enc.rawEncircled}, sec:${enc.activeSectorCount}/8, in:${enc.enterTimer.toFixed(2)}s out:${enc.exitTimer.toFixed(2)}s)</div>
      <div class="debug-small">Sectors: ${sectorStr}</div>
      ${ringAssign ? `<div class="debug-small">RingSlots: ${ringAssign}</div>` : ''}
      <hr/>
      <div><strong>Crowd AI (${sim.config.crowdAI.enabled ? 'v0.3' : 'v0.2'})</strong> | Breaches: ${breachRows}</div>
      <div class="debug-small">${groupRows || 'No active groups'}</div>
      <div class="debug-small">${segRows}</div>
      <hr/>
      <div><strong>Attack Director</strong>: tokens=${dir.activeTokens.length}/${dir.maxTokens} [${tokenOwners}] wait=[${dir.waitingEnemyIds.join(',')}] heavy=${dir.activeHeavyTelegraphs}</div>
      <div><strong>Legion Parry</strong>: win=${parryDbg.windowRemainingSec.toFixed(2)}s cd=${parryDbg.cooldownRemainingSec.toFixed(2)}s eligible=[${parryDbg.eligibleUnitIds.join(',')}]</div>
      <hr/>
      <div><strong>ZOC / Pressure</strong><br/>${zocRows || 'ZOC Disabled'}</div>
      <hr/>
      <div><strong>Combo Candidates</strong><br/>${candRows || 'None'}</div>
      <hr/>
      <div class="debug-small"><strong>Units</strong><br/>${unitRows}</div>
      <hr/>
      <div class="debug-small"><strong>Recent Log</strong><br/>${recentLogs || '--'}</div>
    `;
  }
}
