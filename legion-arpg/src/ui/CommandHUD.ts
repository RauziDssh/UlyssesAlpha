import {
  getIndividualActionsForActor,
  GLOBAL_ACTIONS,
  INDIVIDUAL_ACTOR_ORDER,
} from '../config/skills';
import type { CommandTab } from '../command/CommandController';
import type { Simulation } from '../core/Simulation';
import { renderStrategyMapTab } from './StrategyMap';

export interface CommandHUDCallbacks {
  onSelectTab: (tab: CommandTab) => void;
  onSelectAction: (actionDefId: string) => void;
  onCycleActorSkill: (actorId: string, delta: -1 | 1) => void;
  onSelectEnemy: (enemyId: string) => void;
  onAddDraft: () => void;
  onRemoveDraft: (index: number) => void;
  onMoveDraft: (index: number, delta: -1 | 1) => void;
  onResetQueue: () => void;
  onSelectNode: (nodeId: string) => void;
  onSetWaypoint: (nodeId: string) => void;
  onConfirmReversal: () => void;
  onCancelReversal: () => void;
}

/**
 * Non-blocking Edge-Docked Tactical Queue Editor:
 * - No commit step required: adding/reordering/removing updates the live queue immediately and persists on resume.
 * - Provides explicit Queue Reset (button + Q / RightClick / R1).
 * - Clearly displays cooldown state and blocks selecting actions still on cooldown.
 */
export class CommandHUD {
  private readonly root: HTMLElement;
  private readonly callbacks: CommandHUDCallbacks;
  private lastRenderSignature = '';

