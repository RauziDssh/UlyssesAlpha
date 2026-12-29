import type { UnitRole } from './balance';

export type ActionScope = 'Individual' | 'GlobalOrder' | 'GlobalCombo';
export type ActionTargetType = 'enemy' | 'ally' | 'self' | 'party' | 'direction' | 'leader_ref';
export type StatusId = 'output_boost' | 'vulnerable' | 'bind' | 'barrier';

export interface StatusDef {
  id: StatusId;
  label: string;
  targetKind: 'ally' | 'enemy';
  stackLimit: number;
  durationSec: number;
  /** Value per stack (e.g. +0.15 atk mult, +0.10 dmg taken, 0.20 mitigation) */
  magnitudePerStack: number;
  consumable: boolean;
  /** Boss resistance rule for bind: adds stagger instead of movement root */
  bossImmuneToRoot?: boolean;
}

export const STATUS_DEFS: Record<StatusId, StatusDef> = {
  output_boost: {
    id: 'output_boost',
    label: '出力強化',
    targetKind: 'ally',
    stackLimit: 2,
    durationSec: 6.0,
    magnitudePerStack: 0.15,
    consumable: false,
  },
  vulnerable: {
    id: 'vulnerable',
    label: '脆弱',
    targetKind: 'enemy',
    stackLimit: 2,
    durationSec: 6.0,
    magnitudePerStack: 0.1,
    consumable: true,
  },
  bind: {
    id: 'bind',
    label: '拘束',
    targetKind: 'enemy',
    stackLimit: 1,
    durationSec: 2.0,
    magnitudePerStack: 1.0,
    consumable: false,
    bossImmuneToRoot: true,
  },
  barrier: {
    id: 'barrier',
    label: '防護障壁',
    targetKind: 'ally',
    stackLimit: 1,
    durationSec: 4.0,
    magnitudePerStack: 0.2,
    consumable: false,
  },
};

export interface ActionEffectSpec {
  baseDamage?: number;
  staggerDamage?: number;
  healPartyAmount?: number;
  /** Conditional damage multipliers */
  breakMultiplier?: number;
  boundMultiplier?: number;
  /** Bonus flat damage per stack of a status on the enemy */
  bonusDamagePerEnemyStatus?: { statusId: StatusId; perStack: number };
  /** Consume all stacks of an enemy status on hit */
  consumeEnemyStatus?: StatusId;
  /** Apply status to enemy on hit */
  applyEnemyStatus?: { statusId: StatusId; stacks: number };
  /** Apply status to all party allies */
  applyPartyStatus?: { statusId: StatusId; stacks: number };
  /** R2 Resonance Shot: if an ally already has output_boost, add +1 stack */
  resonatePartyStatus?: { statusId: StatusId; addStacks: number };
}

export interface ActionDef {
  id: string;
  name: string;
  scope: ActionScope;
  actorId?: string;
  role?: UnitRole;
  tags: string[];
  targetType: ActionTargetType;
  cost: number;
  cooldownSec: number;
  range: number;
  windupSec: number;
  activeSec: number;
  recoverySec: number;
  description: string;
  effects: ActionEffectSpec;
  formationKind?: 'offensive' | 'defensive' | 'spread';
}

/**
 * 27 Individual Character Skills (9 characters x 3 unique skills each; all provisional P0 values).
 * Each character's 1st skill preserves the original v1.1 default skill ID & stats.
 */
export const INDIVIDUAL_ACTOR_ORDER: readonly string[] = [
  'A1',
  'A2',
  'A3',
  'S1',
  'S2',
  'S3',
  'R1',
  'R2',
  'R3',
];

