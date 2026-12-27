import type { TacticalCommandType } from '../config/balance';

export interface TacticalCommandMeta {
  type: TacticalCommandType;
  label: string;
  keyHint: string;
  padHint: string;
  description: string;
  /** Movement speed multiplier applied to legion movement */
  moveMultiplier: number;
  /** ZOC defense multiplier */
  zocDefenseMultiplier: number;
  /** Striker aggression range bonus */
  strikerFlankBonus: number;
}

export const TACTICAL_COMMANDS: Record<TacticalCommandType, TacticalCommandMeta> = {
  HOLD: {
    type: 'HOLD',
    label: '前線維持 HOLD',
    keyHint: '1',
    padHint: '↑',
    description: '拘束・後衛保護・機動待機',
    moveMultiplier: 0.7,
    zocDefenseMultiplier: 1.0,
    strikerFlankBonus: 0,
  },
  PUSH: {
    type: 'PUSH',
    label: '前線押し上げ PUSH',
    keyHint: '2',
    padHint: '↓',
    description: '段階的前進・移動中拘束低下',
    moveMultiplier: 1.0,
    zocDefenseMultiplier: 0.78,
    strikerFlankBonus: 1.5,
  },
  FLANK: {
    type: 'FLANK',
    label: '側面展開 FLANK',
    keyHint: '3',
    padHint: '→',
    description: '前衛維持・機動役を左右へ展開',
    moveMultiplier: 0.85,
    zocDefenseMultiplier: 0.95,
    strikerFlankBonus: 3.0,
  },
  SPREAD: {
    type: 'SPREAD',
    label: '散開・再編 SPREAD',
    keyHint: '4',
    padHint: '←',
    description: '間隔拡大・範囲回避・安全後再編',
    moveMultiplier: 1.1,
    zocDefenseMultiplier: 0.65,
    strikerFlankBonus: -1.0,
  },
};

export const TACTICAL_COMMAND_ORDER: readonly TacticalCommandType[] = [
  'HOLD',
  'PUSH',
  'FLANK',
  'SPREAD',
] as const;
