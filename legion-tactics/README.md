# Assault Lily: Legion Tactics — MVP Prototype (v0.1)

非公式二次創作・リーダーレス型アクションRTS 戦闘プロトタイプ。  
`assault_lily_legion_mvp_spec.md` に基づくブラウザ3D（TypeScript / Vite / Three.js / WebGL 2 / Vitest）実装。

## 起動・ビルド・テスト手順

前提: Node.js 20+ / npm

```bash
cd legion-tactics
npm install
```

- **開発サーバー起動**
  ```bash
  npm run dev
  ```
  起動後、表示される URL（既定: `http://localhost:5173`）をブラウザで開く。
- **本番ビルド（型チェック＋バンドル）**
  ```bash
  npm run build
  ```
- **単体・統合・受け入れテスト実行（ヘッドレス）**
  ```bash
  npm test
  ```

## 操作方法（暫定割当）

| 操作 | KBM | DualSense（標準マッピング） |
|---|---|---|
| 部隊移動 | `WASD` | 左スティック |
| 照準 | マウス地面レイキャスト | 右スティック方向（中立時保持） |
| レギオンコンボ | 左クリック（押下エッジ） | `R2`（閾値 0.5・押下エッジ） |
| パリィ / 防御 | 右クリック | `R1` |
| コンテキスト回避 | `Space` | `×` |
| 前線維持 HOLD | `1` | 十字上 |
| 前線押し上げ PUSH | `2` | 十字下 |
| 側面展開 FLANK | `3` | 十字右 |
| 散開・再編 SPREAD | `4` | 十字左 |
| ズーム | マウスホイール | `L2`＋右スティック |
| ポーズ | `Esc` | `OPTIONS` |
| デバッグ表示切替 | `F3` / `` ` `` | — |

## モジュール構成

```text
legion-tactics/
  src/
    core/        GameLoop.ts Simulation.ts EventBus.ts Math2D.ts Random.ts
    legion/      LegionController.ts FormationSystem.ts FrontlineSystem.ts TacticalCommand.ts
    combat/      ComboSystem.ts ParrySystem.ts EvadeSystem.ts DamageSystem.ts TargetSelector.ts
    ai/          AnchorAI.ts StrikerAI.ts ShooterAI.ts HugeAI.ts
    entities/    Unit.ts Enemy.ts AttackInstance.ts
    input/       InputSystem.ts KeyboardMouse.ts Gamepad.ts
    rendering/   SceneRenderer.ts Effects.ts CameraController.ts SoundEffects.ts
    ui/          HUD.ts Results.ts
    debug/       DebugOverlay.ts Telemetry.ts
    config/      balance.ts formations.ts waves.ts
  tests/
    determinism_and_formation.test.ts
    combo.test.ts
    defense.test.ts
    rules_and_input.test.ts
    evaluation_modes.test.ts
    baseline_eval.test.ts
```

## 4条件評価・ベースライン実測結果（ヘッドレス）

- **計測環境**: Windows / Node.js v24.13.1 / Vitest 3.2.7（60Hz固定ステップ・ヘッドレス実行）
- **条件**: 固定シード `2026`、全4ウェーブ（制限時間 480秒）、暫定パラメータ（`src/config/balance.ts`）

| 条件 | 勝利 | クリアWave | 経過秒 | 総被ダメ | 後衛被ダメ | 突破数 | 拘束秒 | 最大Chain | パリィ | 回避 | Anchor反転 | 1tick処理(µs) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Mode A（完全自律・ZOC ON） | 敗北(時間) | 3/4 | 480.0 | 10785.8 | 4566.8 | 63 | 721.1 | 0 | 0 | 31 | 25 | 20 |
| Mode A（完全自律・ZOC OFF） | 敗北(時間) | 3/4 | 480.0 | 8134.8 | 5769.1 | 79 | 0.0 | 0 | 0 | 37 | 9 | 12 |
| Mode B（RTSスクリプトのみ） | 敗北(時間) | 2/4 | 480.0 | 19523.8 | 10076.1 | 52 | 1356.8 | 0 | 0 | 90 | 0 | 18 |
| Mode C（アクションのみ） | 勝利 | 4/4 | 238.9 | 516.5 | 203.0 | 46 | 422.7 | 210 | 364 | 0 | 11 | 16 |
| Mode D（フル操作スクリプト） | 勝利 | 4/4 | 234.5 | 108.7 | 85.6 | 52 | 483.6 | 133 | 410 | 0 | 10 | 13 |

### 確認できた挙動
- **自律性**: Mode A（入力ゼロ）で Wave 1〜3 を自律突破可能（9人全員残存）。
- **前線ZOCの価値**: 同一シードで ZOC ON 時は OFF 時に比べ後衛（Shooter）被ダメージが約 21% 減少、突破数も減少。
- **戦術のトレードオフ**: Mode B の機械的な `SPREAD` 連打は ZOC 防御力低下により被ダメージを悪化させる一方、Mode D では適切な回避・コンボとの併用で Mode C 対比の総被ダメージを約 79% 低減。
- **再現性・決定論**: 同一シード＋同一入力で完全一致することを単体テストで確認済み。
- **シミュレーション負荷**: 1tick（60Hz）あたり 12〜20 µs（0.02 ms 未満）。

## 既知の問題・未検証事項

- **DualSense 実機検証は未実施**: `Gamepad.ts` はブラウザ標準 Gamepad API マッピングに基づき実装・単体テスト（モックスナップショット）済みですが、実機 DualSense での接続・軸極性・トリガー閾値の確認は未実施です。
- **1080p/60fps の実ブラウザ描画計測は未実施**: ヘッドレスのシミュレーション負荷（< 0.02 ms/tick）および本番ビルドの成功は確認済みですが、実機 GPU・ブラウザ上での 1080p フレーム時間計測および人間のプレイテストは未実施です。
- **暫定数値の調整余地**: 全バランス数値・陣形オフセット・ウェーブ構成は `src/config/` に集約しています。実プレイの感触に合わせて調整してください。
- **権利・二次創作素材**: 原作素材は一切使用せず、自作プリミティブおよび Web Audio 合成音のみで構築しています。
