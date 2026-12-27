import { getActionDef, STATUS_DEFS } from '../config/skills';
import type { Simulation } from '../core/Simulation';
import type { ActiveCinematic } from '../rendering/CinematicDirector';
import { renderMiniMapSvg } from './StrategyMap';

/**
 * Combat HUD:
 * - Right side: Live stacked ActionQueue list (with NEXT head highlight, costs, AutoDrain, GlobalCombo progress).
 * - Center screen: Prominent execution banner when a queued action or GlobalCombo step is confirmed & executing.
 * - Top/Bottom: Leader HP, target enemy HP/stagger/statuses, CommandEnergy, encounter timer, and link toasts.
 */
export class CombatHUD {
  private readonly root: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  render(sim: Simulation, gamepadConnected: boolean, cinematic: ActiveCinematic | null = null): void {
    if (sim.modeManager.isCommandPaused() && !sim.modeManager.isSystemPaused()) {
      if (this.root.innerHTML !== '') this.root.innerHTML = '';
      return;
    }

    if (cinematic) {
      this.root.innerHTML = `
        <div class="cinematic-letterbox top"></div>
        <div class="cinematic-letterbox bottom"></div>
        <div class="cinematic-cutin" style="border-left-color:${cinematic.accentHex};">
          <div class="cinematic-kicker" style="color:${cinematic.accentHex};">
            ${cinematic.kind === 'individual_skill' ? 'UNIQUE SKILL ACTIVATION' : 'LEGION COMBO CINEMATIC'}
          </div>
          <div class="cinematic-title">${cinematic.title}</div>
          <div class="cinematic-sub">${cinematic.subtitle}</div>
        </div>
      `;
      return;
    }

    const controlled = sim.getControlledUnit();
    const target = sim.getActiveTargetEnemy();
    const enc = sim.encounterController.currentEncounter;
    const mode = sim.modeManager.state.mode;
    const magiSample = sim.getCurrentMagiSample();
    const opBadge =
      sim.gameMode === 'operation'
        ? `作戦: マギ勢力圏攻略 (制圧 ${sim.operation.nodes.filter((n) => n.kind === 'nest' && n.state === 'Controlled').length}/2 • 目標: H撃破)`
        : `${enc.name} (${sim.encounterController.encounterIndex + 1}/4)`;

    const purifyBanner =
      sim.gameMode === 'operation' && sim.operation.purifyingNodeId
        ? `<div class="transition-banner">拠点 ${sim.operation.purifyingNodeId} 浄化中... ${Math.round(sim.operation.purifyingProgressRatio * 100)}%</div>`
        : '';

    const magiEnvLine = magiSample
      ? `<div class="magi-env-line">マギ環境: <strong>${magiSample.regionLabel}</strong> (M=${magiSample.net.toFixed(2)}) • 回復 ${(2.0 * magiSample.recoveryMultiplier).toFixed(1)}/s • 消費 ×${magiSample.costMultiplier.toFixed(2)}</div>`
      : '';
    const minimapHtml = renderMiniMapSvg(sim);

    const remainingSec = Math.max(0, sim.config.timeLimitSec - sim.clock.combatTimeSec);
    const mins = Math.floor(remainingSec / 60);
    const secs = Math.floor(remainingSec % 60);
    const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

    const energyPct = Math.round((sim.commandEnergy.value / sim.commandEnergy.max) * 100);
    const hpPct = Math.round(controlled.hpRatio * 100);

    const leaderStatuses = sim.statuses
      .getAllForTarget(controlled.id)
      .map((s) => {
        const rem = Math.max(0, (s.expiryTick - sim.clock.simTick) / sim.config.tickRate);
        return `<span class="status-pill buff">${STATUS_DEFS[s.statusId].label}${s.stacks > 1 ? `×${s.stacks}` : ''} ${rem.toFixed(1)}s</span>`;
      })
      .join('');

    // Center-screen banner for confirmed & executing queued action / GlobalCombo step
    const activeBannerHtml = sim.activeQueueBanner
      ? `
        <div class="active-queue-banner ${sim.activeQueueBanner.kind}">
          <div class="active-queue-title">${sim.activeQueueBanner.title}</div>
          <div class="active-queue-sub">${sim.activeQueueBanner.subtitle}</div>
        </div>
      `
      : '';

    // Right-side live queue panel showing all currently stacked queue entries
    const pending = sim.actionQueue.committedPending;
    const gcActive = sim.globalCombo.state.active;
    let rightQueueHtml = '';
    if (gcActive || pending.length > 0) {
      const gcRow = gcActive
        ? `
          <div class="cq-item active-combo">
            <div class="cq-item-top">
              <span class="cq-badge combo">実行中</span>
              <strong>全体コンボ ${sim.globalCombo.state.stepIndex}/${sim.globalCombo.state.maxSteps}</strong>
            </div>
            <div class="cq-item-sub">[E/□] 次撃 / [Q/○] 中断</div>
          </div>
        `
        : '';

      const itemsHtml = pending
        .map((entry, idx) => {
          const def = getActionDef(entry.actionDefId);
          const isHead = idx === 0 && !gcActive;
          return `
            <div class="cq-item ${isHead ? 'is-next' : ''}">
              <div class="cq-item-top">
                <span class="cq-badge ${isHead ? 'next' : ''}">${isHead ? 'NEXT' : idx + 1}</span>
                <strong>${entry.actorId ? `${entry.actorId} ` : '全体 '}${def?.name ?? entry.actionDefId}</strong>
                <span class="cq-cost">${entry.reservedCost}</span>
              </div>
            </div>
          `;
        })
        .join('');

      rightQueueHtml = `
        <div class="combat-queue-panel">
          <div class="cq-header">
            <span>ACTION QUEUE (${pending.length})</span>
            <span class="cq-hint">${sim.queueExecutor.autoDrainActive ? 'AUTO消化中' : '[E/□] 発動'}</span>
          </div>
          <div class="cq-list">
            ${gcRow}
            ${itemsHtml}
          </div>
        </div>
      `;
    } else {
      rightQueueHtml = `
        <div class="combat-queue-panel empty">
          <div class="cq-header">
            <span>ACTION QUEUE (0)</span>
            <span class="cq-hint">[Shift/L2] 積込</span>
          </div>
        </div>
      `;
    }

    const noticeHtml =
      sim.commandController.lastNoticeTimer > 0 && sim.commandController.lastNotice
        ? `<div class="crisis-alert" style="background:rgba(14,116,144,0.85);border-color:#38bdf8;">${sim.commandController.lastNotice}</div>`
        : '';

    const transBanner =
      sim.encounterController.status === 'transition'
        ? `<div class="transition-banner">次のエンカウントへ再編中... (${sim.encounterController.transitionTimerSec.toFixed(1)}s) / 味方HP30%回復</div>`
        : '';

    const enemyStatuses = target
      ? sim.statuses
          .getAllForTarget(target.id)
          .map((s) => {
            const rem = Math.max(0, (s.expiryTick - sim.clock.simTick) / sim.config.tickRate);
            return `<span class="status-pill debuff">${STATUS_DEFS[s.statusId].label}${s.stacks > 1 ? `×${s.stacks}` : ''} ${rem.toFixed(1)}s</span>`;
          })
          .join('')
      : '';

    const targetHtml = target
      ? `
        <div class="target-panel">
          <div class="target-title">
            <span>${target.id} (${target.kind.toUpperCase()})</span>
            ${target.weakPoint.active ? '<span class="badge-weak">WEAK</span>' : ''}
            ${target.state === 'Staggered' ? '<span class="badge-stagger">BREAK</span>' : ''}
            ${target.boundTimer > 0 ? '<span class="badge-bind">BOUND</span>' : ''}
          </div>
          <div class="bar-track"><div class="bar-fill enemy-hp" style="width:${Math.round(target.hpRatio * 100)}%"></div></div>
          <div class="bar-sub">HP ${target.hp} / ${target.maxHp} ${enemyStatuses}</div>
          <div class="bar-track thin"><div class="bar-fill enemy-stagger" style="width:${Math.round(target.staggerRatio * 100)}%"></div></div>
          <div class="bar-sub">体勢 ${Math.round(target.stagger)} / ${target.staggerMax}</div>
        </div>
      `
      : '';

    const toastsHtml = sim.linkToasts
      .map((t) => `<div class="link-toast ${t.kind}">${t.label}</div>`)
      .join('');

    const crisisAllies = sim.units.filter((u) => u.id !== controlled.id && u.hpRatio <= 0.25);
    const crisisHtml =
      crisisAllies.length > 0
        ? `<div class="crisis-alert">注意: ${crisisAllies.map((u) => u.id).join(', ')} HP低下</div>`
        : '';

    const reserved = sim.actionQueue.reservedEnergy;

    this.root.innerHTML = `
      <div class="hud-top-left">
        <div class="enc-badge">${opBadge}</div>
        <div class="timer-badge">残り ${timeStr} • 陣形: ${sim.formationOrder.label}</div>
        <div class="mode-badge">${mode} ${gamepadConnected ? '• DualSense' : '• KBM'} ${sim.config.flags.unlimitedEnergy ? '• ∞Energy' : ''}</div>
      </div>

      <div class="hud-top-center">
        ${targetHtml}
        ${activeBannerHtml}
        ${purifyBanner}
        ${transBanner}
      </div>

      <div class="hud-top-right">
        ${rightQueueHtml}
        <div class="toast-stack">${toastsHtml}</div>
        ${noticeHtml}
        ${crisisHtml}
      </div>

      <div class="hud-bottom-left">
        <div class="unit-card">
          <div class="unit-header">
            <strong>${controlled.id}</strong>
            <span class="role-tag ${controlled.role}">${controlled.role.toUpperCase()}</span>
            <span class="leader-tag">LEADER</span>
            <span class="weapon-mode-tag ${controlled.isTransformingWeapon ? 'transforming' : controlled.weaponMode}">
              ${controlled.isTransformingWeapon ? '⚙ TRANSFORM' : controlled.weaponMode === 'melee' ? '⚔ MELEE' : '◎ RANGED'}
            </span>
          </div>
          <div class="bar-track"><div class="bar-fill ally-hp" style="width:${hpPct}%"></div></div>
          <div class="bar-sub">HP ${controlled.hp} / ${controlled.maxHp} ${leaderStatuses}</div>
          <div class="energy-row">
            <span>マギ (Energy) ${reserved > 0 ? `(見積予約 ${reserved})` : ''}</span>
            <span>${Math.floor(sim.commandEnergy.value)} / ${sim.commandEnergy.max}</span>
          </div>
          <div class="bar-track"><div class="bar-fill energy" style="width:${energyPct}%"></div></div>
          ${magiEnvLine}
        </div>
      </div>

      <div class="hud-bottom-right">
        ${minimapHtml}
        <div class="controls-hint">
          <span>[WASD] 移動</span>
          <span>[左クリック/R2] 個人攻撃</span>
          <span>[右クリック/R1] パリィ</span>
          <span>[Space/×] 回避</span>
          <span>[V/R1+□] 武器変形</span>
          <span>[Shift/L2長押し] キュー/作戦図</span>
          <span>[E/□] キュー発動(長押し自動)</span>
          <span>[Q/○] 取消/中断</span>
          <span>[F3] デバッグ</span>
        </div>
      </div>
    `;
  }
}
