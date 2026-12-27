export type UnitRole = 'anchor' | 'striker' | 'shooter';
export type EnemyKind = 'small' | 'medium' | 'large';
export type EvaluationMode = 'full' | 'queue_only' | 'link_only' | 'solo_only' | 'full_auto';

export interface RoleStats {
  maxHp: number;
  moveSpeed: number;
  autoDamage: number;
  autoIntervalSec: number;
  attackRange: number;
  manualLinkDamage: number;
  linkRecoverySec: number;
  autoLinkDamage: number;
  radius: number;
}

export interface EnemyStats {
  maxHp: number;
  moveSpeed: number;
  normalDamage: number;
  heavyDamage: number;
  normalIntervalSec: number;
  heavyWindupSec: number;
  staggerMax: number;
  staggerDurationSec: number;
  radius: number;
  attackRange: number;
  hasWeakPoint: boolean;
}

export interface FeatureFlags {
  /** Legacy v1.0 normal-attack manual relay (disabled in v1.1 P0) */
  enableManualRelay: boolean;
  enableAutoLink: boolean;
  enableCommands: boolean;
  enableActionQueue: boolean;
  enableGlobalCombo: boolean;
  /** Legacy v1.0 AllyAction (disabled in v1.1 P0) */
  enableAllyAction: boolean;
  enableMagiRegion: boolean;
  leaderAutonomous: boolean;
  /** Dev toggle: bypass CommandEnergy checks to test combo synergies freely */
  unlimitedEnergy: boolean;
}

export interface BalanceConfig {
  tickRate: number;
  aiRateHz: number;
  positionEvalHz: number;
  arenaHalfSize: number;
  timeLimitSec: number;
  encounterTransitionSec: number;
  encounterHealRatio: number;
  maxSimultaneousEnemies: number;

  roles: Record<UnitRole, RoleStats>;
  enemies: Record<EnemyKind, EnemyStats>;

  // Personal actions (Section 6)
  leaderComboDamages: [number, number, number];
  leaderComboIntervals: [number, number, number];
  leaderComboFinalRecoverySec: number;
  attackBufferSec: number;

  parryWindowSec: number;
  parryCooldownSec: number;
  parryEnemyStaggerSec: number;
  earlyGuardDurationSec: number;
  earlyGuardMitigation: number;

  evadeDistance: number;
  evadeDurationSec: number;
  evadeInvulnSec: number;
  evadeCooldownSec: number;

  // Manual Legion Combo (Section 7)
  relayMinDelaySec: number;
  relayWindowSec: number;
  relayMinIntervalSec: number;
  relayMaxAllies: number;
  relayAssaultMaxDist: number;
  relayAssaultTimeoutSec: number;
  relayFinishDamage: number;

  // Autonomous Link Actions (Section 8)
  linkOpportunityExpirySec: number;
  linkUnitCooldownSec: number;
  linkGlobalIntervalSec: number;
  linkMaxDepth: number;

  // Party & Positioning (Section 9)
  refFrameTimeConstantSec: number;
  minPositionHoldSec: number;
  repositionDeadzone: number;
  coreActionRadius: number;
  assaultMaxRadius: number;
  targetHoldSec: number;
  maxMeleePerEnemy: number;

  // Magi Region (Section 10)
  magiHalfWidth: number;
  magiHalfDepth: number;
  magiCornerRadius: number;
  magiCenterBackOffset: number;

  // Command Pause & Energy (Section 11)
  commandEnergyMax: number;
  commandEnergyStart: number;
  commandEnergyRegenPerSec: number;
  commandEnergyHitGain: number;
  commandEnergyParryGain: number;
  commandCosts: {
    concentrated_link: number;
    defend_regroup: number;
    legion_evade: number;
    ally_control: number;
  };
  defendRegroupDurationSec: number;
  legionEvadeDist: number;
  legionEvadeDurationSec: number;
  legionEvadeCooldownSec: number;

