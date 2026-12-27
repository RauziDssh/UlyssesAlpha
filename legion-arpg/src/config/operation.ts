import type { EnemyKind } from './balance';
import type { Vec2 } from '../core/Math2D';

export type NodeKind = 'base' | 'nest' | 'boss';
export type TerritoryState = 'Hostile' | 'Cleared' | 'Purifying' | 'Controlled';

export interface MagiSourceDef {
  sign: 1 | -1;
  amplitude: number;
  radius: number;
}

export interface NodeEnemySpec {
  idSuffix: string;
  kind: EnemyKind;
  offset: Vec2;
}

export interface TerritoryNodeDef {
  nodeId: string;
  name: string;
  kind: NodeKind;
  position: Vec2;
  initialState: TerritoryState;
  initialSource: MagiSourceDef;
  controlledSource?: MagiSourceDef;
  guards: NodeEnemySpec[];
}

export interface OperationConfig {
  id: string;
  arenaHalfSize: number; // 60m -> 120m x 120m
  timeLimitSec: number; // 600s (10 min)
  triggerRadius: number; // 18m
  leashExitRadius: number; // 28m
  leashExitHoldSec: number; // 2.0s
  enemyLeashRadius: number; // 24m
  purifyRadius: number; // 5.0m
  purifyDurationSec: number; // 3.0s
  firstCaptureHealRatio: number; // 0.30
  reversalMinRawN: number; // 0.4
  reversalCost: number; // 15 (fixed, no env multiplier)
  reversalRadius: number; // 18m
  reversalDurationSec: number; // 10s
  reversalCooldownSec: number; // 35s
  reversalConversionFraction: number; // 0.8
  leaderSpawnPos: Vec2;
  nodes: readonly TerritoryNodeDef[];
}

/**
 * Default v1.2 Operation Map (Section 22.2):
 * 120m x 120m continuous field (-60..+60)
 * - B (0, -45): Allied Base (Controlled, +1.6, R=55)
 * - W (-32, -10): West Nest (Hostile, -0.85 R=100 -> Controlled +1.7 R=100, 3 Small)
 * - E (+32, -10): East Nest (Hostile, -0.85 R=100 -> Controlled +1.7 R=100, 1 Medium + 2 Small)
 * - H (0, +38): Boss Core (Hostile, -1.05 R=65 -> removed on defeat, 1 Large)
 */
export const DEFAULT_OPERATION_CONFIG: OperationConfig = {
  id: 'OP_MAGI_TERRITORY_01',
  arenaHalfSize: 60,
  timeLimitSec: 600,
  triggerRadius: 18,
  leashExitRadius: 28,
  leashExitHoldSec: 2.0,
  enemyLeashRadius: 24,
  purifyRadius: 5.0,
  purifyDurationSec: 3.0,
  firstCaptureHealRatio: 0.3,
  reversalMinRawN: 0.4,
  reversalCost: 15,
  reversalRadius: 18,
  reversalDurationSec: 10,
  reversalCooldownSec: 35,
  reversalConversionFraction: 0.8,
  leaderSpawnPos: { x: 0, z: -45 },
  nodes: [
    {
      nodeId: 'B',
      name: '本拠点 (Base)',
      kind: 'base',
      position: { x: 0, z: -45 },
      initialState: 'Controlled',
      initialSource: { sign: 1, amplitude: 1.6, radius: 55 },
      guards: [],
    },
    {
      nodeId: 'W',
      name: '西部ネスト (West)',
      kind: 'nest',
      position: { x: -32, z: -10 },
      initialState: 'Hostile',
      initialSource: { sign: -1, amplitude: 0.85, radius: 100 },
      controlledSource: { sign: 1, amplitude: 1.7, radius: 100 },
      guards: [
        { idSuffix: 's1', kind: 'small', offset: { x: -3.5, z: 2.5 } },
        { idSuffix: 's2', kind: 'small', offset: { x: 0.0, z: 4.0 } },
        { idSuffix: 's3', kind: 'small', offset: { x: 3.5, z: 2.5 } },
      ],
    },
    {
      nodeId: 'E',
      name: '東部ネスト (East)',
      kind: 'nest',
      position: { x: 32, z: -10 },
      initialState: 'Hostile',
      initialSource: { sign: -1, amplitude: 0.85, radius: 100 },
      controlledSource: { sign: 1, amplitude: 1.7, radius: 100 },
      guards: [
        { idSuffix: 'm1', kind: 'medium', offset: { x: 0.0, z: 3.5 } },
        { idSuffix: 's1', kind: 'small', offset: { x: -4.0, z: 1.5 } },
        { idSuffix: 's2', kind: 'small', offset: { x: 4.0, z: 1.5 } },
      ],
    },
    {
      nodeId: 'H',
      name: '敵中枢 (Boss)',
      kind: 'boss',
      position: { x: 0, z: 38 },
      initialState: 'Hostile',
      initialSource: { sign: -1, amplitude: 1.05, radius: 65 },
      guards: [
        { idSuffix: 'boss', kind: 'large', offset: { x: 0.0, z: 0.0 } },
      ],
    },
  ],
};