export const INDIVIDUAL_ACTIONS: readonly ActionDef[] = [
  // --- A1 ---
  {
    id: 'skill_A1_bind_strike',
    name: '拘束打',
    scope: 'Individual',
    actorId: 'A1',
    role: 'anchor',
    tags: ['Controller'],
    targetType: 'enemy',
    cost: 8,
    cooldownSec: 8,
    range: 3.0,
    windupSec: 0.14,
    activeSec: 0.1,
    recoverySec: 0.25,
    description: '30ダメ・拘束2秒・体勢+15 (ボスは体勢追加+15)',
    effects: {
      baseDamage: 30,
      staggerDamage: 15,
      applyEnemyStatus: { statusId: 'bind', stacks: 1 },
    },
  },
  {
    id: 'skill_A1_heavy_bind',
    name: '重拘束打・改',
    scope: 'Individual',
    actorId: 'A1',
    role: 'anchor',
    tags: ['Controller', 'Initiator'],
    targetType: 'enemy',
    cost: 13,
    cooldownSec: 11,
    range: 3.2,
    windupSec: 0.16,
    activeSec: 0.1,
    recoverySec: 0.28,
    description: '50ダメ・拘束2秒・体勢+30 (強化版)',
    effects: {
      baseDamage: 50,
      staggerDamage: 30,
      applyEnemyStatus: { statusId: 'bind', stacks: 1 },
    },
  },
  {
    id: 'skill_A1_iron_stance',
    name: '鉄壁の構え',
    scope: 'Individual',
    actorId: 'A1',
    role: 'anchor',
    tags: ['Protector', 'Recovery'],
    targetType: 'party',
    cost: 10,
    cooldownSec: 11,
    range: 99,
    windupSec: 0.12,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '味方全体：防護障壁(4秒)＋HP12回復',
    effects: {
      applyPartyStatus: { statusId: 'barrier', stacks: 1 },
      healPartyAmount: 12,
    },
  },
  // --- A2 (Leader) ---
  {
    id: 'skill_A2_combo_slash',
    name: '連撃斬',
    scope: 'Individual',
    actorId: 'A2',
    role: 'anchor',
    tags: ['Attacker', 'Finisher'],
    targetType: 'enemy',
    cost: 10,
    cooldownSec: 8,
    range: 3.0,
    windupSec: 0.12,
    activeSec: 0.1,
    recoverySec: 0.28,
    description: '55ダメ・ブレイク中×1.5',
    effects: {
      baseDamage: 55,
      staggerDamage: 12,
      breakMultiplier: 1.5,
    },
  },
  {
    id: 'skill_A2_combo_slash_ex',
    name: '極・連撃斬',
    scope: 'Individual',
    actorId: 'A2',
    role: 'anchor',
    tags: ['Attacker', 'Finisher'],
    targetType: 'enemy',
    cost: 16,
    cooldownSec: 12,
    range: 3.4,
    windupSec: 0.15,
    activeSec: 0.12,
    recoverySec: 0.3,
    description: '90ダメ・体勢+22・ブレイク中×1.6 (強化版)',
    effects: {
      baseDamage: 90,
      staggerDamage: 22,
      breakMultiplier: 1.6,
    },
  },
  {
    id: 'skill_A2_vanguard_rally',
    name: '先陣鼓舞',
    scope: 'Individual',
    actorId: 'A2',
    role: 'anchor',
    tags: ['Buffer'],
    targetType: 'party',
    cost: 11,
    cooldownSec: 10,
    range: 99,
    windupSec: 0.12,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '味方全体：出力強化+1＋防護障壁(4秒)',
    effects: {
      applyPartyStatus: { statusId: 'output_boost', stacks: 1 },
      healPartyAmount: 8,
    },
  },
  // --- A3 ---
  {
    id: 'skill_A3_barrier',
    name: '防護障壁',
    scope: 'Individual',
    actorId: 'A3',
    role: 'anchor',
    tags: ['Protector'],
    targetType: 'party',
    cost: 8,
    cooldownSec: 10,
    range: 99,
    windupSec: 0.12,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '味方全体：被ダメ20%軽減 (4秒)',
    effects: {
      applyPartyStatus: { statusId: 'barrier', stacks: 1 },
    },
  },
  {
    id: 'skill_A3_aegis_ex',
    name: '絶対障壁・改',
    scope: 'Individual',
    actorId: 'A3',
    role: 'anchor',
    tags: ['Protector', 'Recovery'],
    targetType: 'party',
    cost: 14,
    cooldownSec: 13,
    range: 99,
    windupSec: 0.14,
    activeSec: 0.06,
    recoverySec: 0.24,
    description: '味方全体：防護障壁＋HP25回復 (強化版)',
    effects: {
      applyPartyStatus: { statusId: 'barrier', stacks: 1 },
      healPartyAmount: 25,
    },
  },
  {
    id: 'skill_A3_counter_bash',
    name: '反撃打',
    scope: 'Individual',
    actorId: 'A3',
    role: 'anchor',
    tags: ['Controller', 'Attacker'],
    targetType: 'enemy',
    cost: 10,
    cooldownSec: 9,
    range: 3.0,
    windupSec: 0.13,
    activeSec: 0.1,
    recoverySec: 0.25,
    description: '45ダメ・体勢+28・脆弱+1',
    effects: {
      baseDamage: 45,
      staggerDamage: 28,
      applyEnemyStatus: { statusId: 'vulnerable', stacks: 1 },
    },
  },
  // --- S1 ---
  {
    id: 'skill_S1_assault_slash',
    name: '強襲斬',
    scope: 'Individual',
    actorId: 'S1',
    role: 'striker',
    tags: ['Attacker'],
    targetType: 'enemy',
    cost: 8,
    cooldownSec: 8,
    range: 2.5,
    windupSec: 0.1,
    activeSec: 0.08,
    recoverySec: 0.22,
    description: '45ダメ・拘束中×1.4',
    effects: {
      baseDamage: 45,
      staggerDamage: 12,
      boundMultiplier: 1.4,
    },
  },
  {
    id: 'skill_S1_gale_assault',
    name: '疾風強襲・改',
    scope: 'Individual',
    actorId: 'S1',
    role: 'striker',
    tags: ['Attacker', 'Finisher'],
    targetType: 'enemy',
    cost: 14,
    cooldownSec: 11,
    range: 2.8,
    windupSec: 0.12,
    activeSec: 0.08,
    recoverySec: 0.24,
    description: '75ダメ・拘束中×1.6 (強化版)',
    effects: {
      baseDamage: 75,
      staggerDamage: 18,
      boundMultiplier: 1.6,
    },
  },
  {
    id: 'skill_S1_rend_slash',
    name: '裂傷斬',
    scope: 'Individual',
    actorId: 'S1',
    role: 'striker',
    tags: ['Initiator'],
    targetType: 'enemy',
    cost: 10,
    cooldownSec: 9,
    range: 2.6,
    windupSec: 0.1,
    activeSec: 0.08,
    recoverySec: 0.22,
    description: '40ダメ・脆弱+1(6秒)・体勢+18',
    effects: {
      baseDamage: 40,
      staggerDamage: 18,
      applyEnemyStatus: { statusId: 'vulnerable', stacks: 1 },
    },
  },
  // --- S2 ---
  {
    id: 'skill_S2_armor_break',
    name: '装甲破砕',
    scope: 'Individual',
    actorId: 'S2',
    role: 'striker',
    tags: ['Initiator'],
    targetType: 'enemy',
    cost: 9,
    cooldownSec: 9,
    range: 2.5,
    windupSec: 0.12,
    activeSec: 0.08,
    recoverySec: 0.24,
    description: '35ダメ・脆弱+1(6秒)・体勢+30',
    effects: {
      baseDamage: 35,
      staggerDamage: 30,
      applyEnemyStatus: { statusId: 'vulnerable', stacks: 1 },
    },
  },
  {
    id: 'skill_S2_armor_shatter_ex',
    name: '完全破砕・改',
    scope: 'Individual',
    actorId: 'S2',
    role: 'striker',
    tags: ['Initiator', 'Controller'],
    targetType: 'enemy',
    cost: 15,
    cooldownSec: 12,
    range: 2.8,
    windupSec: 0.14,
    activeSec: 0.09,
    recoverySec: 0.26,
    description: '55ダメ・脆弱+2(6秒)・体勢+45 (強化版)',
    effects: {
      baseDamage: 55,
      staggerDamage: 45,
      applyEnemyStatus: { statusId: 'vulnerable', stacks: 2 },
    },
  },
  {
    id: 'skill_S2_pierce_flurry',
    name: '連続穿ち',
    scope: 'Individual',
    actorId: 'S2',
    role: 'striker',
    tags: ['Attacker'],
    targetType: 'enemy',
    cost: 11,
    cooldownSec: 9,
    range: 2.6,
    windupSec: 0.11,
    activeSec: 0.08,
    recoverySec: 0.24,
    description: '60ダメ・ブレイク中×1.4',
    effects: {
      baseDamage: 60,
      staggerDamage: 16,
      breakMultiplier: 1.4,
    },
  },
  // --- S3 ---
  {
    id: 'skill_S3_finisher_slash',
    name: '決着斬',
    scope: 'Individual',
    actorId: 'S3',
    role: 'striker',
    tags: ['Finisher'],
    targetType: 'enemy',
    cost: 12,
    cooldownSec: 10,
    range: 2.5,
    windupSec: 0.14,
    activeSec: 0.1,
    recoverySec: 0.28,
    description: '45+脆弱1stack毎+20ダメ・命中時全脆弱消費',
    effects: {
      baseDamage: 45,
      staggerDamage: 15,
      bonusDamagePerEnemyStatus: { statusId: 'vulnerable', perStack: 20 },
      consumeEnemyStatus: 'vulnerable',
    },
  },
  {
    id: 'skill_S3_finisher_zero',
    name: '零式・決着斬',
    scope: 'Individual',
    actorId: 'S3',
    role: 'striker',
    tags: ['Finisher'],
    targetType: 'enemy',
    cost: 18,
    cooldownSec: 14,
    range: 2.8,
    windupSec: 0.16,
    activeSec: 0.12,
    recoverySec: 0.3,
    description: '70+脆弱1stack毎+30ダメ・命中時全脆弱消費 (強化版)',
    effects: {
      baseDamage: 70,
      staggerDamage: 24,
      bonusDamagePerEnemyStatus: { statusId: 'vulnerable', perStack: 30 },
      consumeEnemyStatus: 'vulnerable',
    },
  },
  {
    id: 'skill_S3_chase_flash',
    name: '追撃閃',
    scope: 'Individual',
    actorId: 'S3',
    role: 'striker',
    tags: ['Attacker'],
    targetType: 'enemy',
    cost: 9,
    cooldownSec: 8,
    range: 2.8,
    windupSec: 0.1,
    activeSec: 0.08,
    recoverySec: 0.22,
    description: '50ダメ・拘束中×1.35',
    effects: {
      baseDamage: 50,
      staggerDamage: 14,
      boundMultiplier: 1.35,
    },
  },
  // --- R1 ---
  {
    id: 'skill_R1_magi_boost',
    name: 'マギ強化',
    scope: 'Individual',
    actorId: 'R1',
    role: 'shooter',
    tags: ['Buffer'],
    targetType: 'party',
    cost: 8,
    cooldownSec: 8,
    range: 99,
    windupSec: 0.12,
    activeSec: 0.06,
    recoverySec: 0.2,
    description: '味方全体：出力強化+1 (6秒 / 最大2)',
    effects: {
      applyPartyStatus: { statusId: 'output_boost', stacks: 1 },
    },
  },
  {
    id: 'skill_R1_magi_overdrive',
    name: '高出力マギ・改',
    scope: 'Individual',
    actorId: 'R1',
    role: 'shooter',
    tags: ['Buffer'],
    targetType: 'party',
    cost: 14,
    cooldownSec: 12,
    range: 99,
    windupSec: 0.14,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '味方全体：出力強化+2 (最大2 / 強化版)',
    effects: {
      applyPartyStatus: { statusId: 'output_boost', stacks: 2 },
    },
  },
  {
    id: 'skill_R1_cover_snipe',
    name: '精密援護射',
    scope: 'Individual',
    actorId: 'R1',
    role: 'shooter',
    tags: ['Attacker'],
    targetType: 'enemy',
    cost: 9,
    cooldownSec: 8,
    range: 14.0,
    windupSec: 0.1,
    activeSec: 0.06,
    recoverySec: 0.2,
    description: '42ダメ・体勢+18',
    effects: {
      baseDamage: 42,
      staggerDamage: 18,
    },
  },
  // --- R2 ---
  {
    id: 'skill_R2_resonance_shot',
    name: '共鳴射撃',
    scope: 'Individual',
    actorId: 'R2',
    role: 'shooter',
    tags: ['Buffer', 'Attacker'],
    targetType: 'enemy',
    cost: 8,
    cooldownSec: 8,
    range: 13.5,
    windupSec: 0.1,
    activeSec: 0.06,
    recoverySec: 0.2,
    description: '25ダメ・命中時出力強化中の味方に+1stack',
    effects: {
      baseDamage: 25,
      staggerDamage: 8,
      resonatePartyStatus: { statusId: 'output_boost', addStacks: 1 },
    },
  },
  {
    id: 'skill_R2_multi_resonance',
    name: '多重共鳴射・改',
    scope: 'Individual',
    actorId: 'R2',
    role: 'shooter',
    tags: ['Buffer', 'Attacker'],
    targetType: 'enemy',
    cost: 13,
    cooldownSec: 11,
    range: 14.0,
    windupSec: 0.12,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '45ダメ・体勢+16・出力強化中の味方に+1stack (強化版)',
    effects: {
      baseDamage: 45,
      staggerDamage: 16,
      resonatePartyStatus: { statusId: 'output_boost', addStacks: 1 },
    },
  },
  {
    id: 'skill_R2_pierce_bolt',
    name: '貫通魔弾',
    scope: 'Individual',
    actorId: 'R2',
    role: 'shooter',
    tags: ['Initiator', 'Attacker'],
    targetType: 'enemy',
    cost: 11,
    cooldownSec: 9,
    range: 14.5,
    windupSec: 0.11,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '52ダメ・脆弱+1(6秒)',
    effects: {
      baseDamage: 52,
      staggerDamage: 12,
      applyEnemyStatus: { statusId: 'vulnerable', stacks: 1 },
    },
  },
  // --- R3 ---
  {
    id: 'skill_R3_support_shot',
    name: '支援射撃',
    scope: 'Individual',
    actorId: 'R3',
    role: 'shooter',
    tags: ['Recovery', 'Controller'],
    targetType: 'enemy',
    cost: 9,
    cooldownSec: 10,
    range: 13.5,
    windupSec: 0.12,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '25ダメ・体勢+20・味方全体HP10回復',
    effects: {
      baseDamage: 25,
      staggerDamage: 20,
      healPartyAmount: 10,
    },
  },
  {
    id: 'skill_R3_wide_support_ex',
    name: '広域支援射・改',
    scope: 'Individual',
    actorId: 'R3',
    role: 'shooter',
    tags: ['Recovery', 'Controller'],
    targetType: 'enemy',
    cost: 15,
    cooldownSec: 13,
    range: 14.5,
    windupSec: 0.14,
    activeSec: 0.06,
    recoverySec: 0.24,
    description: '42ダメ・体勢+32・味方全体HP25回復 (強化版)',
    effects: {
      baseDamage: 42,
      staggerDamage: 32,
      healPartyAmount: 25,
    },
  },
  {
    id: 'skill_R3_healing_wave',
    name: '治癒波動',
    scope: 'Individual',
    actorId: 'R3',
    role: 'shooter',
    tags: ['Recovery', 'Protector'],
    targetType: 'party',
    cost: 12,
    cooldownSec: 12,
    range: 99,
    windupSec: 0.12,
    activeSec: 0.06,
    recoverySec: 0.22,
    description: '味方全体：HP35回復＋防護障壁(4秒)',
    effects: {
      healPartyAmount: 35,
      applyPartyStatus: { statusId: 'barrier', stacks: 1 },
    },
  },
];

