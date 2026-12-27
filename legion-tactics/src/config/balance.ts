export type UnitRole = 'anchor' | 'striker' | 'shooter';
export type EnemyKind = 'small' | 'medium' | 'large';
export type TacticalCommandType = 'HOLD' | 'PUSH' | 'FLANK' | 'SPREAD';
export type EvaluationMode = 'A' | 'B' | 'C' | 'D';
export type CombatMode = 'LeaderCombat' | 'LegionTactical';

export interface RoleStats {
  count: number;
  maxHp: number;
  speed: number;
  autoDamage: number;
  comboDamage: number;
  range: number;
  autoInterval: number;
  comboRecovery: number;
  radius: number;
  autoWindup: number;
  autoActive: number;
  autoRecovery: number;
  comboWindup: number;
  comboActive: number;
}

export interface EnemyStats {
  maxHp: number;
  speed: number;
  damage: number;
  pressure: number;
  telegraphSec: number;
  attackInterval: number;
  parryable: boolean;
  range: number;
  radius: number;
  aoeRadius: number;
}

export interface BalanceConfig {
  tickRate: number;
  dt: number;
  aiIntervalTicks: number;
  arenaHalfSize: number;
  timeLimitSec: number;
  waveIntermissionSec: number;
  waveHealRatio: number;
  hpPenaltyEnabled: boolean;
  zocEnabled: boolean;

  roles: Record<UnitRole, RoleStats>;
  enemies: Record<EnemyKind, EnemyStats>;

  zoc: {
    radius: number;
    anchorSpacing: number;
    smallBindCapacity: number;
    boundSpeedMultiplier: number;
    localInterceptRange: number;
    reformTimeSec: number;
    baseDefense: number;
    rhoStableMax: number;
    rhoContestedMax: number;
    rhoRetreatMax: number;
    rhoHysteresis: number;
    rhoStateHoldSec: number;
    maxRetreatSpeed: number;
  };

  movement: {
    legionBaseSpeed: number;
    legionCombatSpeedMultiplier: number;
    legionPushSpeed: number;
    maxRequestOffset: number;
    facingHysteresisRad: number;
    facingTurnRate: number;
    positionDeadzoneStop: number;
    positionDeadzoneResume: number;
    targetMinHoldSec: number;
    strikerMaxAssaultDist: number;
  };

  combo: {
    minInputIntervalSec: number;
    inputBufferSec: number;
    maxBufferSize: number;
    chainGraceSec: number;
    weights: {
      reach: number;
      effectiveness: number;
      variety: number;
      frontlinePenalty: number;
    };
  };

  parry: {
    justWindowSec: number;
    earlyGuardDurationSec: number;
    earlyGuardCooldownSec: number;
    staggerDurationSec: number;
    reachBonus: number;
  };

  evade: {
    distance: number;
    durationSec: number;
    cooldownSec: number;
  };

  boss: {
    maxSummons: number;
    summonCount: number;
    armorExposeDurationSec: number;
    armorExposeDamageMultiplier: number;
    sweepRange: number;
    sweepArcRad: number;
    chargeRange: number;
    chargeWidth: number;
    aoeRadius: number;
    rangedRadius: number;
  };

  input: {
    gamepadDeadzone: number;
    triggerThreshold: number;
    aimSnapRadius: number;
  };

  encirclement: {
    threatRadius: number;
    sectorCount: number;
    minThreatSectors: number;
    enterHoldSec: number;
    exitHoldSec: number;
    minSectorThreatWeight: number;
  };

  ringDefense: {
    outerRadius: number;
    innerRadius: number;
    moveSpeedMultiplier: number;
    comboDamageMultiplier: number;
    strikerAuxZocRadius: number;
    strikerAuxBindCapacity: number;
    strikerAuxSlowMultiplier: number;
    strikerMaxRingAssaultDist: number;
    transitionDurationSec: number;
    unitMaxAccel: number;
  };

  legionParry: {
    windowSec: number;
    legionCooldownSec: number;
    unitRecoverySec: number;
    maxReachBonus: number;
  };

  squadEvade: {
    distance: number;
    durationSec: number;
    cooldownSec: number;
  };

  attackDirector: {
    maxHeavyTokens: number;
    minHeavyIntervalSec: number;
    smallRushMinCount: number;
    smallRushIntervalSec: number;
  };

  crowdAI: {
    /** Dev toggle: true = v0.3 frontline-directed crowd AI, false = v0.2 legacy enemy AI */
    enabled: boolean;
    /** Dev toggle: allow explicit local Breach openings (true in normal play) */
    breachEnabled: boolean;
    engageSlotSpacing: number;
    reserveRowSpacing: number;
    reserveColSpacing: number;
    slotHoldMinSec: number;
    slotAssignIntervalTicks: number; // 5Hz = 12 ticks
    groupReacquireDist: number;
    groupUnreachableSec: number;
    groupMaxTurnRateRad: number; // 45 deg/s
    corridorMargin: number;
    reservePressureRange: number;
    reservePressureWeight: number;
    reserveCapDefenseRatio: number;
    pressureSmoothTauSec: number;
    breachRhoHoldSec: number;
    breachGapHoldSec: number;
    breachCloseHoldSec: number;
    breachMaxSimultaneous: number;
    mediumSlotCapacityCost: number;
  };

