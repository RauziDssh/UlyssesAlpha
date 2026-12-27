import type { UnitRole } from './balance';

export interface UnitDefinition {
  id: string;
  name: string;
  role: UnitRole;
  isLeader: boolean;
  /** Default relative offset from reference frame (lateral, forward) */
  homeLateral: number;
  homeForward: number;
  accentColor: number;
}

export const LEADER_ID = 'A2';

/**
 * Fixed 9-member party: Anchor 3 (A1, A2=Leader, A3), Striker 3 (S1-S3), Shooter 3 (R1-R3).
 * Wide, symmetric 3x3 home offsets relative to the Leader-centered macro combat axis (lateral, forward):
 * - Frontline (A1 / A3): Spread wide to left/right ahead of Leader A2 (±4.6m lateral, +2.6m forward)
 *   so they frame clearly in 3rd-person view without crowding the player.
 * - Mid-line (S1 / S2 / S3): Left/Center-back/Right balanced mid-range + ghost-strike layer.
 * - Rear-line (R1 / R2 / R3): Dedicated rear firing line with generous inter-ally spacing.
 */
export const PARTY_ROSTER: readonly UnitDefinition[] = [
  { id: 'A1', name: 'A1 Shield', role: 'anchor', isLeader: false, homeLateral: -4.6, homeForward: 2.6, accentColor: 0x3b82f6 },
  { id: 'A2', name: 'A2 Leader', role: 'anchor', isLeader: true, homeLateral: 0.0, homeForward: 0.0, accentColor: 0x60a5fa },
  { id: 'A3', name: 'A3 Guard', role: 'anchor', isLeader: false, homeLateral: 4.6, homeForward: 2.6, accentColor: 0x2563eb },

  { id: 'S1', name: 'S1 Blade', role: 'striker', isLeader: false, homeLateral: -5.2, homeForward: -1.5, accentColor: 0xef4444 },
  { id: 'S2', name: 'S2 Spear', role: 'striker', isLeader: false, homeLateral: 0.0, homeForward: -3.2, accentColor: 0xf97316 },
  { id: 'S3', name: 'S3 Twin', role: 'striker', isLeader: false, homeLateral: 5.2, homeForward: -1.5, accentColor: 0xdc2626 },

  { id: 'R1', name: 'R1 Rifle', role: 'shooter', isLeader: false, homeLateral: -4.6, homeForward: -5.8, accentColor: 0x22c55e },
  { id: 'R2', name: 'R2 Sniper', role: 'shooter', isLeader: false, homeLateral: 0.0, homeForward: -6.4, accentColor: 0x10b981 },
  { id: 'R3', name: 'R3 Support', role: 'shooter', isLeader: false, homeLateral: 4.6, homeForward: -5.8, accentColor: 0x14b8a6 },
];

export interface CommandDescriptor {
  kind: 'concentrated_link' | 'defend_regroup' | 'legion_evade' | 'ally_control';
  keyHint: string;
  padHint: string;
  label: string;
  shortDesc: string;
  needsEnemyTarget: boolean;
  needsDirection: boolean;
  needsAllyTarget: boolean;
}

export const COMMAND_DESCRIPTORS: readonly CommandDescriptor[] = [
  {
    kind: 'concentrated_link',
    keyHint: '1',
    padHint: '↑',
    label: '集中連携攻撃',
    shortDesc: '指定敵を最大3人で順次連携攻撃',
    needsEnemyTarget: true,
    needsDirection: false,
    needsAllyTarget: false,
  },
  {
    kind: 'defend_regroup',
    keyHint: '2',
    padHint: '→',
    label: '防御・再編',
    shortDesc: '3秒間 Anchor援護とロール位置復帰を優先',
    needsEnemyTarget: false,
    needsDirection: false,
    needsAllyTarget: false,
  },
  {
    kind: 'legion_evade',
    keyHint: '3',
    padHint: '↓',
    label: 'レギオン回避',
    shortDesc: '指定方向へ部隊ステップ（3m）',
    needsEnemyTarget: false,
    needsDirection: true,
    needsAllyTarget: false,
  },
  {
    kind: 'ally_control',
    keyHint: '4',
    padHint: '←',
    label: '一時味方操作',
    shortDesc: '選択した仲間のロール固有技を直接操作',
    needsEnemyTarget: false,
    needsDirection: false,
    needsAllyTarget: true,
  },
];