/**
 * 5 Global Orders (Section 11.4, all provisional P0 values)
 */
export const GLOBAL_ACTIONS: readonly ActionDef[] = [
  {
    id: 'global_legion_combo',
    name: '全体レギオンコンボ',
    scope: 'GlobalCombo',
    tags: ['Finisher', 'Relay'],
    targetType: 'enemy',
    cost: 35,
    cooldownSec: 25,
    range: 16,
    windupSec: 0.1,
    activeSec: 0.1,
    recoverySec: 0.25,
    description: '複数人連続攻撃リレー→大威力フィニッシュ(脆弱消費+15/stack)',
    effects: {},
  },
  {
    id: 'global_formation_offensive',
    name: '攻勢陣形',
    scope: 'GlobalOrder',
    tags: ['Formation'],
    targetType: 'enemy',
    cost: 5,
    cooldownSec: 2,
    range: 99,
    windupSec: 0.05,
    activeSec: 0.05,
    recoverySec: 0.1,
    description: '前衛前進・側方強襲・後衛指定敵へ集中射撃',
    effects: {},
    formationKind: 'offensive',
  },
  {
    id: 'global_formation_defensive',
    name: '防御・再編陣形',
    scope: 'GlobalOrder',
    tags: ['Formation'],
    targetType: 'leader_ref',
    cost: 5,
    cooldownSec: 2,
    range: 99,
    windupSec: 0.05,
    activeSec: 0.05,
    recoverySec: 0.1,
    description: 'Anchor援護優先・安定役割位置へ密に再編',
    effects: {},
    formationKind: 'defensive',
  },
  {
    id: 'global_formation_spread',
    name: '分散陣形',
    scope: 'GlobalOrder',
    tags: ['Formation'],
    targetType: 'leader_ref',
    cost: 5,
    cooldownSec: 2,
    range: 99,
    windupSec: 0.05,
    activeSec: 0.05,
    recoverySec: 0.1,
    description: '味方間隔+30%・保護コア維持しつつ範囲攻撃を回避',
    effects: {},
    formationKind: 'spread',
  },
  {
    id: 'global_legion_evade',
    name: 'レギオン回避',
    scope: 'GlobalOrder',
    tags: ['Evade'],
    targetType: 'direction',
    cost: 12,
    cooldownSec: 3,
    range: 99,
    windupSec: 0.05,
    activeSec: 0.4,
    recoverySec: 0.1,
    description: '指定方向へ部隊ステップ(3m)・再編',
    effects: {},
  },
];

export const ALL_ACTION_DEFS: readonly ActionDef[] = [
  ...INDIVIDUAL_ACTIONS,
  ...GLOBAL_ACTIONS,
];

const ACTION_MAP = new Map<string, ActionDef>(ALL_ACTION_DEFS.map((a) => [a.id, a]));

export function getActionDef(id: string): ActionDef | undefined {
  return ACTION_MAP.get(id);
}

export function getIndividualActionForActor(actorId: string): ActionDef | undefined {
  return INDIVIDUAL_ACTIONS.find((a) => a.actorId === actorId);
}

export function getIndividualActionsForActor(actorId: string): ActionDef[] {
  return INDIVIDUAL_ACTIONS.filter((a) => a.actorId === actorId);
}