  v04: {
    enabled: boolean;
    leaderId: 'A2';
    tacticalL2PressThreshold: number;
    tacticalL2ReleaseThreshold: number;
    leaderMoveSpeed: number;
    companionAnchorCatchupSpeed: number;
    leaderComboDamages: [number, number, number];
    leaderComboRange: number;
    leaderComboArcRad: number;
    leaderComboBufferSec: number;
    leaderComboStepMinSec: number;
    leaderComboStepMaxSec: number;
    leaderComboFinisherRecoverySec: number;
    leaderParryWindowSec: number;
    leaderParryCooldownSec: number;
    leaderEvadeDistance: number;
    leaderEvadeDurationSec: number;
    leaderEvadeInvulnSec: number;
    leaderEvadeCooldownSec: number;
    elasticFollowTauSec: number;
    elasticDeadzone: number;
    elasticEvadeSuppressSec: number;
    elasticHeadingHysteresisSec: number;
    magiRegionEnabled: boolean;
    magiHalfWidthNormal: number;
    magiHalfDepthNormal: number;
    magiCornerRadius: number;
    magiRingRadius: number;
    cameraThirdPersonDist: number;
    cameraThirdPersonHeight: number;
    cameraThirdPersonFov: number;
    cameraTacticalDist: number;
    cameraTacticalPitchDeg: number;
    cameraTacticalFov: number;
    cameraTransitionSec: number;
  };
}