  constructor(root: HTMLElement, callbacks: CommandHUDCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!el) return;
      const action = el.dataset.action;
      if (action === 'tab' && el.dataset.tab) {
        this.callbacks.onSelectTab(el.dataset.tab as CommandTab);
      } else if (action === 'select-act' && el.dataset.id) {
        this.callbacks.onSelectAction(el.dataset.id);
      } else if (action === 'cycle-skill' && el.dataset.actor && el.dataset.delta) {
        e.stopPropagation();
        this.callbacks.onCycleActorSkill(
          el.dataset.actor,
          Number(el.dataset.delta) > 0 ? 1 : -1,
        );
      } else if (action === 'select-enemy' && el.dataset.id) {
        this.callbacks.onSelectEnemy(el.dataset.id);
      } else if (action === 'add') {
        this.callbacks.onAddDraft();
      } else if (action === 'remove' && el.dataset.idx !== undefined) {
        this.callbacks.onRemoveDraft(Number(el.dataset.idx));
      } else if (action === 'move-up' && el.dataset.idx !== undefined) {
        this.callbacks.onMoveDraft(Number(el.dataset.idx), -1);
      } else if (action === 'move-down' && el.dataset.idx !== undefined) {
        this.callbacks.onMoveDraft(Number(el.dataset.idx), 1);
      } else if (action === 'reset') {
        this.callbacks.onResetQueue();
      } else if (action === 'select-node' && el.dataset.id) {
        this.callbacks.onSelectNode(el.dataset.id);
      } else if (action === 'set-waypoint' && el.dataset.id) {
        this.callbacks.onSetWaypoint(el.dataset.id);
      } else if (action === 'confirm-reversal') {
        this.callbacks.onConfirmReversal();
      } else if (action === 'cancel-reversal') {
        this.callbacks.onCancelReversal();
      }
    });
  }

  render(sim: Simulation): void {
    const isPaused = sim.modeManager.isCommandPaused() && !sim.modeManager.isSystemPaused();
    if (!isPaused) {
      if (this.lastRenderSignature !== '') {
        this.root.innerHTML = '';
        this.lastRenderSignature = '';
      }
      return;
    }

    const ctrl = sim.commandController;
    const preview = sim.getDraftPreview();
    const draftIds = sim.actionQueue.draft.map((d) => `${d.entryId}:${d.actionDefId}:${d.targetSpec.enemyId}`);
    const selectedCd = sim.getActionCooldown(ctrl.selectedActionDefId);
    const isOp = sim.gameMode === 'operation';
    const leaderSample = sim.operation.currentSample;

    const sig = JSON.stringify({
      tab: ctrl.activeTab,
      sel: ctrl.selectedActionDefId,
      actor: ctrl.selectedActorId,
      slots: Array.from(ctrl.selectedSkillIndexByActor.entries()),
      e: ctrl.selectedEnemyId,
      d: draftIds,
      en: Math.floor(sim.commandEnergy.value),
      n: ctrl.lastNotice,
      cd: selectedCd.toFixed(1),
      sn: ctrl.selectedNodeId,
      wp: sim.operation.selectedWaypointId,
      rp: sim.operation.reversal.pendingConfirmed,
      cm: leaderSample.costMultiplier.toFixed(2),
      gm: sim.gameMode,
    });
    if (sig === this.lastRenderSignature) return;
    this.lastRenderSignature = sig;

    const actionButtons =
      ctrl.activeTab === 'individual'
        ? INDIVIDUAL_ACTOR_ORDER.map((actorId, idx) => {
            const skills = getIndividualActionsForActor(actorId);
            const selInfo = ctrl.getSelectedSkillForActor(actorId);
            const a = skills[selInfo.index] ?? skills[0];
            const isSelectedActor = ctrl.selectedActorId === actorId;
            const unit = sim.units.find((u) => u.id === actorId);
            const cd = sim.getActionCooldown(a.id);
            const onCd = cd > 0.05;
            const cdPct = onCd ? Math.min(100, Math.round((cd / Math.max(1, a.cooldownSec)) * 100)) : 0;
            const effCost = sim.getEffectiveActionCost(a.cost);
            const costLabel = effCost !== a.cost ? `${effCost} (基${a.cost})` : `${a.cost}`;
            const alreadyInDraft = sim.actionQueue.draft.some((e) => e.actorId === actorId);

            const hpTag = unit ? `HP ${unit.hp}/${unit.maxHp}` : actorId;
            const cdBadge = onCd
              ? `<span class="cd-badge active">CD ${cd.toFixed(1)}s (選択不可)</span>`
              : `<span class="cd-badge ready">READY</span>`;
            const cdBar = onCd
              ? `<div class="cd-bar-track"><div class="cd-bar-fill" style="width:${cdPct}%"></div></div>`
              : '';

            const slotDots = skills
              .map(
                (sk, sIdx) =>
                  `<span class="skill-dot ${sIdx === selInfo.index ? 'active' : ''}" data-action="select-act" data-id="${sk.id}" title="${sk.name}"></span>`,
              )
              .join('');

            return `
              <div class="cmd-btn ${isSelectedActor ? 'selected' : ''} ${onCd ? 'on-cooldown' : ''} ${alreadyInDraft ? 'unaffordable' : ''}" data-action="select-act" data-id="${a.id}">
                <div class="cmd-btn-top">
                  <span class="cmd-key">[${idx + 1}]</span>
                  <strong>${actorId} ${a.name}</strong>
                  <span class="cmd-cost">${costLabel}</span>
                </div>
                <div class="skill-switch-row">
                  <button class="mini-btn" data-action="cycle-skill" data-actor="${actorId}" data-delta="-1">◀</button>
                  <span class="skill-slot-label">技 ${selInfo.index + 1}/${selInfo.total}</span>
                  <div class="skill-dots">${slotDots}</div>
                  <button class="mini-btn" data-action="cycle-skill" data-actor="${actorId}" data-delta="1">▶</button>
                </div>
                <div class="cmd-desc">${a.description}</div>
                <div class="cmd-meta-row">
                  <span class="cmd-meta">${hpTag}${alreadyInDraft ? ' • 積込済' : ''}</span>
                  ${cdBadge}
                </div>
                ${cdBar}
              </div>
            `;
          }).join('')
        : GLOBAL_ACTIONS.map((a, idx) => {
            const selected = ctrl.selectedActionDefId === a.id ? 'selected' : '';
            const cd = sim.getActionCooldown(a.id);
            const onCd = cd > 0.05;
            const cdPct = onCd ? Math.min(100, Math.round((cd / Math.max(1, a.cooldownSec)) * 100)) : 0;
            const effCost = sim.getEffectiveActionCost(a.cost);
            const costLabel = effCost !== a.cost ? `${effCost} (基${a.cost})` : `${a.cost}`;
            const alreadyInDraft =
              a.scope === 'GlobalCombo'
                ? sim.actionQueue.draft.some((e) => e.kind === 'GlobalCombo')
                : false;

            const cdBadge = onCd
              ? `<span class="cd-badge active">CD ${cd.toFixed(1)}s (選択不可)</span>`
              : `<span class="cd-badge ready">READY</span>`;
            const cdBar = onCd
              ? `<div class="cd-bar-track"><div class="cd-bar-fill" style="width:${cdPct}%"></div></div>`
              : '';

            return `
              <button class="cmd-btn ${selected} ${onCd ? 'on-cooldown' : ''} ${alreadyInDraft ? 'unaffordable' : ''}" data-action="select-act" data-id="${a.id}">
                <div class="cmd-btn-top">
                  <span class="cmd-key">[${idx + 1}]</span>
                  <strong>${a.name}</strong>
                  <span class="cmd-cost">${costLabel}</span>
                </div>
                <div class="cmd-desc">${a.description}</div>
                <div class="cmd-meta-row">
                  <span class="cmd-meta">全体指示${alreadyInDraft ? ' • 積込済' : ''}</span>
                  ${cdBadge}
                </div>
                ${cdBar}
              </button>
            `;
          }).join('');

    const aliveEnemies = sim.enemies.filter((e) => e.isAlive);
    const enemyList = aliveEnemies
      .map((e) => {
        const sel = ctrl.selectedEnemyId === e.id ? 'selected' : '';
        return `
          <button class="pick-chip ${sel}" data-action="select-enemy" data-id="${e.id}">
            <span>${e.id}</span>
            <span>${Math.round(e.hpRatio * 100)}%</span>
          </button>
        `;
      })
      .join('');

    const queueRows = preview.entries
      .map((p, idx) => {
        const notes = p.synergyNotes.map((n) => `<span class="q-note">${n}</span>`).join('');
        const warns = p.warnings.map((w) => `<span class="q-warn">⚠ ${w}</span>`).join('');
        const dmg = p.estimatedDamage !== null ? `<span class="q-dmg">約${p.estimatedDamage}</span>` : '';
        return `
          <div class="queue-item">
            <div class="queue-item-top">
              <span class="q-idx">${idx + 1}.</span>
              <strong>${p.actorLabel} ${p.actionName}</strong>
              ${dmg}
              <span class="cmd-cost">${p.cost}</span>
            </div>
            <div class="queue-item-tags">${notes}${warns}</div>
            <div class="queue-item-ops">
              <button class="mini-btn" data-action="move-up" data-idx="${idx}">↑</button>
              <button class="mini-btn" data-action="move-down" data-idx="${idx}">↓</button>
              <button class="mini-btn danger" data-action="remove" data-idx="${idx}">削除</button>
            </div>
          </div>
        `;
      })
      .join('');

    const statusMsg = ctrl.lastNotice
      ? `<span class="cmd-status confirmed">${ctrl.lastNotice}</span>`
      : selectedCd > 0.05
        ? `<span class="cmd-status invalid">選択中の技はCD中 (${selectedCd.toFixed(1)}s) のため追加できません</span>`
        : `<span class="cmd-status ready">[E / Space / □ / ×] で即時追加 • 確定操作不要（Shift離すとそのまま戦闘へ）</span>`;

    const isStrategyTab = isOp && ctrl.activeTab === 'strategy';
    const leftDockClass = isStrategyTab ? 'cmd-left-dock strategy-wide' : 'cmd-left-dock';

    this.root.innerHTML = `
      <div class="command-hud-shell">
        <div class="cmd-top-bar">
          <div class="cmd-title-group">
            <span class="cmd-pause-pill">TACTICAL QUEUE</span>
            <span class="cmd-energy-pill">
              Energy ${Math.floor(sim.commandEnergy.value)}/${sim.commandEnergy.max}
              • 予約見込 ${preview.totalCost}
              • 残 ${preview.remainingEnergy}
              ${isOp ? `• 消費×${leaderSample.costMultiplier.toFixed(2)}` : ''}
            </span>
          </div>
          <div class="cmd-status-group">${statusMsg}</div>
          <div class="cmd-top-actions">
            <button class="btn-confirm" data-action="add" ${selectedCd > 0.05 || isStrategyTab ? 'disabled' : ''}>キュー追加 [E / Space]</button>
            <button class="btn-cancel" data-action="reset">キューリセット [Q / 右クリック]</button>
          </div>
        </div>

        <aside class="${leftDockClass}">
          <div class="tab-nav-hint">[L1 / Z] ◀ タブ切替 ▶ [R1 / C]</div>
          <div class="tab-row ${isOp ? 'three-tabs' : ''}">
            <button class="tab-btn ${ctrl.activeTab === 'individual' ? 'active' : ''}" data-action="tab" data-tab="individual">個別技 (9×3)</button>
            <button class="tab-btn ${ctrl.activeTab === 'global' ? 'active' : ''}" data-action="tab" data-tab="global">全体指示 (5)</button>
            ${isOp ? `<button class="tab-btn ${ctrl.activeTab === 'strategy' ? 'active' : ''}" data-action="tab" data-tab="strategy">作戦マップ</button>` : ''}
          </div>
          ${
            isStrategyTab
              ? renderStrategyMapTab(sim)
              : `
                <div class="dock-heading">敵ターゲット [Tab / △]</div>
                <div class="chip-row" style="margin-bottom:8px;">${enemyList || '<span class="muted">生存敵なし</span>'}</div>
                <div class="cmd-list">${actionButtons}</div>
              `
          }
        </aside>

        <aside class="cmd-right-dock">
          <div class="dock-header-row">
            <div class="dock-heading" style="margin:0;">積込キュー (${preview.entries.length}/12 • 自動キープ)</div>
            <button class="mini-btn danger" data-action="reset">リセット</button>
          </div>
          <div class="queue-list">
            ${queueRows || '<div class="muted" style="font-size:11px;padding:8px 0;">左から技を選び [E / Space] で積んでください（確定不要）</div>'}
          </div>
        </aside>

        <div class="cmd-bottom-bar">
          <span>[W/S・↑/↓] ${isStrategyTab ? '拠点選択' : ctrl.activeTab === 'individual' ? 'キャラ選択' : '全体指示選択'}</span>
          ${ctrl.activeTab === 'individual' ? '<span>[A/D・←/→] 固有技切替(3種)</span>' : ''}
          <span>[L1/R1・Z/C] タブ切替</span>
          <span>[E/Space/□/×] ${isStrategyTab ? '目的マーカー' : '追加(即キープ)'}</span>
          <span>[Q/右クリック/○] リセット</span>
          <span>[Shift/L2] 離すと戦闘へ</span>
        </div>
      </div>
    `;

    const focusedBtn = this.root.querySelector<HTMLElement>('.cmd-left-dock .cmd-btn.selected');
    focusedBtn?.scrollIntoView({ block: 'nearest' });
  }
}
