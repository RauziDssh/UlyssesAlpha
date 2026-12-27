import type { Simulation } from '../core/Simulation';
import { FrontlineSystem } from '../legion/FrontlineSystem';
import { TACTICAL_COMMANDS, TACTICAL_COMMAND_ORDER } from '../legion/TacticalCommand';
import type { TacticalCommandType } from '../config/balance';

export class HUD {
  private root: HTMLElement;
  private onCommandClick: (cmd: TacticalCommandType) => void;
  private onToggleDebug: () => void;
  private onTogglePause: () => void;
  private onToggleMute: () => void;

  private waveEl!: HTMLElement;
  private timeEl!: HTMLElement;
  private comboEl!: HTMLElement;
  private bossBarWrap!: HTMLElement;
  private bossBarFill!: HTMLElement;
  private bossStatusEl!: HTMLElement;
  private frontlineEl!: HTMLElement;
  private formationEl!: HTMLElement;
  private defenseEl!: HTMLElement;
  private candidateEl!: HTMLElement;
  private squadStripEl!: HTMLElement;
  private padBadgeEl!: HTMLElement;
  private modeBadgeEl!: HTMLElement;
  private leaderStatusEl!: HTMLElement;
  private controlsGuideEl!: HTMLElement;
  private parryBannerEl!: HTMLElement;
  private heavyAlertEl!: HTMLElement;
  private parryFeedbackTimer = 0;
  private parryFeedbackText = '';
  private parryFeedbackClass = '';
  private lastGuideKey = '';
  private cmdButtons = new Map<TacticalCommandType, HTMLButtonElement>();
  private misfireBannerEl!: HTMLElement;
  private misfireTimer = 0;

  constructor(
    root: HTMLElement,
    callbacks: {
      onCommandClick: (cmd: TacticalCommandType) => void;
      onToggleDebug: () => void;
      onTogglePause: () => void;
      onToggleMute: () => void;
    },
  ) {
    this.root = root;
    this.onCommandClick = callbacks.onCommandClick;
    this.onToggleDebug = callbacks.onToggleDebug;
    this.onTogglePause = callbacks.onTogglePause;
    this.onToggleMute = callbacks.onToggleMute;
    this.mount();
  }

