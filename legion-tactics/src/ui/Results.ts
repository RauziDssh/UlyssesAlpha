import type { EvaluationMode } from '../config/balance';
import type { Simulation } from '../core/Simulation';

export interface StartConfig {
  seed: number;
  mode: EvaluationMode;
  zocEnabled: boolean;
  hpPenaltyEnabled: boolean;
}

export class ResultsOverlay {
  private root: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  hide(): void {
    this.root.innerHTML = '';
    this.root.classList.add('hidden');
  }

  showStartScreen(initial: StartConfig, onStart: (cfg: StartConfig) => void): void {
    this.root.classList.remove('hidden');
    this.root.innerHTML = `
      <div class="modal-card">
        <h1>Assault Lily: Legion Tactics</h1>
        <p class="subtitle">リーダーレス型アクションRTS — MVPプロトタイプ v0.1</p>

        <div class="controls-grid">
          <div><strong>WASD / 左スティック</strong>: 部隊移動</div>
          <div><strong>マウス / 右スティック</strong>: 照準</div>
          <div><strong>左クリック / R2</strong>: レギオンコンボ</div>
          <div><strong>右クリック / R1</strong>: パリィ / 防御</div>
          <div><strong>Space / ×</strong>: コンテキスト回避</div>
          <div><strong>1–4 / 十字キー</strong>: 戦術指示 (HOLD/PUSH/FLANK/SPREAD)</div>
          <div><strong>ホイール / L2+右スティック</strong>: ズーム</div>
          <div><strong>Esc / OPTIONS</strong>: ポーズ | <strong>F3 / \`</strong>: デバッグ</div>
        </div>

        <div class="form-grid">
          <label>評価モード
            <select id="start-mode">
              <option value="D" ${initial.mode === 'D' ? 'selected' : ''}>D: フル操作（戦術＋アクション）</option>
              <option value="A" ${initial.mode === 'A' ? 'selected' : ''}>A: 完全自律（入力無効・初期HOLD）</option>
              <option value="B" ${initial.mode === 'B' ? 'selected' : ''}>B: RTSのみ（戦術・移動のみ）</option>
              <option value="C" ${initial.mode === 'C' ? 'selected' : ''}>C: アクションのみ（初期HOLD）</option>
            </select>
          </label>
          <label>乱数シード
            <input id="start-seed" type="number" value="${initial.seed}" />
          </label>
          <label class="check-row">
            <input id="start-zoc" type="checkbox" ${initial.zocEnabled ? 'checked' : ''} /> ZOC仮想前線を有効化
          </label>
          <label class="check-row">
            <input id="start-hppen" type="checkbox" ${initial.hpPenaltyEnabled ? 'checked' : ''} /> HP低下ペナルティを有効化
          </label>
        </div>

        <div class="modal-actions">
          <button id="btn-start" class="btn-primary">出撃開始</button>
        </div>
      </div>
    `;

    this.root.querySelector('#btn-start')!.addEventListener('click', () => {
      const mode = (this.root.querySelector('#start-mode') as HTMLSelectElement).value as EvaluationMode;
      const seed = Number((this.root.querySelector('#start-seed') as HTMLInputElement).value) || 12345;
      const zocEnabled = (this.root.querySelector('#start-zoc') as HTMLInputElement).checked;
      const hpPenaltyEnabled = (this.root.querySelector('#start-hppen') as HTMLInputElement).checked;
      this.hide();
      onStart({ seed, mode, zocEnabled, hpPenaltyEnabled });
    });
  }

  showPauseScreen(onResume: () => void, onRetry: () => void, onMenu: () => void): void {
    this.root.classList.remove('hidden');
    this.root.innerHTML = `
      <div class="modal-card modal-compact">
        <h2>PAUSED</h2>
        <div class="modal-actions">
          <button id="btn-resume" class="btn-primary">再開</button>
          <button id="btn-retry" class="btn-secondary">リトライ</button>
          <button id="btn-menu" class="btn-secondary">タイトルへ</button>
        </div>
      </div>
    `;
    this.root.querySelector('#btn-resume')!.addEventListener('click', () => {
      this.hide();
      onResume();
    });
    this.root.querySelector('#btn-retry')!.addEventListener('click', () => {
      this.hide();
      onRetry();
    });
    this.root.querySelector('#btn-menu')!.addEventListener('click', () => {
      onMenu();
    });
  }

  showResultsScreen(sim: Simulation, onRetry: () => void, onMenu: () => void): void {
    const r = sim.telemetry.getReport(sim.units);
    this.root.classList.remove('hidden');
    this.root.innerHTML = `
      <div class="modal-card">
        <h2 class="${r.victory ? 'text-victory' : 'text-defeat'}">
          ${r.victory ? 'MISSION CLEAR' : 'MISSION FAILED'}
        </h2>
        <p class="subtitle">Mode ${r.mode} | Seed ${r.seed} | 経過 ${r.elapsedSec.toFixed(1)}s | 生存 ${r.unitsRemaining}/9</p>

        <div class="results-grid">
          <div>クリアウェーブ: <strong>${r.wavesCleared} / ${sim.waves.length}</strong></div>
          <div>総被ダメージ: <strong>${r.totalDamageTaken}</strong></div>
          <div>後衛被ダメージ: <strong>${r.backlineDamageTaken}</strong></div>
          <div>前線突破回数: <strong>${r.frontlineBreaches}</strong></div>
          <div>累計拘束時間: <strong>${r.totalBindTimeSec}s</strong></div>
          <div>最大コンボ: <strong>${r.maxComboChain} (${r.comboParticipantCount}人)</strong></div>
          <div>コンボ入力/不発: <strong>${r.comboInputs} / ${r.comboMisfires}</strong></div>
          <div>パリィ/回避成功: <strong>${r.parrySuccesses} / ${r.evadeSuccesses}</strong></div>
          <div>Anchor反転/逸脱: <strong>${r.directionReversalsByRole.anchor}回 / ${r.anchorDeviationTimeSec}s</strong></div>
          <div>戦術指揮回数: <strong>${r.tacticalCommandCount}</strong></div>
        </div>

        <div class="modal-actions">
          <button id="btn-export-json" class="btn-secondary">JSON保存</button>
          <button id="btn-export-csv" class="btn-secondary">CSV保存</button>
          <button id="btn-retry" class="btn-primary">リトライ</button>
          <button id="btn-menu" class="btn-secondary">設定へ</button>
        </div>
      </div>
    `;

    this.root.querySelector('#btn-export-json')!.addEventListener('click', () => {
      this.downloadText(`legion-result-mode${r.mode}-seed${r.seed}.json`, sim.telemetry.toJSON(sim.units), 'application/json');
    });
    this.root.querySelector('#btn-export-csv')!.addEventListener('click', () => {
      this.downloadText(`legion-result-mode${r.mode}-seed${r.seed}.csv`, sim.telemetry.toCSV(sim.units), 'text/csv');
    });
    this.root.querySelector('#btn-retry')!.addEventListener('click', () => {
      this.hide();
      onRetry();
    });
    this.root.querySelector('#btn-menu')!.addEventListener('click', () => {
      onMenu();
    });
  }

  private downloadText(filename: string, content: string, mime: string): void {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
}
