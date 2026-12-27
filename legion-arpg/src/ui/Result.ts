import type { EvaluationMode } from '../config/balance';
import { ENCOUNTERS } from '../config/encounters';
import type { GameFieldMode, Simulation } from '../core/Simulation';

export interface ResultOverlayCallbacks {
  onResume: () => void;
  onRestart: (
    evalMode: EvaluationMode,
    startEncounterIndex: number,
    singleEncounter: boolean,
    unlimitedEnergy: boolean,
    gameMode: GameFieldMode,
    strategyEnvironmentEnabled: boolean,
  ) => void;
  onExportJSON: () => void;
  onExportCSV: () => void;
}

/**
 * Handles SystemPause overlay, Victory/Timeout Result screen, Retry, Encounter Select Test Mode,
 * v1.1 Evaluation Mode switcher (+ unlimitedEnergy dev toggle), and Telemetry JSON/CSV export (Section 14 & 17).
 */
export class ResultOverlay {
  private readonly root: HTMLElement;
  private readonly callbacks: ResultOverlayCallbacks;
  private lastSig = '';

  constructor(root: HTMLElement, callbacks: ResultOverlayCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-overlay-action]');
      if (!btn) return;
      const act = btn.dataset.overlayAction;
      if (act === 'resume') {
        this.callbacks.onResume();
      } else if (act === 'restart') {
        const modeSel = this.root.querySelector<HTMLSelectElement>('#eval-mode-select');
        const gameModeSel = this.root.querySelector<HTMLSelectElement>('#game-mode-select');
        const encSel = this.root.querySelector<HTMLSelectElement>('#enc-select');
        const singleChk = this.root.querySelector<HTMLInputElement>('#single-enc-check');
        const unlimChk = this.root.querySelector<HTMLInputElement>('#unlimited-energy-check');
        const stratEnvChk = this.root.querySelector<HTMLInputElement>('#strategy-env-check');
        const mode = (modeSel?.value as EvaluationMode) ?? 'full';
        const gameMode = (gameModeSel?.value as GameFieldMode) ?? 'operation';
        const encIdx = Number(encSel?.value ?? '0');
        const single = Boolean(singleChk?.checked);
        const unlimited = Boolean(unlimChk?.checked);
        const stratEnv = stratEnvChk ? Boolean(stratEnvChk.checked) : true;
        this.callbacks.onRestart(mode, encIdx, single, unlimited, gameMode, stratEnv);
      } else if (act === 'export-json') {
        this.callbacks.onExportJSON();
      } else if (act === 'export-csv') {
        this.callbacks.onExportCSV();
      }
    });
  }

  render(sim: Simulation): void {
    const status = sim.getMatchStatus();
    const isEnd = status === 'victory' || status === 'timeout';
    const isSysPause = sim.modeManager.isSystemPaused();

    if (!isEnd && !isSysPause) {
      if (this.lastSig !== '') {
        this.root.innerHTML = '';
        this.lastSig = '';
      }
      return;
    }

    const sig = `${status}_${isSysPause}_${sim.modeManager.state.systemPauseReason}_${sim.evalMode}_${sim.gameMode}_${sim.operation.strategyEnvironmentEnabled}_${sim.encounterController.encounterIndex}_${sim.config.flags.unlimitedEnergy}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const summary = sim.getTelemetrySummary();
    const title = isEnd
      ? status === 'victory'
        ? sim.gameMode === 'operation'
          ? 'OPERATION COMPLETE — ボス撃破・勢力圏制圧'
          : 'VICTORY — 全エンカウント制覇'
        : 'TIME UP — 作戦時間制限超過'
      : `SYSTEM PAUSE (${sim.modeManager.state.systemPauseReason ?? 'user'})`;

    const controlledCount = sim.operation.nodes.filter((n) => n.state === 'Controlled').length;

    const encOptions = ENCOUNTERS.map(
      (e, idx) =>
        `<option value="${idx}" ${idx === sim.encounterController.encounterIndex ? 'selected' : ''}>${e.name}</option>`,
    ).join('');

    const modeOptions: Array<{ v: EvaluationMode; label: string }> = [
      { v: 'full', label: '全機能 (個別キュー + 全体指示 + 全体コンボ)' },
      { v: 'queue_only', label: '個別キューあり (全体コンボ無効)' },
      { v: 'link_only', label: 'リンクあり (キュー無効)' },
      { v: 'solo_only', label: '個人のみ (キュー/リンク無効)' },
      { v: 'full_auto', label: '完全自律 (リーダーもAI)' },
    ];
    const modeSelectHtml = modeOptions
      .map((m) => `<option value="${m.v}" ${m.v === sim.evalMode ? 'selected' : ''}>${m.label}</option>`)
      .join('');

    this.root.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2>${title}</h2>
          <div class="stats-grid">
            <div><span>戦闘時間 / 停止時間</span><strong>${summary.combatTimeSec.toFixed(1)}s / ${summary.commandPauseTimeSec.toFixed(1)}s</strong></div>
            <div><span>総与ダメ / 被ダメ</span><strong>${summary.totalDamageDealt} / ${summary.totalDamageTaken}</strong></div>
            <div><span>キュー発動 (手動/長押し)</span><strong>${summary.queueStartedManual} / ${summary.queueStartedHold}</strong></div>
            <div><span>キュー失敗 / 状態付与</span><strong>${summary.queueFailedCount} / ${summary.statusAppliedCount}</strong></div>
            <div><span>全体コンボ段数 / 完遂</span><strong>${summary.globalComboSteps} / ${summary.globalComboFinishes}</strong></div>
            <div><span>陣形切替 / 消費Energy</span><strong>${summary.formationChanges} / ${summary.commandEnergySpent}</strong></div>
            <div><span>自律リンク (AI起点)</span><strong>${summary.autoLinkCount} (${summary.aiOriginatedAutoLinkCount})</strong></div>
            <div><span>パリィ成功 / 回避</span><strong>${summary.parrySuccessCount} / ${summary.evadeCount}</strong></div>
            <div><span>マギ侵入 / 予約競合</span><strong>${summary.magiIntrusionCount} / ${summary.reservationConflicts}</strong></div>
            <div><span>Frame p50 / p95</span><strong>${summary.frameTimeP50Ms}ms / ${summary.frameTimeP95Ms}ms</strong></div>
            ${
              sim.gameMode === 'operation'
                ? `<div><span>制圧拠点 / 一時反転回数</span><strong>${controlledCount}/4 / ${sim.operation.reversalUseCount}回</strong></div>`
                : ''
            }
          </div>

          <div class="test-controls">
            <label>ゲームモード:
              <select id="game-mode-select">
                <option value="operation" ${sim.gameMode === 'operation' ? 'selected' : ''}>マギ勢力圏攻略 (v1.2)</option>
                <option value="arena" ${sim.gameMode === 'arena' ? 'selected' : ''}>連続エンカウント検証 (v1.1)</option>
              </select>
            </label>
            <label>評価モード:
              <select id="eval-mode-select">${modeSelectHtml}</select>
            </label>
            <label>開始エンカウント(Arena):
              <select id="enc-select">${encOptions}</select>
            </label>
            <label class="chk-label">
              <input type="checkbox" id="strategy-env-check" ${sim.operation.strategyEnvironmentEnabled ? 'checked' : ''}/>
              勢力圏環境補正ON (v1.2比較フラグ)
            </label>
            <label class="chk-label">
              <input type="checkbox" id="single-enc-check" ${sim.encounterController.singleEncounterMode ? 'checked' : ''}/>
              単一エンカウント検証
            </label>
            <label class="chk-label">
              <input type="checkbox" id="unlimited-energy-check" ${sim.config.flags.unlimitedEnergy ? 'checked' : ''}/>
              ゲージ無制限(開発検証)
            </label>
          </div>

          <div class="modal-actions">
            ${!isEnd ? '<button class="btn-primary" data-overlay-action="resume">再開 [Esc]</button>' : ''}
            <button class="btn-primary" data-overlay-action="restart">リトライ / 設定適用</button>
            <button class="btn-secondary" data-overlay-action="export-json">JSON出力</button>
            <button class="btn-secondary" data-overlay-action="export-csv">CSV出力</button>
          </div>
        </div>
      </div>
    `;
  }
}