  private mount(): void {
    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-card hud-wave-group">
          <div class="hud-title-row">
            <span id="hud-wave" class="hud-title">WAVE 1 / 4</span>
            <span id="hud-mode-badge" class="mode-badge mode-leader">LEADER COMBAT</span>
          </div>
          <div id="hud-time" class="hud-time">08:00</div>
          <div id="hud-leader-status" class="leader-status"></div>
        </div>

        <div id="hud-boss-wrap" class="hud-card hud-boss hidden">
          <div class="hud-boss-header">
            <span>GIGA-CLASS HUGE</span>
            <span id="hud-boss-status"></span>
          </div>
          <div class="hud-bar-bg">
            <div id="hud-boss-fill" class="hud-bar-fill boss-fill"></div>
          </div>
        </div>

        <div class="hud-top-right">
          <div id="hud-combo" class="hud-card hud-combo">
            <div class="combo-num">0</div>
            <div class="combo-label">LEGION CHAIN</div>
          </div>
          <div class="hud-toolbar">
            <span id="hud-pad-badge" class="badge">KBM</span>
            <button id="btn-mute" class="btn-mini" title="Mute SE">SE</button>
            <button id="btn-debug" class="btn-mini" title="Debug Overlay (F3 / \`)">DBG</button>
            <button id="btn-pause" class="btn-mini" title="Pause (Esc)">II</button>
          </div>
        </div>
      </div>

      <div class="hud-center-banners">
        <div id="hud-heavy-alert" class="heavy-alert hidden">HEAVY ATTACK INCOMING</div>
        <div id="hud-parry-banner" class="parry-banner hidden">LEGION PARRY</div>
        <div id="hud-misfire" class="misfire-banner hidden">NO TARGET / NO CANDIDATE</div>
      </div>

      <div class="hud-bottom-wrap">
        <div id="hud-controls-guide" class="hud-card hud-controls-guide"></div>
        <div class="hud-bottom">
          <div class="hud-card hud-tactics">
            <div class="tactics-row" id="hud-tactics-row"></div>
            <div class="status-row">
              <span>陣形: <strong id="hud-formation" class="form-normal">通常陣形</strong></span>
              <span>前線: <strong id="hud-frontline">STABLE</strong></span>
              <span>防御余力: <strong id="hud-defense">100%</strong></span>
              <span>次コンボ候補: <strong id="hud-candidate">--</strong></span>
            </div>
          </div>
          <div id="hud-squad-strip" class="hud-card hud-squad-strip"></div>
        </div>
      </div>
    `;

    this.waveEl = this.root.querySelector('#hud-wave')!;
    this.timeEl = this.root.querySelector('#hud-time')!;
    this.comboEl = this.root.querySelector('#hud-combo')!;
    this.bossBarWrap = this.root.querySelector('#hud-boss-wrap')!;
    this.bossBarFill = this.root.querySelector('#hud-boss-fill')!;
    this.bossStatusEl = this.root.querySelector('#hud-boss-status')!;
    this.formationEl = this.root.querySelector('#hud-formation')!;
    this.frontlineEl = this.root.querySelector('#hud-frontline')!;
    this.defenseEl = this.root.querySelector('#hud-defense')!;
    this.candidateEl = this.root.querySelector('#hud-candidate')!;
    this.squadStripEl = this.root.querySelector('#hud-squad-strip')!;
    this.padBadgeEl = this.root.querySelector('#hud-pad-badge')!;
    this.modeBadgeEl = this.root.querySelector('#hud-mode-badge')!;
    this.leaderStatusEl = this.root.querySelector('#hud-leader-status')!;
    this.controlsGuideEl = this.root.querySelector('#hud-controls-guide')!;
    this.parryBannerEl = this.root.querySelector('#hud-parry-banner')!;
    this.heavyAlertEl = this.root.querySelector('#hud-heavy-alert')!;
    this.misfireBannerEl = this.root.querySelector('#hud-misfire')!;
    this.renderControlsGuide(false, 'LeaderCombat');

    const tacticsRow = this.root.querySelector('#hud-tactics-row')!;
    for (const cmd of TACTICAL_COMMAND_ORDER) {
      const meta = TACTICAL_COMMANDS[cmd];
      const btn = document.createElement('button');
      btn.className = 'tactic-btn';
      btn.innerHTML = `<span class="key-hint">[${meta.keyHint}/${meta.padHint}]</span> ${meta.label}`;
      btn.addEventListener('click', () => this.onCommandClick(cmd));
      tacticsRow.appendChild(btn);
      this.cmdButtons.set(cmd, btn);
    }

    this.root.querySelector('#btn-debug')!.addEventListener('click', () => this.onToggleDebug());
    this.root.querySelector('#btn-pause')!.addEventListener('click', () => this.onTogglePause());
    const muteBtn = this.root.querySelector('#btn-mute')!;
    muteBtn.addEventListener('click', () => {
      this.onToggleMute();
      muteBtn.classList.toggle('muted');
    });
  }

  flashMisfire(reason: string): void {
    const label =
      reason === 'no_target'
        ? 'AIM TARGET NONE'
        : reason === 'no_eligible_unit'
          ? 'NO ELIGIBLE LILY'
          : 'COMBO MISFIRE';
    this.misfireBannerEl.textContent = label;
    this.misfireBannerEl.classList.remove('hidden');
    this.misfireTimer = 0.55;
  }

  flashParryStatus(kind: 'window' | 'success' | 'miss', unitId?: string): void {
    if (kind === 'window') {
      this.parryFeedbackText = 'LEGION PARRY 受付中';
      this.parryFeedbackClass = 'parry-window';
      this.parryFeedbackTimer = 0.22;
    } else if (kind === 'success') {
      this.parryFeedbackText = `LEGION PARRY 成功 (${unitId ?? 'LEGION'})`;
      this.parryFeedbackClass = 'parry-success';
      this.parryFeedbackTimer = 0.55;
    } else {
      this.parryFeedbackText = 'PARRY 不成立';
      this.parryFeedbackClass = 'parry-miss';
      this.parryFeedbackTimer = 0.4;
    }
  }

  private renderControlsGuide(gamepadConnected: boolean, mode: 'LeaderCombat' | 'LegionTactical'): void {
    this.lastGuideKey = `${gamepadConnected ? 'P' : 'K'}_${mode}`;
    const items =
      mode === 'LeaderCombat'
        ? gamepadConnected
          ? [
              ['Lスティック', 'リーダー移動'],
              ['Rスティック', 'カメラ旋回'],
              ['R2', '個人3段攻撃'],
              ['R1', '個人パリィ'],
              ['×', '個人回避'],
              ['L2長押し', '戦術モードへ'],
              ['OPTIONS', 'ポーズ'],
            ]
          : [
              ['WASD', 'リーダー移動'],
              ['マウス / Q・E', 'カメラ旋回'],
              ['左クリック', '個人3段攻撃'],
              ['右クリック', '個人パリィ'],
              ['Space', '個人回避'],
              ['Shift長押し', '戦術モードへ'],
              ['Esc', 'ポーズ'],
            ]
        : gamepadConnected
          ? [
              ['L2維持', '戦術モード中'],
              ['Lスティック', '部隊移動'],
              ['Rスティック', '照準'],
              ['R2', 'レギオンコンボ'],
              ['×', '部隊回避'],
              ['十字', '戦術切替'],
            ]
          : [
              ['Shift維持', '戦術モード中'],
              ['WASD', '部隊移動'],
              ['マウス', '照準'],
              ['左クリック', 'レギオンコンボ'],
              ['Space', '部隊回避'],
              ['1–4', '戦術切替'],
              ['ホイール', 'ズーム'],
            ];

    this.controlsGuideEl.innerHTML = items
      .map(([key, action]) => `<span class="ctrl-item"><kbd>${key}</kbd>${action}</span>`)
      .join('');
  }

  update(sim: Simulation, dt: number, gamepadConnected: boolean): void {
    if (this.misfireTimer > 0) {
      this.misfireTimer -= dt;
      if (this.misfireTimer <= 0) {
        this.misfireBannerEl.classList.add('hidden');
      }
    }

    if (this.parryFeedbackTimer > 0) {
      this.parryFeedbackTimer -= dt;
      this.parryBannerEl.textContent = this.parryFeedbackText;
      this.parryBannerEl.className = `parry-banner ${this.parryFeedbackClass}`;
      if (this.parryFeedbackTimer <= 0) {
        this.parryBannerEl.classList.add('hidden');
      }
    }

    // Heavy attack telegraph alert (prioritized in HUD, no per-character QTE buttons)
    const heavyAtk = sim.activeAttacks.find(
      (a) => !a.resolved && !a.parried && a.sourceKind === 'enemy' && a.isHeavy,
    );
    if (heavyAtk) {
      const remSec = Math.max(0, (heavyAtk.hitTick - sim.tick) / sim.config.tickRate);
      this.heavyAlertEl.textContent = heavyAtk.parryable
        ? `強攻撃予兆 [パリィ可] ${remSec.toFixed(1)}s`
        : `広範囲強攻撃 [回避 / 散開] ${remSec.toFixed(1)}s`;
      this.heavyAlertEl.className = `heavy-alert ${heavyAtk.parryable ? 'heavy-parryable' : 'heavy-aoe'}`;
    } else {
      this.heavyAlertEl.classList.add('hidden');
    }

    // Wave & Time
    const waveNum = sim.getCurrentWaveNumber();
    const aliveCount = sim.enemies.filter((e) => e.isAlive).length + sim.pendingSpawns.length;
    if (sim.intermissionTimer > 0) {
      this.waveEl.textContent = `NEXT WAVE IN ${sim.intermissionTimer.toFixed(1)}s`;
    } else {
      this.waveEl.textContent = `WAVE ${waveNum} / ${sim.waves.length}  (敵 ${aliveCount})`;
    }

    const mins = Math.floor(sim.remainingTimeSec / 60);
    const secs = Math.floor(sim.remainingTimeSec % 60);
    this.timeEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    // Boss HP
    const boss = sim.getBoss();
    if (boss) {
      this.bossBarWrap.classList.remove('hidden');
      this.bossBarFill.style.width = `${Math.round(boss.hpRatio * 100)}%`;
      this.bossStatusEl.textContent =
        boss.armorExposedTimer > 0
          ? `ARMOR EXPOSED (${boss.armorExposedTimer.toFixed(1)}s)`
          : boss.state === 'stagger'
            ? 'STAGGERED!'
            : `${Math.ceil(boss.hp)} / ${boss.maxHp}`;
    } else {
      this.bossBarWrap.classList.add('hidden');
    }

    // Combo
    const chain = sim.legion.comboState.chainCount;
    const partCount = sim.legion.comboState.participantsInChain.size;
    this.comboEl.innerHTML = `
      <div class="combo-num ${chain >= 5 ? 'combo-hot' : ''}">${chain}</div>
      <div class="combo-label">CHAIN (${partCount}人参加)</div>
    `;

    // Mode badge, Leader status & always-visible mode-specific controls guide
    const cMode = sim.legion.combatMode;
    this.modeBadgeEl.textContent =
      cMode === 'LeaderCombat' ? 'LEADER COMBAT (A2)' : 'LEGION TACTICAL';
    this.modeBadgeEl.className = `mode-badge ${cMode === 'LeaderCombat' ? 'mode-leader' : 'mode-tactical'}`;

    const leader = sim.getLeader();
    if (leader && sim.config.v04.enabled) {
      const parryReady = leader.leaderParryCooldown <= 0 ? 'OK' : `${leader.leaderParryCooldown.toFixed(1)}s`;
      const evadeReady = leader.leaderEvadeCooldown <= 0 ? 'OK' : `${leader.leaderEvadeCooldown.toFixed(1)}s`;
      this.leaderStatusEl.textContent = `A2 HP ${Math.ceil(leader.hp)}/${leader.maxHp} | パリィ:${parryReady} | 回避:${evadeReady}`;
    } else {
      this.leaderStatusEl.textContent = '';
    }

    this.padBadgeEl.textContent = gamepadConnected ? 'PAD' : 'KBM';
    this.padBadgeEl.classList.toggle('badge-active', gamepadConnected);
    const guideKey = `${gamepadConnected ? 'P' : 'K'}_${cMode}`;
    if (this.lastGuideKey !== guideKey) {
      this.renderControlsGuide(gamepadConnected, cMode);
    }

    // Tactical buttons
    for (const [cmd, btn] of this.cmdButtons) {
      btn.classList.toggle('active', sim.legion.command === cmd);
    }

    // Formation mode & Frontline & Defense Reserve
    const fm = sim.legion.formationMode;
    this.formationEl.textContent =
      fm === 'ring_defense' ? '全周防御 RING' : fm === 'transitioning' ? '陣形遷移中' : '通常陣形';
    this.formationEl.className = `form-${fm}`;

    const anchors = sim.units.filter((u) => u.role === 'anchor');
    const flStatus = FrontlineSystem.summarizeFrontline(anchors);
    this.frontlineEl.textContent = flStatus.toUpperCase();
    this.frontlineEl.className = `status-${flStatus}`;

    const defReserve = Math.round(FrontlineSystem.defenseReserveRatio(anchors) * 100);
    this.defenseEl.textContent = `${defReserve}%`;

    const topCand = sim.topComboCandidate;
    this.candidateEl.textContent = topCand
      ? `${topCand.unit.id} (${topCand.unit.role.toUpperCase()})`
      : '--';

    // Compact 9-unit strip
    this.squadStripEl.innerHTML = sim.units
      .map((u) => {
        const hpPct = Math.round(u.hpRatio * 100);
        const isCand = topCand?.unit.id === u.id;
        const cd = u.comboRecovery > 0 ? `${u.comboRecovery.toFixed(1)}s` : '';
        return `<div class="unit-chip role-${u.role} ${isCand ? 'unit-cand' : ''}">
          <div class="chip-head"><span>${u.id}</span><span>${cd || u.state.slice(0, 4)}</span></div>
          <div class="chip-bar"><div class="chip-fill" style="width:${hpPct}%"></div></div>
        </div>`;
      })
      .join('');
  }
}