export function createDefaultBalance(): BalanceConfig {
  return {
    tickRate: 60,
    dt: 1 / 60,
    aiIntervalTicks: 6, // 10Hz
    arenaHalfSize: 30, // 60m x 60m
    timeLimitSec: 8 * 60, // 8 minutes
    waveIntermissionSec: 10,
    waveHealRatio: 0.3,
    hpPenaltyEnabled: true,
    zocEnabled: true,

    roles: {
      anchor: {
        count: 3,
        maxHp: 200,
        speed: 2.5,
        autoDamage: 12,
        comboDamage: 30,
        range: 2.5,
        autoInterval: 1.5,
        comboRecovery: 1.5,
        radius: 0.55,
        autoWindup: 0.25,
        autoActive: 0.15,
        autoRecovery: 0.3,
        comboWindup: 0.18,
        comboActive: 0.15,
      },
      striker: {
        count: 3,
        maxHp: 120,
        speed: 5.5,
        autoDamage: 20,
        comboDamage: 50,
        range: 2.0,
        autoInterval: 1.2,
        comboRecovery: 2.0,
        radius: 0.48,
        autoWindup: 0.18,
        autoActive: 0.12,
        autoRecovery: 0.25,
        comboWindup: 0.15,
        comboActive: 0.15,
      },
      shooter: {
        count: 3,
        maxHp: 100,
        speed: 3.5,
        autoDamage: 10,
        comboDamage: 35,
        range: 14.0,
        autoInterval: 0.8,
        comboRecovery: 1.2,
        radius: 0.45,
        autoWindup: 0.15,
        autoActive: 0.08,
        autoRecovery: 0.2,
        comboWindup: 0.14,
        comboActive: 0.1,
      },
    },

    enemies: {
      small: {
        maxHp: 80,
        speed: 3.5,
        damage: 8,
        pressure: 20,
        telegraphSec: 0.5,
        attackInterval: 1.5,
        parryable: true,
        range: 1.9,
        radius: 0.5,
        aoeRadius: 0,
      },
      medium: {
        maxHp: 600,
        speed: 2.5,
        damage: 35,
        pressure: 100,
        telegraphSec: 0.9,
        attackInterval: 3.0,
        parryable: true,
        range: 2.8,
        radius: 1.0,
        aoeRadius: 2.6,
      },
      large: {
        maxHp: 8000,
        speed: 1.5,
        damage: 60,
        pressure: 250,
        telegraphSec: 1.5,
        attackInterval: 4.0,
        parryable: true,
        range: 5.5,
        radius: 2.4,
        aoeRadius: 6.5,
      },
    },

    zoc: {
      radius: 4.0,
      anchorSpacing: 6.0,
      smallBindCapacity: 3,
      boundSpeedMultiplier: 0.15,
      localInterceptRange: 1.5,
      reformTimeSec: 1.0,
      baseDefense: 100,
      rhoStableMax: 0.8,
      rhoContestedMax: 1.0,
      rhoRetreatMax: 1.4,
      rhoHysteresis: 0.1,
      rhoStateHoldSec: 0.3,
      maxRetreatSpeed: 0.8,
    },

    movement: {
      legionBaseSpeed: 3.6,
      legionCombatSpeedMultiplier: 0.55,
      legionPushSpeed: 1.8,
      maxRequestOffset: 5.0,
      facingHysteresisRad: 0.45,
      facingTurnRate: 1.4,
      positionDeadzoneStop: 0.6,
      positionDeadzoneResume: 0.95,
      targetMinHoldSec: 1.0,
      strikerMaxAssaultDist: 8.0,
    },

    combo: {
      minInputIntervalSec: 0.25,
      inputBufferSec: 0.2,
      maxBufferSize: 1,
      chainGraceSec: 1.5,
      weights: {
        reach: 1.0,
        effectiveness: 1.0,
        variety: 1.0,
        frontlinePenalty: 2.0,
      },
    },

    parry: {
      justWindowSec: 0.2,
      earlyGuardDurationSec: 0.4,
      earlyGuardCooldownSec: 0.8,
      staggerDurationSec: 0.8,
      reachBonus: 1.5,
    },

    evade: {
      distance: 2.0,
      durationSec: 0.25,
      cooldownSec: 1.0,
    },

    boss: {
      maxSummons: 2,
      summonCount: 6,
      armorExposeDurationSec: 4.5,
      armorExposeDamageMultiplier: 1.6,
      sweepRange: 6.5,
      sweepArcRad: Math.PI * 0.75,
      chargeRange: 11.0,
      chargeWidth: 3.8,
      aoeRadius: 6.5,
      rangedRadius: 3.5,
    },

    input: {
      gamepadDeadzone: 0.15,
      triggerThreshold: 0.5,
      aimSnapRadius: 4.5,
    },

    encirclement: {
      threatRadius: 14.0,
      sectorCount: 8,
      minThreatSectors: 3,
      enterHoldSec: 0.75,
      exitHoldSec: 2.0,
      minSectorThreatWeight: 0.5,
    },

    ringDefense: {
      outerRadius: 5.2,
      innerRadius: 2.1,
      moveSpeedMultiplier: 0.65,
      comboDamageMultiplier: 0.85,
      strikerAuxZocRadius: 2.6,
      strikerAuxBindCapacity: 1,
      strikerAuxSlowMultiplier: 0.45,
      strikerMaxRingAssaultDist: 3.2,
      transitionDurationSec: 0.65,
      unitMaxAccel: 28.0,
    },

    legionParry: {
      windowSec: 0.2,
      legionCooldownSec: 0.6,
      unitRecoverySec: 0.7,
      maxReachBonus: 2.0,
    },

    squadEvade: {
      distance: 3.0,
      durationSec: 0.4,
      cooldownSec: 1.5,
    },

    attackDirector: {
      maxHeavyTokens: 1,
      minHeavyIntervalSec: 0.5,
      smallRushMinCount: 4,
      smallRushIntervalSec: 5.5,
    },

    crowdAI: {
      enabled: true,
      breachEnabled: true,
      engageSlotSpacing: 1.4,
      reserveRowSpacing: 1.8,
      reserveColSpacing: 1.4,
      slotHoldMinSec: 1.0,
      slotAssignIntervalTicks: 12, // 5Hz at 60Hz sim
      groupReacquireDist: 6.0,
      groupUnreachableSec: 2.0,
      groupMaxTurnRateRad: (45 * Math.PI) / 180,
      corridorMargin: 0.5,
      reservePressureRange: 6.0,
      reservePressureWeight: 0.4,
      reserveCapDefenseRatio: 1.0,
      pressureSmoothTauSec: 0.3,
      breachRhoHoldSec: 0.75,
      breachGapHoldSec: 0.5,
      breachCloseHoldSec: 1.0,
      breachMaxSimultaneous: 2,
      mediumSlotCapacityCost: 2,
    },

    v04: {
      enabled: true,
      leaderId: 'A2',
      tacticalL2PressThreshold: 0.55,
      tacticalL2ReleaseThreshold: 0.4,
      leaderMoveSpeed: 3.5,
      companionAnchorCatchupSpeed: 4.2,
      leaderComboDamages: [12, 16, 24],
      leaderComboRange: 2.5,
      leaderComboArcRad: (130 * Math.PI) / 180,
      leaderComboBufferSec: 0.2,
      leaderComboStepMinSec: 0.25,
      leaderComboStepMaxSec: 0.45,
      leaderComboFinisherRecoverySec: 0.5,
      leaderParryWindowSec: 0.2,
      leaderParryCooldownSec: 0.6,
      leaderEvadeDistance: 2.5,
      leaderEvadeDurationSec: 0.3,
      leaderEvadeInvulnSec: 0.18,
      leaderEvadeCooldownSec: 0.7,
      elasticFollowTauSec: 0.25,
      elasticDeadzone: 0.6,
      elasticEvadeSuppressSec: 0.3,
      elasticHeadingHysteresisSec: 0.3,
      magiRegionEnabled: true,
      magiHalfWidthNormal: 6.2,
      magiHalfDepthNormal: 4.6,
      magiCornerRadius: 1.6,
      magiRingRadius: 4.9,
      cameraThirdPersonDist: 6.0,
      cameraThirdPersonHeight: 3.0,
      cameraThirdPersonFov: 55,
      cameraTacticalDist: 18.0,
      cameraTacticalPitchDeg: 60,
      cameraTacticalFov: 45,
      cameraTransitionSec: 0.3,
    },
  };
}