  // Ally Action (Section 12)
  allyAnchorHeavyDamage: number;
  allyAnchorGuardMitigation: number;
  allyStrikerComboDamages: [number, number, number];
  allyStrikerAssaultDist: number;
  allyShooterShotDamage: number;
  allyShooterShotCount: number;
  allyShooterWeakMult: number;

  // Attack Director & Stagger (Section 13)
  heavyAttackTokenMax: number;
  heavyAttackMinGapSec: number;
  staggerImmunitySec: number;
  staggerValues: {
    normal: number;
    manualLink: number;
    precisionShot: number;
    anchorCounter: number;
    autoLink: number;
    allyHeavy: number;
  };

  // Input thresholds (Section 5)
  l2PressThreshold: number;
  l2ReleaseThreshold: number;
  r2PressThreshold: number;
  stickDeadzone: number;

  // Camera (Section 15)
  cameraThirdPersonDist: number;
  cameraThirdPersonHeight: number;
  cameraThirdPersonFov: number;
  cameraCommandDist: number;
  cameraCommandPitchDeg: number;
  cameraCommandFov: number;
  cameraShooterDist: number;
  cameraShooterHeight: number;
  cameraTransitionSec: number;

  // Evaluation / Debug flags
  flags: FeatureFlags;
}

export function createDefaultBalance(evalMode: EvaluationMode = 'full'): BalanceConfig {
  const flags: FeatureFlags = {
    enableManualRelay: false, // v1.1: Normal attack is strictly Leader's personal combo
    enableAutoLink: evalMode !== 'solo_only',
    enableCommands: evalMode === 'full' || evalMode === 'queue_only',
    enableActionQueue: evalMode === 'full' || evalMode === 'queue_only',
    enableGlobalCombo: evalMode === 'full',
    enableAllyAction: false, // v1.1 P0: AllyAction disabled
    enableMagiRegion: true,
    leaderAutonomous: evalMode === 'full_auto',
    unlimitedEnergy: false,
  };

  return {
    tickRate: 60,
    aiRateHz: 10,
    positionEvalHz: 5,
    arenaHalfSize: 20, // 40m x 40m arena
    timeLimitSec: 480, // 8 minutes
    encounterTransitionSec: 4.0,
    encounterHealRatio: 0.3,
    maxSimultaneousEnemies: 5,

    roles: {
      anchor: {
        maxHp: 200,
        moveSpeed: 4.5,
        autoDamage: 12,
        autoIntervalSec: 1.5,
        attackRange: 2.5,
        manualLinkDamage: 26,
        linkRecoverySec: 1.5,
        autoLinkDamage: 16,
        radius: 0.55,
      },
      striker: {
        maxHp: 140,
        moveSpeed: 5.5,
        autoDamage: 20,
        autoIntervalSec: 1.3,
        attackRange: 2.0,
        manualLinkDamage: 38,
        linkRecoverySec: 1.8,
        autoLinkDamage: 24,
        radius: 0.5,
      },
      shooter: {
        maxHp: 120,
        moveSpeed: 4.5,
        autoDamage: 10,
        autoIntervalSec: 1.0,
        attackRange: 12.0,
        manualLinkDamage: 28,
        linkRecoverySec: 1.2,
        autoLinkDamage: 18,
        radius: 0.48,
      },
    },

    enemies: {
      small: {
        maxHp: 500,
        moveSpeed: 3.5,
        normalDamage: 8,
        heavyDamage: 12,
        normalIntervalSec: 1.8,
        heavyWindupSec: 0.6,
        staggerMax: 60,
        staggerDurationSec: 1.5,
        radius: 0.65,
        attackRange: 2.2,
        hasWeakPoint: false,
      },
      medium: {
        maxHp: 2400,
        moveSpeed: 2.5,
        normalDamage: 20,
        heavyDamage: 35,
        normalIntervalSec: 2.3,
        heavyWindupSec: 0.9,
        staggerMax: 200,
        staggerDurationSec: 1.5,
        radius: 1.15,
        attackRange: 3.0,
        hasWeakPoint: true,
      },
      large: {
        maxHp: 9000,
        moveSpeed: 1.6,
        normalDamage: 30,
        heavyDamage: 55,
        normalIntervalSec: 3.0,
        heavyWindupSec: 1.4,
        staggerMax: 450,
        staggerDurationSec: 2.5,
        radius: 2.1,
        attackRange: 4.2,
        hasWeakPoint: true,
      },
    },

    leaderComboDamages: [18, 22, 32],
    leaderComboIntervals: [0.28, 0.34, 0.42],
    leaderComboFinalRecoverySec: 0.45,
    attackBufferSec: 0.2,

    parryWindowSec: 0.2,
    parryCooldownSec: 0.6,
    parryEnemyStaggerSec: 0.8,
    earlyGuardDurationSec: 0.25,
    earlyGuardMitigation: 0.5,

    evadeDistance: 2.5,
    evadeDurationSec: 0.3,
    evadeInvulnSec: 0.18,
    evadeCooldownSec: 0.7,

    relayMinDelaySec: 0.15,
    relayWindowSec: 1.5,
    relayMinIntervalSec: 0.25,
    relayMaxAllies: 4,
    relayAssaultMaxDist: 7.0,
    relayAssaultTimeoutSec: 1.2,
    relayFinishDamage: 46,

    linkOpportunityExpirySec: 0.8,
    linkUnitCooldownSec: 3.0,
    linkGlobalIntervalSec: 0.8,
    linkMaxDepth: 2,

    refFrameTimeConstantSec: 0.35,
    minPositionHoldSec: 1.2,
    repositionDeadzone: 1.4,
    coreActionRadius: 13.5,
    assaultMaxRadius: 16.0,
    targetHoldSec: 1.0,
    maxMeleePerEnemy: 3,

    magiHalfWidth: 5.8,
    magiHalfDepth: 4.4,
    magiCornerRadius: 1.6,
    magiCenterBackOffset: -2.2,

    commandEnergyMax: 100,
    commandEnergyStart: 50,
    commandEnergyRegenPerSec: 2.0,
    commandEnergyHitGain: 2.0,
    commandEnergyParryGain: 5.0,
    commandCosts: {
      concentrated_link: 35,
      defend_regroup: 15,
      legion_evade: 20,
      ally_control: 25,
    },
    defendRegroupDurationSec: 3.0,
    legionEvadeDist: 3.0,
    legionEvadeDurationSec: 0.4,
    legionEvadeCooldownSec: 1.5,

    allyAnchorHeavyDamage: 55,
    allyAnchorGuardMitigation: 0.7,
    allyStrikerComboDamages: [22, 24, 38],
    allyStrikerAssaultDist: 5.0,
    allyShooterShotDamage: 25,
    allyShooterShotCount: 3,
    allyShooterWeakMult: 1.5,

    heavyAttackTokenMax: 1,
    heavyAttackMinGapSec: 0.5,
    staggerImmunitySec: 2.0,
    staggerValues: {
      normal: 5,
      manualLink: 15,
      precisionShot: 20,
      anchorCounter: 30,
      autoLink: 14,
      allyHeavy: 35,
    },

    l2PressThreshold: 0.55,
    l2ReleaseThreshold: 0.4,
    r2PressThreshold: 0.55,
    stickDeadzone: 0.15,

    cameraThirdPersonDist: 6.0,
    cameraThirdPersonHeight: 3.0,
    cameraThirdPersonFov: 55,
    cameraCommandDist: 18.0,
    cameraCommandPitchDeg: 60,
    cameraCommandFov: 48,
    cameraShooterDist: 3.0,
    cameraShooterHeight: 1.85,
    cameraTransitionSec: 0.3,

    flags,
  };
}
