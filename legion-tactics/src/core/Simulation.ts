import {
  clampVec2Arena,
  distVec2,
  formationToWorld,
  lerp,
  normalizeVec2,
  type Vec2,
} from './Math2D';
import { SeededRandom } from './Random';
import { EventBus } from './EventBus';
import {
  createDefaultBalance,
  type BalanceConfig,
  type EnemyKind,
  type EvaluationMode,
  type TacticalCommandType,
  type UnitRole,
} from '../config/balance';
import { FORMATIONS, UNIT_IDS, type UnitId } from '../config/formations';
import { WAVES, type SpawnSide, type WaveDefinition } from '../config/waves';
import { Unit } from '../entities/Unit';
import { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import { LegionController } from '../legion/LegionController';
import { FrontlineSystem, type AnchorZocInfo } from '../legion/FrontlineSystem';
import { BreachSystem } from '../legion/BreachSystem';
import { MagiRegion } from '../legion/MagiRegion';
import { TargetSelector } from '../combat/TargetSelector';
import { DamageSystem } from '../combat/DamageSystem';
import { ComboSystem, type ComboCandidate } from '../combat/ComboSystem';
import { ParrySystem, type ParryDebugInfo } from '../combat/ParrySystem';
import { EvadeSystem } from '../combat/EvadeSystem';
import { LeaderActionSystem } from '../combat/LeaderActionSystem';
import { AnchorAI } from '../ai/AnchorAI';
import { StrikerAI } from '../ai/StrikerAI';
import { ShooterAI } from '../ai/ShooterAI';
import { HugeAI, type BossSummonRequest } from '../ai/HugeAI';
import { EnemyAttackDirector, type AttackDirectorDebugInfo } from '../ai/EnemyAttackDirector';
import { EnemyGroupController } from '../ai/EnemyGroupController';
import { EngagementSlotSystem } from '../ai/EngagementSlotSystem';
import { CrowdSteering } from '../ai/CrowdSteering';
import { Telemetry } from '../debug/Telemetry';

export interface PlayerInputFrame {
  move: Vec2;
  /** v0.4: Camera yaw in radians (0 = facing North -Z) for camera-relative Leader movement */
  cameraYaw?: number;
  /** v0.4: True while L2 / Shift is held -> LegionTactical mode; false -> LeaderCombat mode */
  tacticalHeld?: boolean;
  aimWorldPos?: Vec2 | null;
  aimDir?: Vec2 | null;
  comboPressed: boolean;
  parryPressed: boolean;
  evadePressed: boolean;
  tacticalCommand: TacticalCommandType | null;
}

export function createEmptyInput(): PlayerInputFrame {
  return {
    move: { x: 0, z: 0 },
    cameraYaw: 0,
    tacticalHeld: false,
    aimWorldPos: null,
    aimDir: null,
    comboPressed: false,
    parryPressed: false,
    evadePressed: false,
    tacticalCommand: null,
  };
}

export interface PendingSpawn {
  spawnTick: number;
  warned: boolean;
  kind: EnemyKind;
  position: Vec2;
  groupId?: string;
}

export interface SimulationOptions {
  seed?: number;
  mode?: EvaluationMode;
  config?: BalanceConfig;
  waves?: WaveDefinition[];
}

export class Simulation {
  readonly config: BalanceConfig;
  readonly rng: SeededRandom;
  readonly events = new EventBus();
  readonly mode: EvaluationMode;
  readonly waves: WaveDefinition[];

  readonly legion: LegionController;
  readonly units: Unit[] = [];
  readonly enemies: Enemy[] = [];
  readonly activeAttacks: AttackInstance[] = [];
  readonly pendingSpawns: PendingSpawn[] = [];
  readonly telemetry: Telemetry;

  readonly frontlineSystem = new FrontlineSystem();
  readonly breachSystem = new BreachSystem();
  readonly magiRegion = new MagiRegion();
  readonly targetSelector = new TargetSelector();
  readonly damageSystem = new DamageSystem();
  readonly comboSystem = new ComboSystem();
  readonly parrySystem = new ParrySystem();
  readonly evadeSystem = new EvadeSystem();
  readonly leaderActionSystem = new LeaderActionSystem();

  readonly anchorAI = new AnchorAI();
  readonly strikerAI = new StrikerAI();
  readonly shooterAI = new ShooterAI();
  readonly hugeAI = new HugeAI();
  readonly attackDirector = new EnemyAttackDirector();
  readonly groupController = new EnemyGroupController();
  readonly engagementSlots = new EngagementSlotSystem();
  readonly crowdSteering = new CrowdSteering();

  tick = 0;
  remainingTimeSec: number;
  currentWaveIndex = -1;
  intermissionTimer = 0;
  isGameOver = false;
  victory = false;
  gameOverReason = '';

  lastZocInfo: AnchorZocInfo[] = [];
  lastParryDebug: ParryDebugInfo = {
    windowRemainingSec: 0,
    cooldownRemainingSec: 0,
    eligibleUnitIds: [],
    reservedPairs: [],
  };
  lastDirectorDebug: AttackDirectorDebugInfo = {
    maxTokens: 1,
    activeTokens: [],
    waitingEnemyIds: [],
    cooldownSec: 0,
    activeHeavyTelegraphs: 0,
  };
  topComboCandidate: ComboCandidate | null = null;
  allComboCandidates: ComboCandidate[] = [];

  /** Recorded input log for deterministic replay */
  readonly inputLog: Array<{ tick: number; input: PlayerInputFrame }> = [];

  private nextEnemyId = 1;
  private nextAttackId = 1;

  constructor(options: SimulationOptions = {}) {
    this.config = options.config ?? createDefaultBalance();
    this.rng = new SeededRandom(options.seed ?? 12345);
    this.mode = options.mode ?? 'D';
    this.waves = options.waves ?? WAVES;
    this.remainingTimeSec = this.config.timeLimitSec;

    this.legion = new LegionController({ x: 0, z: 14 });
    this.legion.combatMode = this.config.v04.enabled ? 'LeaderCombat' : 'LegionTactical';
    this.telemetry = new Telemetry(this.rng.seed, this.mode, this.config);

    // Subscribe telemetry & immediate slot release on enemy death
    this.events.subscribe((ev) => {
      this.telemetry.onEvent(ev, this.units);
      if (ev.type === 'enemy_killed') {
        this.engagementSlots.releaseEnemySlot(ev.tick, ev.enemyId);
      }
    });

    this.spawnAllies();
    // Initialize MagiRegion & frontline segments on tick 0 so initial wave spawns & groups have valid boundaries
    this.magiRegion.shape = this.magiRegion.computeCandidateShape(
      this.legion.effectiveAnchor,
      this.legion.heading,
      this.legion.isRingDefenseActive,
      this.config,
    );
    this.lastZocInfo = this.frontlineSystem.update(
      0,
      this.config.dt,
      this.legion.effectiveAnchor,
      this.legion.heading,
      this.legion.command,
      this.legion.isRingDefenseActive,
      this.units,
      this.enemies,
      this.activeAttacks,
      this.config,
      this.events,
    );
    if (this.waves.length > 0) {
      this.startNextWave();
    }
  }

  private spawnAllies(): void {
    const offsets = FORMATIONS.HOLD;
    for (const id of UNIT_IDS) {
      const role: UnitRole = id.startsWith('A')
        ? 'anchor'
        : id.startsWith('S')
          ? 'striker'
          : 'shooter';
      const off = offsets[id];
      const pos = formationToWorld(
        this.legion.effectiveAnchor,
        this.legion.heading,
        off.lateral,
        off.forward,
      );
      const unit = new Unit(id, role, this.config.roles[role], pos);
      this.units.push(unit);
    }
  }

  private createAttackId = (): number => {
    return this.nextAttackId++;
  };

  /**
   * Advances simulation by exactly one fixed tick (1/60s).
   * Tick order (Section 13):
   * 1. Input consumption (filtered by EvaluationMode)
   * 2. Tactics & formation update
   * 3. AI decision (every 6 ticks) & autonomous defense
   * 4. Defense intervention (parry/evade) & Combo action start
   * 5. Movement & collision separation
   * 6. ZOC recalculation
   * 7. Attack hit & damage resolution
   * 8. HP / timers / wave / victory-defeat update
   * 9. Telemetry sampling
   */
  step(rawInput: PlayerInputFrame = createEmptyInput()): void {
    if (this.isGameOver) return;

    this.tick += 1;
    const dt = this.config.dt;

    // Save previous positions for rendering interpolation and distance telemetry
    for (const u of this.units) {
      u.prevPosition.x = u.position.x;
      u.prevPosition.z = u.position.z;
    }
    for (const e of this.enemies) {
      e.prevPosition.x = e.position.x;
      e.prevPosition.z = e.position.z;
    }

    // 1. Filter input by EvaluationMode & route v0.4 CombatMode (LeaderCombat vs LegionTactical)
    const input = this.filterInputByMode(rawInput);
    const leader = this.getLeader();
    const v04Active = this.config.v04.enabled;
    const prevMode = this.legion.combatMode;
    if (v04Active && this.mode !== 'A') {
      const nextMode = input.tacticalHeld ? 'LegionTactical' : 'LeaderCombat';
      this.legion.setCombatMode(nextMode, this.tick, leader, this.events);
    }
    const modeJustSwitched = prevMode !== this.legion.combatMode;
    const isLeaderDirectControl =
      v04Active && this.mode !== 'A' && this.legion.combatMode === 'LeaderCombat';

    // Gate attack/parry/evade on the exact tick of mode switch so held buttons never misfire in new mode
    const comboPressed = modeJustSwitched ? false : input.comboPressed;
    const parryPressed = modeJustSwitched ? false : input.parryPressed;
    const evadePressed = modeJustSwitched ? false : input.evadePressed;

    const leaderMoveWorldDir = isLeaderDirectControl
      ? this.leaderActionSystem.toCameraRelativeMove(input.move, input.cameraYaw ?? 0)
      : { x: 0, z: 0 };

    if (
      comboPressed ||
      parryPressed ||
      evadePressed ||
      input.tacticalCommand !== null ||
      Math.abs(input.move.x) > 0.01 ||
      Math.abs(input.move.z) > 0.01
    ) {
      this.inputLog.push({
        tick: this.tick,
        input: {
          move: { ...input.move },
          cameraYaw: input.cameraYaw ?? 0,
          tacticalHeld: Boolean(input.tacticalHeld),
          aimWorldPos: input.aimWorldPos ? { ...input.aimWorldPos } : null,
          aimDir: input.aimDir ? { ...input.aimDir } : null,
          comboPressed,
          parryPressed,
          evadePressed,
          tacticalCommand: input.tacticalCommand,
        },
      });
    }

    // Update aim position and target selection
    this.updateAim(input);

    // Apply tactical command (only in LegionTactical mode when v0.4 is enabled)
    if (input.tacticalCommand && (!v04Active || this.legion.combatMode === 'LegionTactical')) {
      this.legion.setCommand(input.tacticalCommand, this.tick, this.events, true);
    }

    // Buffer Legion Combo input edge (only in LegionTactical mode when v0.4 is enabled)
    if (comboPressed && (!v04Active || this.legion.combatMode === 'LegionTactical')) {
      this.telemetry.recordComboInput();
      this.comboSystem.bufferInput(this.tick, this.legion, this.config);
    }

    // 2. Tactics, encirclement & formation update (Squad Evade only in LegionTactical mode when v0.4 is enabled)
    if (evadePressed && (!v04Active || this.legion.combatMode === 'LegionTactical')) {
      this.evadeSystem.trySquadEvade(
        this.tick,
        input.move,
        this.legion,
        this.units,
        this.activeAttacks,
        this.config,
        this.events,
      );
    }

    const prevEffAnchor = { x: this.legion.effectiveAnchor.x, z: this.legion.effectiveAnchor.z };
    const prevHeading = this.legion.heading;

    this.legion.updateMovementAndFormation(
      this.tick,
      dt,
      isLeaderDirectControl ? { x: 0, z: 0 } : input.move,
      this.units,
      this.enemies,
      this.activeAttacks,
      this.config,
      this.events,
      leaderMoveWorldDir,
    );

    // Update dynamic MagiRegion boundary (predicts enemy collisions; clamps squad advance if enemy pinned to wall)
    if (v04Active && this.config.v04.magiRegionEnabled) {
      const candidateShape = this.magiRegion.computeCandidateShape(
        this.legion.effectiveAnchor,
        this.legion.heading,
        this.legion.isRingDefenseActive,
        this.config,
      );
      const { accepted } = this.magiRegion.tryUpdateShape(
        candidateShape,
        this.enemies,
        this.config.arenaHalfSize,
      );
      if (!accepted) {
        // Revert squad anchor advance instead of swallowing or teleporting pinned enemy
        this.legion.effectiveAnchor = prevEffAnchor;
        this.legion.requestedAnchor = { ...prevEffAnchor };
        this.legion.heading = prevHeading;
        this.legion.formationSystem.updateFormationSlots(
          this.legion.effectiveAnchor,
          this.legion.heading,
          this.legion.command,
          this.legion.isRingDefenseActive,
          this.units,
          this.config,
        );
      }
    }

    // 3. Unit/Enemy timers, Crowd AI group/slot/breach updates, Attack Director & 10Hz AI
    this.updateUnitTimers(dt);
    this.updateEnemyTimers(dt);

    // v0.3 Crowd AI update using previous tick's confirmed frontline snapshot
    if (this.config.crowdAI.enabled) {
      const segments = this.frontlineSystem.getSegments();
      if (this.tick % 6 === 0) {
        this.groupController.update(
          dt * 6,
          this.legion.effectiveAnchor,
          segments,
          this.enemies,
          this.config,
        );
      }
      this.engagementSlots.update(
        this.tick,
        dt,
        segments,
        this.groupController.getGroups(),
        this.enemies,
        this.config,
        this.magiRegion,
      );
      this.breachSystem.update(this.tick, dt, segments, this.enemies, this.config);
    }

    this.lastDirectorDebug = this.attackDirector.update(
      this.tick,
      dt,
      this.enemies,
      this.activeAttacks,
      this.config,
    );

    if (this.tick % this.config.aiIntervalTicks === 0) {
      this.runAIDecisions(isLeaderDirectControl);
    }

    // Autonomous AI defense (mutually excluded from local evade during squad evade)
    this.evadeSystem.updateAutonomousDefense(
      this.tick,
      this.legion,
      this.units,
      this.activeAttacks,
      this.config,
      this.events,
    );

    // 4. Personal Actions (LeaderCombat) OR Legacy Legion Parry (only if v0.4 disabled)
    if (isLeaderDirectControl && leader) {
      this.leaderActionSystem.update(
        this.tick,
        dt,
        leader,
        leaderMoveWorldDir,
        comboPressed,
        parryPressed,
        evadePressed,
        this.enemies,
        this.activeAttacks,
        this.config,
        this.events,
        this.createAttackId,
      );
    } else if (!v04Active) {
      // v0.2 Legion Parry (explicitly disabled in both modes when v0.4 is enabled)
      if (parryPressed) {
        this.parrySystem.triggerLegionParry(this.tick, this.legion, this.config, this.events);
      }
      this.lastParryDebug = this.parrySystem.update(
        this.tick,
        dt,
        this.legion,
        this.units,
        this.enemies,
        this.activeAttacks,
        this.config,
        this.events,
      );
    }

    // Combo execution & candidate evaluation
    const aimedEnemy = this.getAimedEnemy();
    this.comboSystem.update(
      this.tick,
      aimedEnemy,
      this.units,
      this.legion,
      this.config,
      this.events,
      this.createAttackId,
      this.activeAttacks,
    );
    this.allComboCandidates = this.comboSystem.evaluateCandidates(
      this.tick,
      aimedEnemy,
      this.units,
      this.legion,
      this.config,
    );
    this.topComboCandidate = this.allComboCandidates[0] ?? null;

    // 5. Movement, Collision separation & MagiRegion zero-intrusion constraint
    this.updateMovements(dt, isLeaderDirectControl, leaderMoveWorldDir);
    this.resolveCollisions();
    if (v04Active && this.config.v04.magiRegionEnabled) {
      this.enforceMagiRegionOnEnemies();
    }

    // 6. ZOC & frontline recalculation (includes Striker aux ZOC during RingDefense & v0.3 segment pressure)
    this.lastZocInfo = this.frontlineSystem.update(
      this.tick,
      dt,
      this.legion.effectiveAnchor,
      this.legion.heading,
      this.legion.command,
      this.legion.isRingDefenseActive,
      this.units,
      this.enemies,
      this.activeAttacks,
      this.config,
      this.events,
    );

    // 7. Attack hit & defense resolution
    this.damageSystem.resolveAttacks(
      this.tick,
      this.units,
      this.enemies,
      this.activeAttacks,
      this.config,
      this.events,
    );

    // Clean up old resolved attacks (keep for a few ticks if needed, or prune immediately)
    this.pruneResolvedAttacks();

    // 8. Spawns, Waves, Timer & Win/Loss
    this.processPendingSpawns();
    this.updateWavesAndTimers(dt);

    // 9. Telemetry
    this.telemetry.sampleTick(
      this.tick,
      dt,
      this.units,
      this.enemies,
      this.legion,
      this.activeAttacks,
    );
  }

  private filterInputByMode(raw: PlayerInputFrame): PlayerInputFrame {
    const allowTacticsMove = this.mode === 'B' || this.mode === 'D';
    const allowActions = this.mode === 'C' || this.mode === 'D';
    const allowLeaderMove = this.config.v04.enabled && (this.mode === 'C' || this.mode === 'D');

    return {
      move: allowTacticsMove || allowLeaderMove ? raw.move : { x: 0, z: 0 },
      cameraYaw: raw.cameraYaw ?? 0,
      tacticalHeld: allowTacticsMove ? Boolean(raw.tacticalHeld) : false,
      aimWorldPos: raw.aimWorldPos ?? null,
      aimDir: raw.aimDir ? { ...raw.aimDir } : null,
      comboPressed: allowActions ? raw.comboPressed : false,
      parryPressed: allowActions ? raw.parryPressed : false,
      evadePressed: allowActions ? raw.evadePressed : false,
      tacticalCommand: allowTacticsMove ? raw.tacticalCommand : null,
    };
  }

  getLeader(): Unit | undefined {
    return this.units.find((u) => u.id === this.config.v04.leaderId);
  }

  private updateAim(input: PlayerInputFrame): void {
    if (input.aimWorldPos) {
      this.legion.aimWorldPos = clampVec2Arena(input.aimWorldPos, this.config.arenaHalfSize, 0.5);
      const dx = this.legion.aimWorldPos.x - this.legion.effectiveAnchor.x;
      const dz = this.legion.aimWorldPos.z - this.legion.effectiveAnchor.z;
      if (Math.hypot(dx, dz) > 0.2) {
        this.legion.aimDirection = normalizeVec2({ x: dx, z: dz });
      }
    } else if (input.aimDir && Math.hypot(input.aimDir.x, input.aimDir.z) > 0.1) {
      this.legion.aimDirection = normalizeVec2(input.aimDir);
      this.legion.aimWorldPos = clampVec2Arena(
        {
          x: this.legion.effectiveAnchor.x + this.legion.aimDirection.x * 10,
          z: this.legion.effectiveAnchor.z + this.legion.aimDirection.z * 10,
        },
        this.config.arenaHalfSize,
        0.5,
      );
    }

    const target = this.targetSelector.selectAimTarget(
      this.legion.aimWorldPos,
      this.enemies,
      this.config,
    );
    this.legion.selectedEnemyId = target ? target.id : null;
  }

  getAimedEnemy(): Enemy | null {
    if (!this.legion.selectedEnemyId) return null;
    const found = this.enemies.find((e) => e.id === this.legion.selectedEnemyId && e.isAlive);
    return found ?? null;
  }

  private updateUnitTimers(dt: number): void {
    for (const u of this.units) {
      const stats = this.config.roles[u.role];
      u.attackCooldown = Math.max(0, u.attackCooldown - dt);
      u.comboRecovery = Math.max(0, u.comboRecovery - dt);
      u.parryRecovery = Math.max(0, u.parryRecovery - dt);
      u.comboGhostTimer = Math.max(0, u.comboGhostTimer - dt);
      u.guardTimer = Math.max(0, u.guardTimer - dt);
      u.guardCooldown = Math.max(0, u.guardCooldown - dt);
      u.evadeCooldown = Math.max(0, u.evadeCooldown - dt);
      u.targetHoldTimer = Math.max(0, u.targetHoldTimer - dt);

      if (u.state === 'AutoAttack') {
        u.stateTimer -= dt;
        if (u.stateTimer <= 0) {
          if (u.attackPhase === 'windup') {
            u.attackPhase = 'active';
            u.stateTimer = stats.autoActive;
          } else if (u.attackPhase === 'active') {
            u.attackPhase = 'recovery';
            u.stateTimer = stats.autoRecovery;
          } else {
            u.attackPhase = 'none';
            u.activeAttackId = null;
            // Strikers return to slot after attacking
            u.state = u.role === 'striker' ? 'Return' : 'Hold';
          }
        }
      } else if (u.state === 'ComboAttack') {
        u.stateTimer -= dt;
        if (u.stateTimer <= 0) {
          if (u.attackPhase === 'windup') {
            u.attackPhase = 'active';
            u.stateTimer = stats.comboActive;
          } else {
            // Transition to Recovery and begin individual comboRecovery timer
            u.attackPhase = 'none';
            u.activeAttackId = null;
            u.state = 'Recovery';
            u.stateTimer = 0.14;
            u.comboRecovery = stats.comboRecovery;
          }
        }
      } else if (u.state === 'Recovery') {
        u.stateTimer -= dt;
        if (u.stateTimer <= 0) {
          // Melee combo uses ghost strike so physical body stays at slot; simply return to Hold
          u.state = 'Hold';
        }
      } else if (u.state === 'Defend') {
        u.stateTimer -= dt;
        if (u.stateTimer <= 0) {
          u.state = 'Hold';
        }
      } else if (u.state === 'Evade') {
        u.stateTimer -= dt;
        if (u.evadeStart && u.evadeTarget) {
          const t = Math.min(1, 1 - Math.max(0, u.stateTimer) / Math.max(0.01, u.evadeTotalDuration));
          u.position.x = lerp(u.evadeStart.x, u.evadeTarget.x, t);
          u.position.z = lerp(u.evadeStart.z, u.evadeTarget.z, t);
        }
        if (u.stateTimer <= 0) {
          u.evadeStart = null;
          u.evadeTarget = null;
          u.state = 'Return';
        }
      }
    }
  }

  private updateEnemyTimers(dt: number): void {
    for (const e of this.enemies) {
      if (!e.isAlive) continue;
      e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      e.armorExposedTimer = Math.max(0, e.armorExposedTimer - dt);

      if (e.state === 'stagger') {
        e.staggerTimer -= dt;
        if (e.staggerTimer <= 0) {
          e.state = 'approach';
        }
      } else if (e.state === 'windup') {
        const atk = this.activeAttacks.find((a) => a.id === e.activeAttackId);
        if (!atk || atk.resolved) {
          e.activeAttackId = null;
          e.state = 'approach';
        }
      }

      if (e.isCharging) {
        e.chargeTimer -= dt;
        if (e.chargeTimer <= 0) {
          e.isCharging = false;
        }
      }
    }
  }

  private runAIDecisions(isLeaderDirectControl = false): void {
    for (const u of this.units) {
      // In v0.4 LeaderCombat, Fixed Leader (A2) is directly controlled by player -> disable AI writes
      if (isLeaderDirectControl && u.id === this.config.v04.leaderId) {
        continue;
      }
      if (u.role === 'anchor') {
        this.anchorAI.decide(
          this.tick,
          u,
          this.enemies,
          this.config,
          this.events,
          this.createAttackId,
          this.activeAttacks,
        );
      } else if (u.role === 'striker') {
        this.strikerAI.decide(
          this.tick,
          u,
          this.legion.command,
          this.legion.isRingDefenseActive,
          this.enemies,
          this.config,
          this.events,
          this.createAttackId,
          this.activeAttacks,
        );
      } else {
        this.shooterAI.decide(
          this.tick,
          u,
          this.enemies,
          this.config,
          this.events,
          this.createAttackId,
          this.activeAttacks,
        );
      }
    }

    // Coordinate synchronized small-group rushes before individual enemy AI
    this.hugeAI.coordinateSmallGroupRush(
      this.tick,
      this.enemies,
      this.units,
      this.config,
      this.events,
      this.createAttackId,
      this.activeAttacks,
      this.attackDirector,
    );

    for (const e of this.enemies) {
      if (!e.isAlive) continue;
      this.hugeAI.decide(
        this.tick,
        e,
        this.units,
        this.config,
        this.events,
        this.createAttackId,
        this.activeAttacks,
        this.attackDirector,
        this.handleBossSummon,
      );
    }
  }

  private handleBossSummon = (req: BossSummonRequest): void => {
    const warnTicks = Math.round(1.0 * this.config.tickRate);
    const summonGroup = this.groupController.createGroup(
      req.bossPos,
      this.legion.effectiveAnchor,
      this.frontlineSystem.getSegments(),
    );
    for (let i = 0; i < req.count; i++) {
      const angle = (i / req.count) * Math.PI * 2 + this.rng.range(-0.2, 0.2);
      const dist = this.rng.range(4.5, 7.0);
      const pos = clampVec2Arena(
        {
          x: req.bossPos.x + Math.cos(angle) * dist,
          z: req.bossPos.z + Math.sin(angle) * dist,
        },
        this.config.arenaHalfSize,
        2.0,
      );
      this.pendingSpawns.push({
        spawnTick: this.tick + warnTicks,
        warned: false,
        kind: 'small',
        position: pos,
        groupId: summonGroup.id,
      });
    }
  };

  private updateMovements(
    dt: number,
    isLeaderDirectControl = false,
    leaderMoveWorldDir: Vec2 = { x: 0, z: 0 },
  ): void {
    for (const u of this.units) {
      if (u.state === 'Evade') {
        u.velocity = {
          x: (u.position.x - u.prevPosition.x) / dt,
          z: (u.position.z - u.prevPosition.z) / dt,
        };
        continue;
      }

      let desiredVel: Vec2;
      if (isLeaderDirectControl && u.id === this.config.v04.leaderId) {
        desiredVel = this.leaderActionSystem.computeMoveVelocity(u, leaderMoveWorldDir, this.config);
      } else if (this.legion.isSquadEvading && !u.isUninterruptible()) {
        // During squad directional step, steer briskly toward moving formation slot (respecting collisions)
        const toSlot = { x: u.slot.x - u.position.x, z: u.slot.z - u.position.z };
        const d = Math.hypot(toSlot.x, toSlot.z);
        const stepSpeed = this.config.squadEvade.distance / Math.max(0.05, this.config.squadEvade.durationSec);
        desiredVel = d > 0.1 ? { x: (toSlot.x / d) * stepSpeed, z: (toSlot.z / d) * stepSpeed } : { x: 0, z: 0 };
      } else if (u.role === 'anchor') {
        desiredVel = this.anchorAI.computeDesiredVelocity(u, this.enemies, this.config);
      } else if (u.role === 'striker') {
        desiredVel = this.strikerAI.computeDesiredVelocity(u, this.enemies, this.config);
      } else {
        desiredVel = this.shooterAI.computeDesiredVelocity(u, this.config);
      }

      // Apply acceleration-limited steering (no instant velocity teleport)
      const dvx = desiredVel.x - u.velocity.x;
      const dvz = desiredVel.z - u.velocity.z;
      const dvLen = Math.hypot(dvx, dvz);
      const maxDv = this.config.ringDefense.unitMaxAccel * dt;
      if (dvLen > maxDv && dvLen > 1e-6) {
        u.velocity = {
          x: u.velocity.x + (dvx / dvLen) * maxDv,
          z: u.velocity.z + (dvz / dvLen) * maxDv,
        };
      } else {
        u.velocity = desiredVel;
      }

      u.position.x += u.velocity.x * dt;
      u.position.z += u.velocity.z * dt;
      u.position = clampVec2Arena(u.position, this.config.arenaHalfSize, u.radius + 0.5);
    }

    for (const e of this.enemies) {
      if (!e.isAlive) {
        e.velocity = { x: 0, z: 0 };
        continue;
      }
      let vel: Vec2;
      if (this.config.crowdAI.enabled && e.kind !== 'large') {
        const group = this.groupController.getGroup(e.groupId);
        const seg = e.assignedSegmentId
          ? this.frontlineSystem.getSegmentById(e.assignedSegmentId)
          : undefined;
        const slot = this.engagementSlots.getSlotForEnemy(e.id);
        const breach = e.breachSegmentId
          ? this.breachSystem.getBreachForSegment(e.breachSegmentId)
          : undefined;
        vel = this.crowdSteering.computeVelocity(
          e,
          this.units,
          this.enemies,
          group,
          seg,
          slot,
          breach,
          this.config,
        );
      } else {
        vel = this.hugeAI.computeDesiredVelocity(e, this.units, this.config);
      }
      e.velocity = vel;
      e.position.x += vel.x * dt;
      e.position.z += vel.z * dt;
      e.position = clampVec2Arena(e.position, this.config.arenaHalfSize, e.radius + 0.5);
    }
  }

  /**
   * Circular collider local separation.
   * Limits pushout on Anchors so collisions never push them arbitrarily far from their assigned slot.
   */
  private resolveCollisions(): void {
    const aliveEnemies = this.enemies.filter((e) => e.isAlive);

    // Unit-Unit separation
    for (let i = 0; i < this.units.length; i++) {
      for (let j = i + 1; j < this.units.length; j++) {
        const a = this.units[i];
        const b = this.units[j];
        const minDist = a.radius + b.radius + 0.15;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.0001 && d < minDist) {
          const overlap = (minDist - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          const aWeight = a.role === 'anchor' ? 0.25 : 0.5;
          const bWeight = b.role === 'anchor' ? 0.25 : 0.5;
          a.position.x -= nx * overlap * aWeight;
          a.position.z -= nz * overlap * aWeight;
          b.position.x += nx * overlap * bWeight;
          b.position.z += nz * overlap * bWeight;
        }
      }
    }

    // Enemy-Enemy separation
    for (let i = 0; i < aliveEnemies.length; i++) {
      for (let j = i + 1; j < aliveEnemies.length; j++) {
        const a = aliveEnemies[i];
        const b = aliveEnemies[j];
        const minDist = a.radius + b.radius;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.0001 && d < minDist) {
          const overlap = (minDist - d) * 0.4;
          const nx = dx / d;
          const nz = dz / d;
          const aW = a.kind === 'large' ? 0.05 : 0.5;
          const bW = b.kind === 'large' ? 0.05 : 0.5;
          a.position.x -= nx * overlap * aW;
          a.position.z -= nz * overlap * aW;
          b.position.x += nx * overlap * bW;
          b.position.z += nz * overlap * bW;
        }
      }
    }

    // Unit-Enemy separation (Anchors resist being pushed off their slot)
    for (const u of this.units) {
      for (const e of aliveEnemies) {
        const minDist = u.radius + e.radius;
        const dx = e.position.x - u.position.x;
        const dz = e.position.z - u.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.0001 && d < minDist) {
          const overlap = minDist - d;
          const nx = dx / d;
          const nz = dz / d;
          const uPush = u.role === 'anchor' && e.kind !== 'large' ? 0.1 : 0.35;
          const ePush = e.kind === 'large' ? 0.05 : 1 - uPush;
          u.position.x -= nx * overlap * uPush;
          u.position.z -= nz * overlap * uPush;
          e.position.x += nx * overlap * ePush;
          e.position.z += nz * overlap * ePush;
        }
      }
      u.position = clampVec2Arena(u.position, this.config.arenaHalfSize, u.radius + 0.5);
    }

    // v0.3 Post-collision corridor constraint so separation never pushes non-breaching enemies around flanks
    if (this.config.crowdAI.enabled) {
      for (const e of aliveEnemies) {
        if (e.kind === 'large') continue;
        const group = this.groupController.getGroup(e.groupId);
        const seg = e.assignedSegmentId
          ? this.frontlineSystem.getSegmentById(e.assignedSegmentId)
          : undefined;
        this.crowdSteering.constrainPostCollisionPosition(e, group, seg, this.config);
        e.position = clampVec2Arena(e.position, this.config.arenaHalfSize, e.radius + 0.5);
      }
    }
  }

  /**
   * v0.4 Section 5: Enforces zero enemy intrusion into MagiRegion across small, medium, AND large enemies
   * using swept boundary collision + outward push (never teleports, never allows intrusion).
   */
  private enforceMagiRegionOnEnemies(): void {
    for (const e of this.enemies) {
      if (!e.isAlive) continue;
      const res = this.magiRegion.sweptConstrainMove(
        e.prevPosition,
        e.position,
        e.radius,
        this.config.arenaHalfSize,
      );
      if (res.contacted) {
        e.position.x = res.position.x;
        e.position.z = res.position.z;
        this.magiRegion.boundaryCollisions += 1;
        if (this.tick % 12 === 0) {
          this.events.emit({
            type: 'magi_boundary_contact',
            tick: this.tick,
            enemyId: e.id,
            position: { x: e.position.x, z: e.position.z },
          });
        }
      }
      if (this.magiRegion.isEnemyIntruding(e.position, e.radius)) {
        this.magiRegion.intrusionCount += 1;
      }
    }
  }

  private pruneResolvedAttacks(): void {
    for (let i = this.activeAttacks.length - 1; i >= 0; i--) {
      if (this.activeAttacks[i].resolved) {
        this.activeAttacks.splice(i, 1);
      }
    }
  }

  private startNextWave(): void {
    this.currentWaveIndex += 1;
    if (this.currentWaveIndex >= this.waves.length) {
      this.endGame(true, 'all_waves_cleared');
      return;
    }

    const wave = this.waves[this.currentWaveIndex];
    this.events.emit({
      type: 'wave_started',
      tick: this.tick,
      waveNumber: wave.waveNumber,
      name: wave.name,
    });

    for (const group of wave.groups) {
      const baseTicks = Math.round(group.delaySec * this.config.tickRate);
      const positions: Vec2[] = [];
      for (let i = 0; i < group.count; i++) {
        positions.push(this.pickSpawnPosition(group.side, i, group.count));
      }
      // Register an AssaultGroup per spawn direction/cluster (large boss uses dedicated AI)
      let assaultGroupId: string | undefined;
      if (group.kind !== 'large' && positions.length > 0) {
        const cx = positions.reduce((s, p) => s + p.x, 0) / positions.length;
        const cz = positions.reduce((s, p) => s + p.z, 0) / positions.length;
        const ag = this.groupController.createGroup(
          { x: cx, z: cz },
          this.legion.effectiveAnchor,
          this.frontlineSystem.getSegments(),
        );
        assaultGroupId = ag.id;
      }
      for (let i = 0; i < group.count; i++) {
        this.pendingSpawns.push({
          spawnTick: this.tick + baseTicks + i * 6,
          warned: false,
          kind: group.kind,
          position: positions[i],
          groupId: assaultGroupId,
        });
      }
    }
  }

  private pickSpawnPosition(side: SpawnSide, index: number, total: number): Vec2 {
    const half = this.config.arenaHalfSize - 3;
    const spread = total > 1 ? (index / (total - 1) - 0.5) * 20 : 0;
    const jitterX = this.rng.range(-1.5, 1.5);
    const jitterZ = this.rng.range(-1.5, 1.5);

    let pos: Vec2;
    if (side === 'north') {
      pos = { x: spread + jitterX, z: -half + jitterZ };
    } else if (side === 'west') {
      pos = { x: -half + jitterX, z: -6 + spread * 0.6 + jitterZ };
    } else {
      pos = { x: half + jitterX, z: -6 + spread * 0.6 + jitterZ };
    }

    // Ensure spawn never overlaps with any ally unit
    for (let attempt = 0; attempt < 5; attempt++) {
      const tooClose = this.units.some((u) => distVec2(u.position, pos) < 6.0);
      if (!tooClose) break;
      pos.z -= 4.0;
    }

    return clampVec2Arena(pos, this.config.arenaHalfSize, 2.0);
  }

  private processPendingSpawns(): void {
    const warnLeadTicks = Math.round(0.8 * this.config.tickRate);
    for (let i = this.pendingSpawns.length - 1; i >= 0; i--) {
      const sp = this.pendingSpawns[i];
      if (!sp.warned && sp.spawnTick - this.tick <= warnLeadTicks) {
        sp.warned = true;
        this.events.emit({
          type: 'enemy_spawn_warning',
          tick: this.tick,
          position: { ...sp.position },
          kind: sp.kind,
        });
      }
      if (this.tick >= sp.spawnTick) {
        this.pendingSpawns.splice(i, 1);
        this.spawnEnemy(sp.kind, sp.position, sp.groupId);
      }
    }
  }

  spawnEnemy(kind: EnemyKind, position: Vec2, groupId?: string): Enemy {
    const id = `E${this.nextEnemyId++}`;
    const stats = this.config.enemies[kind];
    const safePos =
      this.config.v04.enabled && this.config.v04.magiRegionEnabled
        ? this.magiRegion.enforceSpawnOutside(position, stats.radius, this.config.arenaHalfSize)
        : position;
    const enemy = new Enemy(id, kind, stats, safePos);
    if (kind !== 'large') {
      if (groupId && this.groupController.getGroup(groupId)) {
        enemy.groupId = groupId;
      } else {
        // Direct ad-hoc spawns (e.g., tests) also get an AssaultGroup from their spawn position
        const ag = this.groupController.createGroup(
          position,
          this.legion.effectiveAnchor,
          this.frontlineSystem.getSegments(),
        );
        enemy.groupId = ag.id;
      }
    }
    this.enemies.push(enemy);
    this.events.emit({
      type: 'enemy_spawned',
      tick: this.tick,
      enemyId: id,
      kind,
      position: { ...position },
    });
    return enemy;
  }

  private updateWavesAndTimers(dt: number): void {
    // Remaining time includes intermission (Section 10)
    this.remainingTimeSec = Math.max(0, this.remainingTimeSec - dt);
    if (this.remainingTimeSec <= 0) {
      this.endGame(false, 'time_limit_exceeded');
      return;
    }

    if (this.waves.length === 0) return;

    const anyAlive = this.enemies.some((e) => e.isAlive);
    const anyPending = this.pendingSpawns.length > 0;

    if (!anyAlive && !anyPending) {
      if (this.intermissionTimer <= 0) {
        const waveNumber = this.waves[this.currentWaveIndex]?.waveNumber ?? this.currentWaveIndex + 1;
        this.events.emit({
          type: 'wave_cleared',
          tick: this.tick,
          waveNumber,
        });

        // Heal all 9 Lilies by 30% maxHp on wave clear (Section 10)
        for (const u of this.units) {
          u.hp = Math.min(u.maxHp, u.hp + u.maxHp * this.config.waveHealRatio);
        }

        if (this.currentWaveIndex + 1 >= this.waves.length) {
          this.endGame(true, 'all_waves_cleared');
          return;
        }
        this.intermissionTimer = this.config.waveIntermissionSec;
      } else {
        this.intermissionTimer -= dt;
        if (this.intermissionTimer <= 0) {
          this.intermissionTimer = 0;
          this.startNextWave();
        }
      }
    }
  }

  private endGame(victory: boolean, reason: string): void {
    if (this.isGameOver) return;
    this.isGameOver = true;
    this.victory = victory;
    this.gameOverReason = reason;
    this.events.emit({
      type: 'game_over',
      tick: this.tick,
      victory,
      reason,
    });
  }

  getBoss(): Enemy | null {
    return this.enemies.find((e) => e.kind === 'large' && e.isAlive) ?? null;
  }

  getCurrentWaveNumber(): number {
    return this.waves[this.currentWaveIndex]?.waveNumber ?? 1;
  }
}
