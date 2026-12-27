import type { EnemyKind } from './balance';
import type { Vec2 } from '../core/Math2D';

export interface EnemySpawnSpec {
  kind: EnemyKind;
  position: Vec2;
}

export interface EncounterDefinition {
  id: string;
  name: string;
  description: string;
  enemies: EnemySpawnSpec[];
}

/**
 * 4 sequential encounters (Section 14), max 5 simultaneous enemies:
 * E1: 3 Small
 * E2: 1 Medium
 * E3: 3 Small + 1 Medium
 * E4: 1 Large (Boss)
 */
export const ENCOUNTERS: readonly EncounterDefinition[] = [
  {
    id: 'E1',
    name: 'E1: 前衛偵察隊',
    description: '小型×3 — 個人攻撃・手動レギオンコンボ・自律リンクの検証',
    enemies: [
      { kind: 'small', position: { x: -4.5, z: -4.0 } },
      { kind: 'small', position: { x: 0.0, z: -6.0 } },
      { kind: 'small', position: { x: 4.5, z: -4.0 } },
    ],
  },
  {
    id: 'E2',
    name: 'E2: 重装甲個体',
    description: '中型×1 — 強攻撃予兆・個人パリィ・Anchor拘束の検証',
    enemies: [
      { kind: 'medium', position: { x: 0.0, z: -6.5 } },
    ],
  },
  {
    id: 'E3',
    name: 'E3: 混成強襲隊',
    description: '小型×3＋中型×1 — 時間停止コマンド・レギオン回避・戦況理解',
    enemies: [
      { kind: 'medium', position: { x: 0.0, z: -7.5 } },
      { kind: 'small', position: { x: -6.0, z: -4.5 } },
      { kind: 'small', position: { x: 6.0, z: -4.5 } },
      { kind: 'small', position: { x: 0.0, z: -2.5 } },
    ],
  },
  {
    id: 'E4',
    name: 'E4: 大型ボス',
    description: '大型×1 — 弱点・コマンド・一時味方操作・連携総合',
    enemies: [
      { kind: 'large', position: { x: 0.0, z: -9.0 } },
    ],
  },
];
