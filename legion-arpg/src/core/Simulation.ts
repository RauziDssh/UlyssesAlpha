import {
  createDefaultBalance,
  type BalanceConfig,
  type EvaluationMode,
} from '../config/balance';
import { LEADER_ID, PARTY_ROSTER } from '../config/actions';
import { getActionDef, type ActionDef } from '../config/skills';
import { SimulationClock } from './Clock';
import { EventBus } from './EventBus';
import {
  clamp,
  clampVec2Arena,
  distVec2,
  forwardFromHeading,
  headingFromDir,
  lenVec2,
  localToWorld,
  normalizeVec2,
  rightFromHeading,
  type Vec2,
} from './Math2D';
import { SeededRandom } from './Random';
import { Unit } from '../entities/Unit';
import { Enemy } from '../entities/Enemy';
import { CombatModeManager } from '../control/CombatMode';
import { ControlOwnership } from '../control/ControlOwnership';
import { ActionReservationLedger } from '../combat/ActionReservation';
import { TargetSelector } from '../combat/TargetSelector';
import { StaggerSystem } from '../combat/StaggerSystem';
import { DamageSystem } from '../combat/DamageSystem';
import { ParrySystem } from '../combat/ParrySystem';
import { EvadeSystem } from '../combat/EvadeSystem';
import { LinkOpportunityManager } from '../combat/LinkOpportunity';
import { AttackSystem } from '../combat/AttackSystem';
import { StatusEffectSystem } from '../combat/StatusEffectSystem';
import { EffectResolver } from '../combat/EffectResolver';
import { GlobalLegionCombo } from '../combat/GlobalLegionCombo';
import { CommandEnergy } from '../command/CommandEnergy';
import { CommandController } from '../command/CommandController';
import { ActionQueue, type QueueEntry } from '../command/ActionQueue';
import { QueueExecutor } from '../command/QueueExecutor';
import { FormationOrderController } from '../command/FormationOrder';
import { buildQueuePreview, type QueuePreviewSummary } from '../command/ActionPreview';
import { PartyController } from '../party/PartyController';
import { AttackDirector } from '../ai/AttackDirector';
import { updateAnchorAI } from '../ai/AnchorAI';
import { updateStrikerAI } from '../ai/StrikerAI';
import { updateShooterAI } from '../ai/ShooterAI';
import { updateEnemyAI } from '../ai/EnemyAI';
import { EncounterController } from '../encounter/EncounterController';
import { OperationController } from '../strategy/OperationController';
import { computeEffectiveActionCost } from '../strategy/MagiEconomy';
import type { MagiFieldSample } from '../strategy/MagiField';
import { TelemetryCollector, type TelemetrySummary } from '../debug/Telemetry';

export type GameFieldMode = 'arena' | 'operation';

export interface SimInputFrame {
  /** Movement vector in camera-local XZ (x=right, z=forward where -1 is forward) */
  moveLocal: Vec2;
  /** Camera yaw in radians (0 = North (0, -1)) */
  cameraYaw: number;
  /** LeaderAction inputs */
  attackPressed: boolean;
  parryPressed: boolean;
  evadePressed: boolean;
  lockTogglePressed: boolean;
  /** E / Square: tap = 1 queue step, hold >= 0.30s = AutoDrain */
  queueTriggerPressed: boolean;
  queueTriggerHeld: boolean;
  /** V / R1+Square: Leader dedicated mechanical weapon transform (free, no CD, chainable) */
  weaponTransformPressed?: boolean;
  /** Q / Circle: cancel manual buffer or abort active GlobalCombo */
  cancelPressed: boolean;
  /** Hold state for CommandPause (L2 / Shift) */
  commandPauseHeld: boolean;
  /** CommandPause UI navigation inputs */
  uiAddPressed: boolean;
  uiCommitPressed: boolean;
  uiCancelPressed: boolean;
  uiCycleTargetPressed: boolean;
  uiDigitSelect: number | null;
  uiDpadDir: 'up' | 'down' | 'left' | 'right' | null;
  uiTabDelta?: -1 | 0 | 1;
  commandDirection: Vec2 | null;
}

export function createEmptyInput(cameraYaw = 0): SimInputFrame {
  return {
    moveLocal: { x: 0, z: 0 },
    cameraYaw,
    attackPressed: false,
    parryPressed: false,
    evadePressed: false,
    lockTogglePressed: false,
    queueTriggerPressed: false,
    queueTriggerHeld: false,
    weaponTransformPressed: false,
    cancelPressed: false,
    commandPauseHeld: false,
    uiAddPressed: false,
    uiCommitPressed: false,
    uiCancelPressed: false,
    uiCycleTargetPressed: false,
    uiDigitSelect: null,
    uiDpadDir: null,
    uiTabDelta: 0,
    commandDirection: null,
  };
}

export interface LinkToast {
  id: string;
  label: string;
  kind: 'manual' | 'auto' | 'command';
  remainingSec: number;
}

export interface ActiveQueueBanner {
  title: string;
  subtitle: string;
  kind: 'individual' | 'global' | 'combo';
  remainingSec: number;
}

interface ActiveQueuedSkill {
  actionId: string;
  entry: QueueEntry;
  actionDef: ActionDef;
  actorId: string;
  targetEnemyId: string | null;
  resolveTick: number;
  resolved: boolean;
}

interface ActiveGlobalComboStep {
  actionId: string;
  stepIndex: number;
  actorId: string;
  targetEnemyId: string;
  isFinish: boolean;
  baseDamage: number;
  resolveTick: number;
  resolved: boolean;
}

/**
 * Headless, deterministic 60Hz ARPG Combat Simulation (v1.1 Spec).
 * Strictly decoupled from Three.js rendering and DOM UI.
 */
export class Simulation {
  readonly config: BalanceConfig;
  readonly evalMode: EvaluationMode;
  readonly gameMode: GameFieldMode;
  readonly seed: number;
  readonly rng: SeededRandom;
  readonly clock: SimulationClock;
  readonly events = new EventBus();

  readonly modeManager = new CombatModeManager();
  readonly ownership = new ControlOwnership();

  readonly reservations = new ActionReservationLedger();
  readonly targetSelector = new TargetSelector();
  readonly staggerSystem = new StaggerSystem();
  readonly damageSystem = new DamageSystem();
  readonly parrySystem = new ParrySystem();
  readonly evadeSystem = new EvadeSystem();
  readonly linkManager = new LinkOpportunityManager();
  readonly attackSystem = new AttackSystem();
  readonly statuses = new StatusEffectSystem();
  readonly effectResolver = new EffectResolver();
  readonly globalCombo = new GlobalLegionCombo();

  readonly commandEnergy: CommandEnergy;
  readonly commandController = new CommandController();
  readonly actionQueue = new ActionQueue();
  readonly queueExecutor = new QueueExecutor();
  readonly formationOrder = new FormationOrderController();
  readonly partyController = new PartyController();
  readonly attackDirector = new AttackDirector();
  readonly encounterController = new EncounterController();
  readonly operation = new OperationController();
  readonly telemetry = new TelemetryCollector();

  strategyEnvironmentEnabled = true;

  units: Unit[] = [];
  enemies: Enemy[] = [];
  linkToasts: LinkToast[] = [];
  /** Center-screen banner shown when a queued skill or GlobalCombo step is confirmed & executing */
  activeQueueBanner: ActiveQueueBanner | null = null;

  /** True while a short skill / GlobalCombo cut-in cinematic freezes combat time */
  cinematicPaused = false;

  /** Single-slot normal attack input buffer */
  private attackBufferTimer = 0;

  /** Active started individual skills waiting for their EffectResolved tick */
  private activeSkills: ActiveQueuedSkill[] = [];
  /** Active GlobalLegionCombo step waiting for EffectResolved */
  private activeGlobalSteps: ActiveGlobalComboStep[] = [];
  /** Global order cooldowns (by actionDefId) */
  private globalOrderCooldowns = new Map<string, number>();

  private aiDecisionAccum = 0;
  private aiMoveTargets = new Map<string, Vec2 | null>();
  private enemyMoveIntents = new Map<string, { target: Vec2 | null; speedMult: number }>();
  private prevCommandPauseHeld = false;
  private nextActionSeq = 1;

  constructor(options?: {
    seed?: number;
    evalMode?: EvaluationMode;
    gameMode?: GameFieldMode;
    strategyEnvironmentEnabled?: boolean;
    startEncounterIndex?: number;
    singleEncounterMode?: boolean;
    unlimitedEnergy?: boolean;
    configOverrides?: Partial<BalanceConfig>;
  }) {
    this.seed = options?.seed ?? 1337;
    this.evalMode = options?.evalMode ?? 'full';
    this.gameMode = options?.gameMode ?? 'arena';
    this.strategyEnvironmentEnabled = options?.strategyEnvironmentEnabled ?? true;
    const base = createDefaultBalance(this.evalMode);
    if (options?.unlimitedEnergy !== undefined) {
      base.flags.unlimitedEnergy = options.unlimitedEnergy;
    }
    if (this.gameMode === 'operation') {
      base.arenaHalfSize = this.operation.opConfig.arenaHalfSize;
      base.timeLimitSec = this.operation.opConfig.timeLimitSec;
    }
    this.config = {
      ...base,
      ...(options?.configOverrides ?? {}),
    };
    this.rng = new SeededRandom(this.seed);
    this.clock = new SimulationClock(this.config.tickRate);
    this.commandEnergy = new CommandEnergy(this.config);

    this.events.subscribe((ev) => {
      this.telemetry.onEvent(ev, this.ownership.controlledUnitId);
      if (ev.type === 'auto_link_triggered') {
        this.pushToast(ev.label, 'auto');
      } else if (ev.type === 'global_combo_step') {
        const tag = ev.isFinish
          ? `全体コンボ FINISH: ${ev.actorId} (${ev.damage})`
          : `全体コンボ ${ev.stepIndex + 1}/6: ${ev.actorId}`;
        this.pushToast(tag, 'command');
        this.activeQueueBanner = {
          title: ev.isFinish ? `★ 全体コンボ FINISH — ${ev.actorId}` : `⚡ 全体レギオンコンボ ${ev.stepIndex + 1}/6 — ${ev.actorId}`,
          subtitle: `ダメージ ${ev.damage} / 対象 ${ev.enemyId}`,
          kind: 'combo',
          remainingSec: 1.5,
        };
      } else if (ev.type === 'queue_entry_started') {
        const def = getActionDef(ev.actionDefId);
        if (def) {
          if (def.scope === 'Individual') {
            this.pushToast(`${ev.actorId}：${def.name}`, 'manual');
          }
          this.activeQueueBanner = {
            title: `▶ ${ev.actorId ? `${ev.actorId} ` : '全体 '}${def.name}`,
            subtitle: def.description,
            kind: def.scope === 'Individual' ? 'individual' : def.scope === 'GlobalCombo' ? 'combo' : 'global',
            remainingSec: 1.4,
          };
        }
      } else if (ev.type === 'formation_changed' && ev.kind !== 'neutral') {
        this.pushToast(`陣形変更：${this.formationOrder.label}`, 'command');
      } else if (ev.type === 'territory_captured') {
        this.pushToast(`拠点制圧：${ev.nodeName} (+マギ供給)`, 'command');
      } else if (ev.type === 'reversal_activated') {
        this.pushToast(`一時反転展開 (10秒 / 半径18m)`, 'command');
      }
    });

    this.reset(options?.startEncounterIndex ?? 0, options?.singleEncounterMode ?? false);
  }

  reset(startEncounterIndex = 0, singleEncounterMode = false): void {
    this.clock.reset();
    this.events.clearHistory();
    this.modeManager.reset();
    this.ownership.reset(this.config.flags.leaderAutonomous);
    this.reservations.reset();
    this.targetSelector.reset();
    this.evadeSystem.reset();
    this.linkManager.reset();
    this.attackSystem.reset();
    this.statuses.reset();
    this.globalCombo.reset();
    this.commandEnergy.reset(this.config);
    this.commandController.reset();
    this.actionQueue.reset();
    this.queueExecutor.reset();
    this.formationOrder.reset();
    this.attackDirector.reset();
    this.encounterController.reset(startEncounterIndex, singleEncounterMode);

    this.linkToasts = [];
    this.activeQueueBanner = null;
    this.cinematicPaused = false;
    this.attackBufferTimer = 0;
    this.activeSkills = [];
    this.activeGlobalSteps = [];
    this.globalOrderCooldowns.clear();
    this.aiDecisionAccum = 0;
    this.aiMoveTargets.clear();
    this.enemyMoveIntents.clear();
    this.prevCommandPauseHeld = false;
    this.nextActionSeq = 1;

    const leaderSpawn: Vec2 =
      this.gameMode === 'operation'
        ? { ...this.operation.opConfig.leaderSpawnPos }
        : { x: 0, z: 9.0 };
    this.partyController.reset(leaderSpawn, this.config);

    this.units = PARTY_ROSTER.map((def) => {
      const pos = localToWorld(leaderSpawn, 0, def.homeLateral, def.homeForward);
      return new Unit(def, this.config, pos);
    });
    this.ownership.syncUnitOwners(this.units);
    this.telemetry.reset(this.units.map((u) => ({ id: u.id, role: u.role })));

    if (this.gameMode === 'operation') {
      this.operation.reset(this.config, this.strategyEnvironmentEnabled);
      this.enemies = [];
    } else {
      this.enemies = this.encounterController.spawnCurrentEncounter(
        this.config,
        this.partyController.magiRegion,
        this.events,
        this.clock.simTick,
      );
    }
  }

  getLeader(): Unit {
    return this.units.find((u) => u.id === LEADER_ID) ?? this.units[0];
  }

  getControlledUnit(): Unit {
    return this.getLeader();
  }

  getActiveTargetEnemy(): Enemy | null {
    const controlled = this.getControlledUnit();
    return this.targetSelector.selectTarget(this.enemies, controlled.position, controlled.facing);
  }

  getCurrentMagiSample(): MagiFieldSample | null {
    if (this.gameMode !== 'operation') return null;
    return this.operation.currentSample;
  }

  getMatchStatus(): 'playing' | 'transition' | 'victory' | 'timeout' {
    return this.gameMode === 'operation'
      ? this.operation.missionState
      : this.encounterController.status;
  }

  getEffectiveActionCost(baseCost: number): number {
    return computeEffectiveActionCost(baseCost, this.getCurrentMagiSample());
  }

  confirmReversalReservation(): { ok: boolean; reason: string } {
    if (this.gameMode !== 'operation') return { ok: false, reason: '作戦モード専用' };
    const sample = this.operation.sampleAt(this.getLeader().position, this.clock.simTick);
    const val = this.operation.reversal.validate(
      sample,
      this.commandEnergy.value,
      this.config.flags.unlimitedEnergy,
      this.operation.strategyEnvironmentEnabled,
      this.clock.simTick,
      this.config.tickRate,
      this.operation.opConfig,
    );
    if (!val.ok) {
      this.commandController.setNotice(val.reason);
      return val;
    }
    this.operation.reversal.pendingConfirmed = true;
    this.commandController.setNotice('一時反転を予約確定（Shift/L2を離すと発動）');
    return { ok: true, reason: '' };
  }

  cancelReversalReservation(): void {
    this.operation.reversal.pendingConfirmed = false;
    this.commandController.setNotice('一時反転の予約を取消しました');
  }

  getDraftPreview(): QueuePreviewSummary {
    const list = this.actionQueue.isEditing
      ? this.actionQueue.draft
      : this.actionQueue.committedPending;
    const costMult = this.getCurrentMagiSample()?.costMultiplier ?? 1.0;
    return buildQueuePreview(
      list,
      this.units,
      this.enemies,
      this.statuses,
      this.commandEnergy.value,
      this.config.flags.unlimitedEnergy,
      this.config.relayAssaultMaxDist,
      costMult,
    );
  }

  getGlobalOrderCooldown(actionDefId: string): number {
    if (actionDefId === 'global_legion_combo') return this.globalCombo.cooldownSec;
    return this.globalOrderCooldowns.get(actionDefId) ?? 0;
  }

  /**
   * Returns remaining cooldown seconds for any Individual or Global actionDefId.
   */
  getActionCooldown(actionDefId: string): number {
    const def = getActionDef(actionDefId);
    if (!def) return 0;
    if (def.scope === 'Individual' && def.actorId) {
      const unit = this.units.find((u) => u.id === def.actorId);
      return unit ? unit.cooldowns.skill : 0;
    }
    return this.getGlobalOrderCooldown(actionDefId);
  }

  /**
   * Immediately adds the currently selected action to the live queue (no separate commit step needed).
   * Blocks selection if the action is on cooldown or exceeds current CommandEnergy.
   */
  addSelectedActionToQueue(): { ok: boolean; reason: string } {
    const defId = this.commandController.selectedActionDefId;
    const def = getActionDef(defId);
    if (!def) return { ok: false, reason: '未定義のアクション' };

    const cd = this.getActionCooldown(defId);
    if (cd > 0.05) {
      const msg = `${def.actorId ? `${def.actorId} ` : ''}${def.name} はCD中 (残り ${cd.toFixed(1)}s)`;
      this.commandController.setNotice(msg);
      return { ok: false, reason: msg };
    }

    const projectedCost = this.actionQueue.draftTotalCost + def.cost;
    if (!this.config.flags.unlimitedEnergy && projectedCost > this.commandEnergy.value + 1e-4) {
      const msg = `Energy不足 (必要計 ${projectedCost} / 所持 ${Math.floor(this.commandEnergy.value)})`;
      this.commandController.setNotice(msg);
      return { ok: false, reason: msg };
    }

    if (!this.actionQueue.isEditing) {
      this.actionQueue.beginEdit();
    }
    const res = this.actionQueue.addToDraft(defId, {
      enemyId: this.commandController.selectedEnemyId,
      allyId: null,
      direction: { ...this.commandController.selectedDirection },
    });
    if (!res.ok) {
      this.commandController.setNotice(res.reason);
      return res;
    }

    // Sync immediately to committedPending so leaving CommandPause keeps the exact order without a commit step
    this.syncDraftToCommitted();
    this.commandController.setNotice(`キューに追加: ${def.actorId ? `${def.actorId} ` : ''}${def.name}`);
    return { ok: true, reason: '' };
  }

  removeQueueEntryInPause(index: number): void {
    if (!this.actionQueue.isEditing) this.actionQueue.beginEdit();
    if (this.actionQueue.removeFromDraft(index)) {
      this.syncDraftToCommitted();
    }
  }

  moveQueueEntryInPause(index: number, delta: -1 | 1): void {
    if (!this.actionQueue.isEditing) this.actionQueue.beginEdit();
    if (this.actionQueue.moveDraftEntry(index, delta)) {
      this.syncDraftToCommitted();
    }
  }

  /** Resets (clears) all unstarted queued actions inside tactical pause */
  resetQueueInPause(): void {
    if (!this.actionQueue.isEditing) this.actionQueue.beginEdit();
    this.actionQueue.clearDraft();
    this.syncDraftToCommitted();
    this.commandController.setNotice('キューをリセットしました');
  }

  private syncDraftToCommitted(): void {
    this.actionQueue.committedPending = this.actionQueue.draft.map((e) => ({
      ...e,
      targetSpec: { ...e.targetSpec, direction: { ...e.targetSpec.direction } },
      state: 'Ready',
      failureReason: '',
    }));
    this.actionQueue.revision++;
  }

  setCinematicPause(paused: boolean): void {
    if (this.cinematicPaused !== paused) {
      this.cinematicPaused = paused;
      this.clock.discardAccumulator();
    }
  }

  setSystemPause(paused: boolean, reason: 'user' | 'blur' | 'gamepad_disconnect' | null = 'user'): void {
    const wasPaused = this.modeManager.isSystemPaused();
    this.modeManager.setSystemPause(paused, reason);
    if (paused !== wasPaused) {
      this.clock.discardAccumulator();
      this.attackBufferTimer = 0;
      this.queueExecutor.clearInputAndAutoDrain();
      if (!paused) {
        if (this.actionQueue.isEditing) {
          this.actionQueue.cancelEdit();
        }
        this.prevCommandPauseHeld = false;
      }
    }
  }

  /**
   * Real-time frame update (handles CommandPause UI & fixed 60Hz combat ticks).
   */
  stepFrame(realDt: number, input: SimInputFrame): number {
    if (!this.modeManager.isSystemPaused()) {
      for (let i = this.linkToasts.length - 1; i >= 0; i--) {
        this.linkToasts[i].remainingSec -= realDt;
        if (this.linkToasts[i].remainingSec <= 0) this.linkToasts.splice(i, 1);
      }
      if (this.activeQueueBanner) {
        this.activeQueueBanner.remainingSec -= realDt;
        if (this.activeQueueBanner.remainingSec <= 0) {
          this.activeQueueBanner = null;
        }
      }
    }

    this.handleCommandPauseTransition(input);

    if (this.modeManager.isCommandPaused() && !this.modeManager.isSystemPaused()) {
      this.handleCommandPauseInput(input);
    }

    const ticksToRun = this.clock.advanceFrame(
      realDt,
      this.modeManager.isCommandPaused() || this.cinematicPaused,
      this.modeManager.isSystemPaused(),
    );

    let tickInput = input;
    for (let i = 0; i < ticksToRun; i++) {
      this.stepSimTick(tickInput);
      tickInput = {
        ...input,
        attackPressed: false,
        parryPressed: false,
        evadePressed: false,
        lockTogglePressed: false,
        queueTriggerPressed: false,
        weaponTransformPressed: false,
        cancelPressed: false,
        uiAddPressed: false,
        uiCommitPressed: false,
        uiCancelPressed: false,
        uiCycleTargetPressed: false,
        uiDigitSelect: null,
        uiDpadDir: null,
        uiTabDelta: 0,
      };
    }

    return ticksToRun;
  }

  /**
   * Executes one deterministic 60Hz combat tick (Section 16.4 order).
   */
  stepSimTick(input: SimInputFrame): void {
    const matchStatus = this.getMatchStatus();
    if (matchStatus === 'victory' || matchStatus === 'timeout') {
      return;
    }

    this.clock.stepSimTick();
    const dt = this.clock.fixedDt;
    const tick = this.clock.simTick;

    // 1. Ownership, status expiry, pending Reversal validation/activation, and queue start
    this.ownership.syncUnitOwners(this.units);
    this.reservations.pruneExpired(tick);
    this.statuses.pruneExpired(tick);

    if (this.gameMode === 'operation') {
      const revRes = this.operation.processPendingReversal(
        this.getLeader().position,
        this.commandEnergy.value,
        (c) => this.commandEnergy.spend(c),
        this.config.flags.unlimitedEnergy,
        tick,
        this.config.tickRate,
        this.events,
      );
      if (revRes.rejectedReason) {
        this.commandController.setNotice(`反転不成立: ${revRes.rejectedReason}`);
      }
    }

    // Handle Q / Circle: cancel manual buffer or abort active GlobalCombo
    if (input.cancelPressed) {
      this.queueExecutor.cancelManualBuffer();
      if (this.globalCombo.state.active) {
        this.globalCombo.end();
        this.queueExecutor.notifyEffectResolved();
        this.commandController.setNotice('全体レギオンコンボを中断しました');
      }
    }

    const hasQueueWork =
      this.config.flags.enableActionQueue &&
      (this.globalCombo.state.active || this.actionQueue.committedPending.length > 0);
    this.queueExecutor.updateInput(
      input.queueTriggerPressed,
      input.queueTriggerHeld,
      hasQueueWork,
      tick,
      dt,
      this.config.tickRate,
    );

    if (this.queueExecutor.canAttemptStart(tick)) {
      this.tryStartNextQueueOrComboStep(tick);
    }

    // 2. Target, autonomous links, and normal attack buffer
    const controlled = this.getControlledUnit();
    if (input.lockTogglePressed) {
      this.targetSelector.cycleLock(this.enemies, controlled.position, controlled.facing);
    }

    this.linkManager.prune(tick, this.enemies);
    const autoLinkDispatch = this.linkManager.tryDispatchAutoLink(
      this.units,
      this.enemies,
      this.ownership.controlledUnitId,
      this.reservations,
      this.config,
      tick,
    );
    if (autoLinkDispatch) {
      this.startAllyLinkAssault(
        autoLinkDispatch.responder,
        autoLinkDispatch.opportunity.enemyId,
        autoLinkDispatch.opportunity.id,
        autoLinkDispatch.opportunity.depth + 1,
        tick,
        autoLinkDispatch.opportunity.sourceId,
        autoLinkDispatch.opportunity.kind,
        autoLinkDispatch.label,
      );
    }

    if (input.attackPressed) {
      this.attackBufferTimer = this.config.attackBufferSec;
    } else if (this.attackBufferTimer > 0) {
      this.attackBufferTimer = Math.max(0, this.attackBufferTimer - dt);
    }

    // 3. Controlled Leader personal actions (v1.1: strictly personal combo, NEVER triggers queue/relay)
    const moveWorld = this.cameraLocalToWorld(input.moveLocal, input.cameraYaw);
    if (!this.config.flags.leaderAutonomous) {
      this.processLeaderPersonalActions(controlled, moveWorld, input, tick);
    }

    this.aiDecisionAccum += dt;
    const aiInterval = 1 / Math.max(1, this.config.aiRateHz);
    if (this.aiDecisionAccum >= aiInterval) {
      this.aiDecisionAccum = 0;
      this.runAIDecisions(tick);
    }

    // 4. Move units & enemies, update MagiRegion (non-pushing), resolve collisions
    this.integrateUnitMovements(controlled, moveWorld, dt, tick);
    this.partyController.updateReferenceFrameAndMagi(this.getLeader(), this.enemies, this.config, dt);
    this.partyController.updateRolePositions(
      this.units,
      controlled,
      input.cameraYaw,
      this.enemies,
      this.formationOrder.policy,
      this.config,
      dt,
    );
    this.integrateEnemyMovements(dt);
    this.resolveMutualCollisions();
    this.verifyMagiZeroIntrusion();

    // 5 & 6. Resolve active queued skills, GlobalCombo steps, and normal/enemy AttackInstances
    this.resolveActiveQueuedSkills(tick);
    this.resolveActiveGlobalComboSteps(tick);

    this.attackSystem.resolveTick(
      tick,
      this.units,
      this.enemies,
      this.ownership.controlledUnitId,
      this.config,
      this.damageSystem,
      this.staggerSystem,
      this.parrySystem,
      this.linkManager,
      this.commandEnergy,
      this.events,
      {
        onEnemyAttackEnded: (atk) => {
          if (atk.usesHeavyToken) {
            this.attackDirector.release(atk.sourceId, this.config);
            const enemy = this.enemies.find((e) => e.id === atk.sourceId);
            if (enemy) {
              enemy.hasAttackToken = false;
              if (enemy.currentAttackId === atk.id) enemy.currentAttackId = null;
              if (enemy.state === 'Windup' || enemy.state === 'Attack') {
                enemy.state = 'Recover';
                enemy.stateTimer = 0.4;
              }
            }
          }
        },
      },
      this.statuses,
      this.getCurrentMagiSample()?.recoveryMultiplier ?? 1.0,
    );

    // Cleanup for defeated enemies
    for (const e of this.enemies) {
      if (!e.isAlive) {
        if (e.hasAttackToken) {
          this.attackDirector.release(e.id, this.config);
          e.hasAttackToken = false;
        }
        this.attackSystem.cancelAttacksBySource(e.id);
        this.statuses.clearTarget(e.id);
        const released = this.reservations.releaseByEnemy(e.id);
        for (const uid of released) {
          const u = this.units.find((unit) => unit.id === uid);
          if (u) {
            u.reservationId = null;
            u.assaultTargetId = null;
            u.assaultAttackKind = null;
          }
        }
      }
    }

    // 7. Tick timers, weapon transforms, GlobalCombo, FormationPolicy, CommandEnergy, and Encounter transitions
    for (const u of this.units) u.tickTimers(dt);
    this.updateWeaponTransformCompletions(tick);
    for (const e of this.enemies) if (e.isAlive) e.tickTimers(dt);
    for (const [k, v] of this.globalOrderCooldowns.entries()) {
      const next = Math.max(0, v - dt);
      if (next <= 0) this.globalOrderCooldowns.delete(k);
      else this.globalOrderCooldowns.set(k, next);
    }

    this.evadeSystem.tick(dt);
    this.commandController.tickCombat(dt);
    this.attackDirector.tick(dt);
    this.formationOrder.tick(dt, this.enemies, tick);
    this.actionQueue.pruneCompletedActive();

    const gcTick = this.globalCombo.tick(dt, tick, this.enemies);
    if (gcTick.endedReason) {
      this.commandController.setNotice(gcTick.endedReason);
      this.queueExecutor.notifyEffectResolved();
    }

    if (this.gameMode === 'operation') {
      const opRes = this.operation.updateEndOfTick(
        this.getLeader().position,
        this.units,
        this.enemies,
        this.clock.combatTimeSec,
        this.config,
        this.partyController.magiRegion,
        this.events,
        tick,
      );
      if (opRes.spawnedEnemies) {
        this.enemies = opRes.spawnedEnemies;
        this.targetSelector.clearLock();
      }
      if (opRes.disengaged) {
        // Section 22.6 & T42: Safe cleanup on disengage (enemies saved in snapshot, never reset)
        for (const e of this.enemies) {
          if (e.hasAttackToken) {
            this.attackDirector.release(e.id, this.config);
            e.hasAttackToken = false;
          }
          this.attackSystem.cancelAttacksBySource(e.id);
        }
        this.enemies = [];
        this.targetSelector.clearLock();
        this.actionQueue.clearPending();
        this.queueExecutor.clearInputAndAutoDrain();
        this.queueExecutor.notifyEffectResolved();
        this.globalCombo.end();
        this.formationOrder.reset();
        this.reservations.reset();
      }

      // Apply environment-scaled Magi recovery after sampling updated leader position
      this.commandEnergy.tick(dt, this.config, this.operation.currentSample.recoveryMultiplier);

      if (this.operation.missionState !== 'playing') {
        this.actionQueue.clearPending();
        this.queueExecutor.clearInputAndAutoDrain();
        this.queueExecutor.notifyEffectResolved();
        this.globalCombo.end();
        this.formationOrder.reset();
      }
    } else {
      this.commandEnergy.tick(dt, this.config, 1.0);

      const prevStatus = this.encounterController.status;
      const encRes = this.encounterController.update(
        this.enemies,
        this.units,
        this.clock.combatTimeSec,
        this.config,
        this.partyController.magiRegion,
        this.events,
        tick,
        dt,
      );

      if (prevStatus === 'playing' && this.encounterController.status !== 'playing') {
        this.actionQueue.clearPending();
        this.queueExecutor.clearInputAndAutoDrain();
        this.queueExecutor.notifyEffectResolved();
        this.globalCombo.end();
        this.formationOrder.reset();
      }

      if (encRes.newlySpawned) {
        this.enemies = encRes.newlySpawned;
        this.targetSelector.clearLock();
      }
    }
  }

  private handleCommandPauseTransition(input: SimInputFrame): void {
    if (this.modeManager.isSystemPaused()) return;
    const status = this.getMatchStatus();
    if (status === 'victory' || status === 'timeout') {
      return;
    }

    const held = input.commandPauseHeld;
    if (held && !this.prevCommandPauseHeld) {
      if (this.modeManager.enterCommandPause()) {
        this.clock.discardAccumulator();
        this.attackBufferTimer = 0;
        this.queueExecutor.clearInputAndAutoDrain();
        this.commandController.onEnterPause(this.targetSelector.lockedEnemyId, this.enemies);
        this.actionQueue.beginEdit();
        this.events.emit({
          type: 'mode_changed',
          tick: this.clock.simTick,
          from: 'LeaderAction',
          to: 'CommandPause',
          controlledUnitId: this.ownership.controlledUnitId,
        });
      }
    } else if (!held && this.prevCommandPauseHeld && this.modeManager.isCommandPaused()) {
      // Keep the exact queue built in tactical view without requiring a separate commit step
      if (this.actionQueue.isEditing) {
        this.syncDraftToCommitted();
        this.actionQueue.cancelEdit();
      }
      this.modeManager.exitCommandPause('LeaderAction');
      this.clock.discardAccumulator();
      this.attackBufferTimer = 0;
      this.queueExecutor.clearInputAndAutoDrain();
      this.events.emit({
        type: 'mode_changed',
        tick: this.clock.simTick,
        from: 'CommandPause',
        to: 'LeaderAction',
        controlledUnitId: this.ownership.controlledUnitId,
      });
    }
    this.prevCommandPauseHeld = held;
  }

  private handleCommandPauseInput(input: SimInputFrame): void {
    if (input.uiDigitSelect !== null) {
      this.commandController.selectByDigit(input.uiDigitSelect);
    }
    if (input.commandDirection && lenVec2(input.commandDirection) > 0.1) {
      this.commandController.setDirection(input.commandDirection);
    } else if (lenVec2(input.moveLocal) > 0.25) {
      const dirWorld = this.cameraLocalToWorld(input.moveLocal, input.cameraYaw);
      this.commandController.setDirection(dirWorld);
    }
    if (input.uiCycleTargetPressed) {
      const alive = this.enemies.filter((e) => e.isAlive);
      const idx = alive.findIndex((e) => e.id === this.commandController.selectedEnemyId);
      const next = alive[(idx + 1) % alive.length];
      if (next) this.commandController.setTargetEnemy(next.id);
    }
    // L1/R1 (or Z/C / [/]) switches tactical tabs
    if (input.uiTabDelta === -1) this.commandController.cycleTab(-1, this.gameMode === 'operation');
    if (input.uiTabDelta === 1) this.commandController.cycleTab(1, this.gameMode === 'operation');

    // Strategy Map tab controls (Section 15.4: no queue add/drain while viewing Strategy Map)
    if (this.commandController.activeTab === 'strategy' && this.gameMode === 'operation') {
      const nodeIds = this.operation.nodes.map((n) => n.nodeId);
      if (input.uiDpadDir === 'up') this.commandController.cycleNodeSelection(nodeIds, -1);
      if (input.uiDpadDir === 'down') this.commandController.cycleNodeSelection(nodeIds, 1);
      if (input.uiCommitPressed) {
        this.operation.setWaypoint(this.commandController.selectedNodeId);
        this.commandController.setNotice(`目的マーカー設定: ${this.commandController.selectedNodeId}`);
      }
      if (input.uiCancelPressed) {
        this.cancelReversalReservation();
      }
      return;
    }

    if (input.uiDpadDir === 'up') this.commandController.moveActionSelection(-1);
    if (input.uiDpadDir === 'down') this.commandController.moveActionSelection(1);
    if (this.commandController.activeTab === 'individual') {
      if (input.uiDpadDir === 'left') this.commandController.cycleActorSkill(-1);
      if (input.uiDpadDir === 'right') this.commandController.cycleActorSkill(1);
    }

    // E / Square or Space / Cross immediately adds selected action to queue (no separate commit required)
    if (input.uiAddPressed || input.uiCommitPressed) {
      this.addSelectedActionToQueue();
    }
    // Right Click / R1 / Q / Circle resets the queue in tactical view
    if (input.uiCancelPressed) {
      this.resetQueueInPause();
    }
  }

  /**
   * Shared entry point for both Manual tap and Hold AutoDrain (Section 7.2 & T25).
   */
  private tryStartNextQueueOrComboStep(tick: number): void {
    // Priority 1: Continue active GlobalLegionCombo internal steps before advancing outer queue (T29)
    if (this.globalCombo.state.active) {
      this.executeNextGlobalComboStep(tick);
      return;
    }

    const head = this.actionQueue.peekHead();
    if (!head) return;
    const def = getActionDef(head.actionDefId);
    if (!def) {
      this.actionQueue.failHead('未定義のアクション');
      return;
    }

    // Check effective energy cost at start tick (Section 11.3 & T41: hold up to 2s if short, fail unspent on timeout)
    const effectiveCost = this.getEffectiveActionCost(def.cost);
    if (!this.config.flags.unlimitedEnergy && !this.commandEnergy.canAfford(effectiveCost)) {
      const timedOut = this.queueExecutor.trackTemporaryHold(
        tick,
        this.config.tickRate,
        `マギ不足 (必要 ${effectiveCost})`,
      );
      if (timedOut) {
        this.failHeadEntry(head, `マギ不足 (必要 ${effectiveCost})`, tick);
      }
      return;
    }

    if (def.scope === 'GlobalCombo') {
      this.tryStartGlobalComboEntry(head, def, effectiveCost, tick);
    } else if (def.scope === 'GlobalOrder') {
      this.tryStartGlobalOrderEntry(head, def, effectiveCost, tick);
    } else {
      this.tryStartIndividualEntry(head, def, effectiveCost, tick);
    }
  }

  private tryStartIndividualEntry(head: QueueEntry, def: ActionDef, effectiveCost: number, tick: number): void {
    const actor = this.units.find((u) => u.id === def.actorId);
    if (!actor) {
      this.failHeadEntry(head, '実行者不明', tick);
      return;
    }

    // Verify target for enemy-targeted skills (never silently switch target; T27)
    let targetEnemy: Enemy | null = null;
    if (def.targetType === 'enemy') {
      targetEnemy = this.enemies.find((e) => e.id === head.targetSpec.enemyId && e.isAlive) ?? null;
      if (!targetEnemy) {
        this.failHeadEntry(head, '対象敵が撃破済み/無効', tick);
        return;
      }
      const dist = distVec2(actor.position, targetEnemy.position);
      const maxReach =
        actor.role === 'shooter'
          ? def.range + targetEnemy.radius
          : def.range + targetEnemy.radius + this.config.relayAssaultMaxDist;
      if (dist > maxReach) {
        const timedOut = this.queueExecutor.trackTemporaryHold(tick, this.config.tickRate, `${actor.id}: 射程外`);
        if (timedOut) this.failHeadEntry(head, '射程外/接近タイムアウト', tick);
        return;
      }
    }

    // Temporary busy / cooldown check (hold up to 2.0s before failing)
    if (actor.cooldowns.skill > 0) {
      const timedOut = this.queueExecutor.trackTemporaryHold(tick, this.config.tickRate, `${actor.id}: CD中`);
      if (timedOut) this.failHeadEntry(head, 'スキルCD中', tick);
      return;
    }
    if (actor.uninterruptible || actor.state === 'Evade' || !this.reservations.canReserve(actor.id, 90)) {
      const timedOut = this.queueExecutor.trackTemporaryHold(tick, this.config.tickRate, `${actor.id}: 行動中`);
      if (timedOut) this.failHeadEntry(head, '実行者行動不能タイムアウト', tick);
      return;
    }

    // Start accepted! Deduct effectiveCost ONCE, reserve actor, lock EffectResolved gate
    if (!this.config.flags.unlimitedEnergy) {
      this.commandEnergy.spend(effectiveCost);
    }
    const activeEntry = this.actionQueue.shiftHeadToActive()!;
    const actionId = `qact_${this.nextActionSeq++}`;
    const src = this.queueExecutor.consumeRequestAndLockGate(actionId, tick, this.config.tickRate);

    const durationTicks = Math.max(2, Math.round((def.windupSec + def.activeSec) * this.config.tickRate));
    const res = this.reservations.reserve(
      actor.id,
      actionId,
      90,
      'command',
      targetEnemy?.id ?? null,
      tick,
      durationTicks + 4,
    );
    if (res) actor.reservationId = res.id;

    actor.cooldowns.skill = def.cooldownSec;
    actor.state = 'Technique';
    actor.stateTimer = def.windupSec + def.activeSec + def.recoverySec;
    actor.uninterruptible = false;

    // Auto-transform weapon into the required mode for the unique skill
    const reqMode = def.role === 'shooter' || def.range >= 10 ? 'ranged' : 'melee';
    if (actor.weaponMode !== reqMode) {
      const fromMode = actor.weaponMode;
      actor.startWeaponTransform(reqMode, 0.22, 1.0);
      this.events.emit({
        type: 'weapon_transformed',
        tick,
        unitId: actor.id,
        fromMode,
        toMode: reqMode,
        phase: 'start',
        position: { ...actor.position },
        isLeader: actor.isLeader,
      });
    }

    if (targetEnemy) {
      const dir = normalizeVec2({
        x: targetEnemy.position.x - actor.position.x,
        z: targetEnemy.position.z - actor.position.z,
      });
      actor.facing = headingFromDir(dir.x, dir.z);

      // Ghost strike visual for melee individual skills when beyond close reach
      const dist = distVec2(actor.position, targetEnemy.position);
      if (actor.role !== 'shooter' && dist > def.range + targetEnemy.radius) {
        const stopDist = Math.max(0.8, targetEnemy.radius + 0.9);
        const strikePos: Vec2 = {
          x: actor.position.x + dir.x * Math.max(0, dist - stopDist),
          z: actor.position.z + dir.z * Math.max(0, dist - stopDist),
        };
        actor.ghostTimer = 0.34;
        this.events.emit({
          type: 'ghost_strike',
          tick,
          sourceId: actor.id,
          role: actor.role === 'anchor' ? 'anchor' : 'striker',
          origin: { ...actor.position },
          targetPos: strikePos,
          durationSec: 0.34,
        });
      }
    }

    const resolveTick = tick + Math.max(1, Math.round(def.windupSec * this.config.tickRate));
    this.activeSkills.push({
      actionId,
      entry: activeEntry,
      actionDef: def,
      actorId: actor.id,
      targetEnemyId: targetEnemy?.id ?? null,
      resolveTick,
      resolved: false,
    });

    this.events.emit({
      type: 'queue_entry_started',
      tick,
      entryId: activeEntry.entryId,
      actionDefId: def.id,
      actorId: actor.id,
      source: src,
      cost: this.config.flags.unlimitedEnergy ? 0 : effectiveCost,
    });
  }

  private tryStartGlobalOrderEntry(head: QueueEntry, def: ActionDef, effectiveCost: number, tick: number): void {
    const cd = this.getGlobalOrderCooldown(def.id);
    if (cd > 0) {
      const timedOut = this.queueExecutor.trackTemporaryHold(tick, this.config.tickRate, `${def.name}: CD中`);
      if (timedOut) this.failHeadEntry(head, '全体指示CD中', tick);
      return;
    }

    if (def.formationKind === 'offensive') {
      const enemy = this.enemies.find((e) => e.id === head.targetSpec.enemyId && e.isAlive);
      if (!enemy) {
        this.failHeadEntry(head, '攻勢対象敵が無効', tick);
        return;
      }
    }

    if (!this.config.flags.unlimitedEnergy) {
      this.commandEnergy.spend(effectiveCost);
    }
    const activeEntry = this.actionQueue.shiftHeadToActive()!;
    const src = this.queueExecutor.consumeRequestAndLockGate(null, tick, this.config.tickRate);
    this.globalOrderCooldowns.set(def.id, def.cooldownSec);

    if (def.formationKind) {
      this.formationOrder.applyOrder(def.formationKind, head.targetSpec.enemyId, tick);
      this.events.emit({
        type: 'formation_changed',
        tick,
        kind: def.formationKind,
        targetEnemyId: head.targetSpec.enemyId,
      });
    } else if (def.id === 'global_legion_evade') {
      this.evadeSystem.triggerLegionEvade(
        this.units,
        head.targetSpec.direction,
        this.config,
        this.events,
        tick,
      );
    }

    activeEntry.state = 'Completed';
    this.events.emit({
      type: 'queue_entry_started',
      tick,
      entryId: activeEntry.entryId,
      actionDefId: def.id,
      actorId: null,
      source: src,
      cost: this.config.flags.unlimitedEnergy ? 0 : effectiveCost,
    });
    this.events.emit({
      type: 'queue_entry_resolved',
      tick,
      entryId: activeEntry.entryId,
      actionDefId: def.id,
      actorId: null,
      outcome: 'applied',
    });
  }

  private tryStartGlobalComboEntry(head: QueueEntry, def: ActionDef, effectiveCost: number, tick: number): void {
    if (!this.config.flags.enableGlobalCombo) {
      this.failHeadEntry(head, '評価モードにより全体コンボ無効', tick);
      return;
    }

    const enemy = this.enemies.find((e) => e.id === head.targetSpec.enemyId && e.isAlive) ?? null;
    const check = this.globalCombo.canStart(
      this.units,
      enemy,
      this.ownership.leaderId,
      this.reservations,
      this.config,
      this.clock.combatTimeSec,
    );
    if (!check.ok || !enemy) {
      this.failHeadEntry(head, check.reason, tick);
      return;
    }

    if (!this.config.flags.unlimitedEnergy) {
      this.commandEnergy.spend(effectiveCost);
    }
    const activeEntry = this.actionQueue.shiftHeadToActive()!;
    this.globalCombo.start(
      activeEntry.entryId,
      enemy.id,
      this.config.flags.unlimitedEnergy ? 0 : effectiveCost,
      tick,
      this.config.tickRate,
    );

    const src = this.queueExecutor.pendingRequest?.source ?? 'manual';
    this.events.emit({
      type: 'queue_entry_started',
      tick,
      entryId: activeEntry.entryId,
      actionDefId: def.id,
      actorId: this.ownership.leaderId,
      source: src,
      cost: this.config.flags.unlimitedEnergy ? 0 : effectiveCost,
    });

    // Immediately execute Step 0 (Leader opening) using the same launch input (no extra press required!)
    this.executeNextGlobalComboStep(tick);
  }

  private executeNextGlobalComboStep(tick: number): void {
    const gc = this.globalCombo.state;
    const enemy = this.enemies.find((e) => e.id === gc.targetEnemyId && e.isAlive);
    if (!enemy) {
      this.globalCombo.end();
      this.queueExecutor.consumeRequestAndLockGate(null, tick, this.config.tickRate);
      return;
    }

    const leader = this.getLeader();
    let actor: Unit | null = null;
    let baseDamage = 0;
    let isFinish = false;

    if (gc.stepIndex === 0) {
      actor = leader;
      baseDamage = this.globalCombo.leaderOpeningDamage;
    } else if (gc.stepIndex < gc.maxSteps - 1) {
      // Pick eligible non-leader ally not yet executed
      const candidates = this.globalCombo.evaluateAllyCandidates(
        this.units,
        enemy,
        this.ownership.leaderId,
        this.reservations,
        this.config,
        this.clock.combatTimeSec,
        gc.executedActorIds,
      );
      if (candidates.length > 0) {
        actor = candidates[0];
        baseDamage = this.globalCombo.getAllyStepDamage(actor.role);
      } else {
        // No more eligible allies -> jump straight to Leader Finish
        gc.stepIndex = gc.maxSteps - 1;
        actor = leader;
        baseDamage = this.globalCombo.finishBaseDamage;
        isFinish = true;
      }
    } else {
      actor = leader;
      baseDamage = this.globalCombo.finishBaseDamage;
      isFinish = true;
    }

    const actionId = `gcstep_${this.nextActionSeq++}`;
    this.queueExecutor.consumeRequestAndLockGate(actionId, tick, this.config.tickRate);

    const dir = normalizeVec2({
      x: enemy.position.x - actor.position.x,
      z: enemy.position.z - actor.position.z,
    });
    actor.facing = headingFromDir(dir.x, dir.z);
    actor.state = 'LinkAttack';
    actor.stateTimer = 0.28;
    actor.lastLinkTimeSec = this.clock.combatTimeSec;

    if (actor.role !== 'shooter') {
      const dist = distVec2(actor.position, enemy.position);
      if (dist > this.config.roles[actor.role].attackRange + enemy.radius) {
        const stopDist = Math.max(0.8, enemy.radius + 0.9);
        const strikePos: Vec2 = {
          x: actor.position.x + dir.x * Math.max(0, dist - stopDist),
          z: actor.position.z + dir.z * Math.max(0, dist - stopDist),
        };
        actor.ghostTimer = 0.34;
        this.events.emit({
          type: 'ghost_strike',
          tick,
          sourceId: actor.id,
          role: actor.role === 'anchor' ? 'anchor' : 'striker',
          origin: { ...actor.position },
          targetPos: strikePos,
          durationSec: 0.34,
        });
      }
    }

    const res = this.reservations.reserve(actor.id, actionId, 95, 'command', enemy.id, tick, 14);
    if (res) actor.reservationId = res.id;

    const currentStep = gc.stepIndex;
    this.activeGlobalSteps.push({
      actionId,
      stepIndex: currentStep,
      actorId: actor.id,
      targetEnemyId: enemy.id,
      isFinish,
      baseDamage,
      resolveTick: tick + 5, // ~0.08s crisp strike timing
      resolved: false,
    });

    this.globalCombo.advanceStep(actor.id, tick, this.config.tickRate);
  }

  private resolveActiveQueuedSkills(tick: number): void {
    for (let i = this.activeSkills.length - 1; i >= 0; i--) {
      const sk = this.activeSkills[i];
      if (tick < sk.resolveTick) continue;

      const actor = this.units.find((u) => u.id === sk.actorId);
      const targetEnemy = sk.targetEnemyId
        ? this.enemies.find((e) => e.id === sk.targetEnemyId && e.isAlive) ?? null
        : null;

      let outcome: 'hit' | 'miss' | 'applied' | 'interrupted' = 'miss';
      if (actor) {
        this.reservations.release(actor.id, actor.reservationId ?? undefined);
        actor.reservationId = null;

        if (sk.actionDef.targetType === 'party') {
          this.effectResolver.resolveActionEffects(
            sk.actionDef,
            actor,
            null,
            this.units,
            this.statuses,
            this.staggerSystem,
            this.config,
            this.events,
            tick,
            true,
          );
          outcome = 'applied';
        } else if (targetEnemy) {
          const res = this.effectResolver.resolveActionEffects(
            sk.actionDef,
            actor,
            targetEnemy,
            this.units,
            this.statuses,
            this.staggerSystem,
            this.config,
            this.events,
            tick,
            true,
          );
          outcome = res.hit ? 'hit' : 'miss';
        }
      }

      sk.resolved = true;
      sk.entry.state = 'Completed';
      this.queueExecutor.notifyEffectResolved(sk.actionId);
      this.events.emit({
        type: 'queue_entry_resolved',
        tick,
        entryId: sk.entry.entryId,
        actionDefId: sk.actionDef.id,
        actorId: sk.actorId,
        outcome,
      });
      this.activeSkills.splice(i, 1);
    }
  }

  private resolveActiveGlobalComboSteps(tick: number): void {
    for (let i = this.activeGlobalSteps.length - 1; i >= 0; i--) {
      const st = this.activeGlobalSteps[i];
      if (tick < st.resolveTick) continue;

      const actor = this.units.find((u) => u.id === st.actorId);
      const enemy = this.enemies.find((e) => e.id === st.targetEnemyId && e.isAlive);

      if (actor) {
        this.reservations.release(actor.id, actor.reservationId ?? undefined);
        actor.reservationId = null;
      }

      if (actor && enemy) {
        const atkBoost = this.statuses.getAllyAttackBonus(actor.id);
        const vulnBonus = this.statuses.getEnemyVulnerableBonus(enemy.id);
        const breakMult = st.isFinish && enemy.state === 'Staggered' ? this.globalCombo.finishBreakMultiplier : 1.0;
        const vulnStacks = st.isFinish ? this.statuses.getStacks(enemy.id, 'vulnerable') : 0;
        const flatBonus = st.isFinish ? vulnStacks * this.globalCombo.finishBonusPerVulnerable : 0;

        const mult = clamp((1 + atkBoost) * (1 + vulnBonus) * breakMult, 0.5, 5.0);
        const dmg = enemy.applyDamage((st.baseDamage + flatBonus) * mult * actor.attackMultiplier);

        if (st.isFinish && vulnStacks > 0) {
          this.statuses.consumeStatus(enemy.id, 'vulnerable');
        }

        this.events.emit({
          type: 'damage_dealt',
          tick,
          attackId: st.actionId,
          sourceId: actor.id,
          targetId: enemy.id,
          targetIsEnemy: true,
          damage: dmg,
          isWeakPoint: false,
          isLink: true,
          linkType: 'command',
          position: { x: enemy.position.x, z: enemy.position.z },
        });

        this.events.emit({
          type: 'global_combo_step',
          tick,
          stepIndex: st.stepIndex,
          actorId: actor.id,
          enemyId: enemy.id,
          isFinish: st.isFinish,
          damage: dmg,
          from: { ...actor.position },
          to: { ...enemy.position },
        });

        if (!enemy.isAlive) {
          this.events.emit({
            type: 'enemy_defeated',
            tick,
            enemyId: enemy.id,
            enemyKind: enemy.kind,
            position: { x: enemy.position.x, z: enemy.position.z },
          });
          this.globalCombo.end();
        } else {
          this.staggerSystem.applyStagger(enemy, 15, this.config, this.events, tick);
        }
      }

      st.resolved = true;
      this.queueExecutor.notifyEffectResolved(st.actionId);
      this.activeGlobalSteps.splice(i, 1);
    }
  }

  private failHeadEntry(head: QueueEntry, reason: string, tick: number): void {
    const failed = this.actionQueue.failHead(reason);
    this.queueExecutor.clearTemporaryHold();
    this.queueExecutor.consumeRequestAndLockGate(null, tick, this.config.tickRate);
    this.commandController.setNotice(`${head.actorId ?? '全体'}: ${reason}`);
    if (failed) {
      this.events.emit({
        type: 'queue_entry_failed',
        tick,
        entryId: failed.entryId,
        actionDefId: failed.actionDefId,
        reason,
      });
    }
  }

  private updateWeaponTransformCompletions(tick: number): void {
    for (const u of this.units) {
      if (u.weaponTransformTarget !== null && u.weaponTransformTimer <= 0) {
        const fromMode = u.weaponMode;
        const toMode = u.weaponTransformTarget;
        u.weaponMode = toMode;
        u.weaponTransformTarget = null;
        u.weaponTransformBlend = toMode === 'ranged' ? 1 : 0;

        this.events.emit({
          type: 'weapon_transformed',
          tick,
          unitId: u.id,
          fromMode,
          toMode,
          phase: 'complete',
          position: { ...u.position },
          isLeader: u.isLeader,
        });

        // Leader consecutive transform buffer: immediately chain into the next transform!
        if (u.isLeader && u.queuedTransformToggle) {
          u.queuedTransformToggle = false;
          this.triggerLeaderWeaponTransform(u, tick);
        }
      }
    }
  }

  private triggerLeaderWeaponTransform(leader: Unit, tick: number): boolean {
    // Cannot cancel uninterruptible attack recovery or active evade; buffer instead (prevents exploit)
    if (
      leader.state === 'Evade' ||
      ((leader.state === 'ManualAttack' || leader.state === 'Technique') && !leader.attackCancelable)
    ) {
      leader.queuedTransformToggle = true;
      return false;
    }

    if (leader.isTransformingWeapon) {
      // Consecutive clack-clack transform input buffer!
      leader.queuedTransformToggle = true;
      return false;
    }

    const fromMode = leader.weaponMode;
    const toMode = fromMode === 'melee' ? 'ranged' : 'melee';
    if (leader.startWeaponTransform(toMode, 0.26, 0)) {
      this.events.emit({
        type: 'weapon_transformed',
        tick,
        unitId: leader.id,
        fromMode,
        toMode,
        phase: 'start',
        position: { ...leader.position },
        isLeader: true,
      });
      return true;
    }
    return false;
  }

  private processLeaderPersonalActions(
    leader: Unit,
    moveWorld: Vec2,
    input: SimInputFrame,
    tick: number,
  ): void {
    // Dedicated Leader Weapon Transform (V / R1+Square): free, no CD, usable while moving, chainable
    if (input.weaponTransformPressed) {
      this.triggerLeaderWeaponTransform(leader, tick);
    } else if (
      leader.queuedTransformToggle &&
      !leader.isTransformingWeapon &&
      leader.state !== 'Evade' &&
      leader.attackCancelable
    ) {
      leader.queuedTransformToggle = false;
      this.triggerLeaderWeaponTransform(leader, tick);
    }

    if (input.evadePressed) {
      if (this.evadeSystem.triggerPersonalEvade(leader, moveWorld, this.config, this.events, tick)) {
        return;
      }
    }

    if (input.parryPressed) {
      if (this.parrySystem.triggerParry(leader, this.config, false)) {
        return;
      }
    }

    // Section 6.2 & T07: Normal attack is strictly Leader's personal 3-hit combo (melee or ranged mode)
    if (this.attackBufferTimer > 0) {
      if (leader.state === 'Evade' || leader.isTransformingWeapon) return;
      if (leader.state === 'ManualAttack' && !leader.attackCancelable) return;
      if (leader.state === 'Technique' && !leader.attackCancelable) return;
      if (leader.state === 'Recover' && leader.stateTimer > 0) return;

      const target = this.getActiveTargetEnemy();
      this.spawnLeaderPersonalAttack(leader, target, tick);
      this.attackBufferTimer = 0;
    }
  }

  private spawnLeaderPersonalAttack(leader: Unit, target: Enemy | null, tick: number): void {
    const isRanged = leader.weaponMode === 'ranged';
    let dir = forwardFromHeading(leader.facing);
    const maxAssistDist = isRanged ? 14.0 : 5.5;
    if (target && distVec2(leader.position, target.position) <= maxAssistDist) {
      dir = normalizeVec2({
        x: target.position.x - leader.position.x,
        z: target.position.z - leader.position.z,
      });
      leader.facing = headingFromDir(dir.x, dir.z);
    }

    const step = leader.comboStep % 3;
    const interval = this.config.leaderComboIntervals[step];
    const isFinalStep = step === 2;

    if (isRanged) {
      const rangedDamages: [number, number, number] = [14, 16, 22];
      this.attackSystem.spawnAttack(
        {
          sourceId: leader.id,
          sourceIsEnemy: false,
          category: 'leader_normal',
          shape: 'ranged',
          origin: leader.position,
          direction: dir,
          targetId: target ? target.id : null,
          targetPos: target
            ? { ...target.position }
            : { x: leader.position.x + dir.x * 12, z: leader.position.z + dir.z * 12 },
          range: 13.0,
          radius: 0.6,
          windupSec: 0.08,
          activeSec: 0.06,
          recoverySec: isFinalStep ? 0.35 : interval * 0.55,
          damage: rangedDamages[step],
          staggerDamage: isFinalStep ? 10 : this.config.staggerValues.normal,
        },
        tick,
        this.config,
        this.events,
      );
    } else {
      const dmg = this.config.leaderComboDamages[step];
      this.attackSystem.spawnAttack(
        {
          sourceId: leader.id,
          sourceIsEnemy: false,
          category: 'leader_normal',
          shape: 'cone',
          origin: leader.position,
          direction: dir,
          targetId: null,
          targetPos: {
            x: leader.position.x + dir.x * 2.2,
            z: leader.position.z + dir.z * 2.2,
          },
          range: this.config.roles.anchor.attackRange + 0.5,
          radius: 1.6,
          coneHalfAngleRad: Math.PI * 0.44,
          windupSec: 0.08,
          activeSec: 0.1,
          recoverySec: isFinalStep ? this.config.leaderComboFinalRecoverySec : interval * 0.55,
          damage: dmg,
          staggerDamage: isFinalStep ? 12 : this.config.staggerValues.normal,
          causesLaunch: isFinalStep,
        },
        tick,
        this.config,
        this.events,
      );
    }

    leader.state = 'ManualAttack';
    leader.stateTimer = isFinalStep ? this.config.leaderComboFinalRecoverySec : interval;
    leader.attackCancelable = !isFinalStep;
    leader.comboStep = isFinalStep ? 0 : step + 1;
    leader.comboResetTimer = 1.1;
  }

  private startAllyLinkAssault(
    unit: Unit,
    enemyId: string,
    opportunityId: string,
    linkDepth: number,
    tick: number,
    sourceId: string,
    linkKind:
      | 'bind_assault'
      | 'armor_break_heavy'
      | 'parry_counter'
      | 'launch_air_shot'
      | 'stagger_player_followup'
      | 'threat_anchor_cover',
    toastLabel: string,
  ): void {
    const enemy = this.enemies.find((e) => e.id === enemyId && e.isAlive);
    if (!enemy) {
      this.reservations.release(unit.id);
      unit.reservationId = null;
      return;
    }

    const stats = this.config.roles[unit.role];
    const dmg = stats.autoLinkDamage;
    const stagger = this.config.staggerValues.autoLink;

    this.events.emit({
      type: 'auto_link_triggered',
      tick,
      opportunityId,
      kind: linkKind,
      sourceId,
      responderId: unit.id,
      enemyId: enemy.id,
      label: toastLabel,
      from: { ...unit.position },
      to: { ...enemy.position },
    });

    const dist = distVec2(unit.position, enemy.position);
    const reach = stats.attackRange + enemy.radius;

    if (unit.role === 'shooter' || dist <= reach) {
      this.executeAutoLinkStrikeNow(unit, enemy, dmg, stagger, opportunityId, linkDepth, tick);
    } else if (unit.role === 'striker' && dist <= reach + this.config.relayAssaultMaxDist) {
      const dir = normalizeVec2({
        x: enemy.position.x - unit.position.x,
        z: enemy.position.z - unit.position.z,
      });
      const stopDist = Math.max(0.8, enemy.radius + 0.9);
      const strikePos: Vec2 = {
        x: unit.position.x + dir.x * Math.max(0, dist - stopDist),
        z: unit.position.z + dir.z * Math.max(0, dist - stopDist),
      };
      unit.ghostTimer = 0.36;
      this.events.emit({
        type: 'ghost_strike',
        tick,
        sourceId: unit.id,
        role: 'striker',
        origin: { ...unit.position },
        targetPos: strikePos,
        durationSec: 0.36,
      });
      this.executeAutoLinkStrikeNow(unit, enemy, dmg, stagger, opportunityId, linkDepth, tick, strikePos);
    } else {
      unit.state = 'LinkAttack';
      unit.assaultTargetId = enemy.id;
      unit.assaultTimeoutSec = this.config.relayAssaultTimeoutSec;
      unit.assaultAttackKind = 'auto_link';
      unit.assaultOpportunityId = opportunityId;
      unit.assaultDamage = dmg;
      unit.assaultStagger = stagger;
    }
  }

  private executeAutoLinkStrikeNow(
    unit: Unit,
    enemy: Enemy,
    damage: number,
    staggerDamage: number,
    opportunityId: string | null,
    linkDepth: number,
    tick: number,
    strikeOriginOverride?: Vec2,
  ): void {
    const origin = strikeOriginOverride ?? unit.position;
    const dir = normalizeVec2({
      x: enemy.position.x - origin.x,
      z: enemy.position.z - origin.z,
    });
    unit.facing = headingFromDir(dir.x, dir.z);

    this.attackSystem.spawnAttack(
      {
        sourceId: unit.id,
        sourceIsEnemy: false,
        category: 'auto_link',
        shape: unit.role === 'shooter' ? 'ranged' : 'single',
        origin,
        direction: dir,
        targetId: enemy.id,
        targetPos: enemy.position,
        range: this.config.roles[unit.role].attackRange + 1.0,
        radius: 1.0,
        windupSec: 0.08,
        activeSec: 0.08,
        recoverySec: 0.2,
        damage,
        staggerDamage,
        linkDepth,
        opportunityId,
      },
      tick,
      this.config,
      this.events,
    );

    unit.state = 'LinkAttack';
    unit.stateTimer = 0.26;
    unit.assaultTargetId = null;
    unit.assaultAttackKind = null;
    unit.assaultOpportunityId = null;
    this.reservations.release(unit.id, unit.reservationId ?? undefined);
    unit.reservationId = null;
  }

  private runAIDecisions(tick: number): void {
    const defendRegroup = this.formationOrder.policy.anchorCoverPriority;
    const refOrigin = this.partyController.referenceFrame.origin;
    const combatHeading = this.partyController.referenceFrame.combatHeading;

    for (const u of this.units) {
      if (u.actionOwner === 'player') {
        this.aiMoveTargets.set(u.id, null);
        continue;
      }
      if (u.state === 'Evade' || u.state === 'Technique' || u.assaultTargetId !== null) continue;

      // Under Offensive formation, focus targetEnemyId for Shooters
      if (
        this.formationOrder.policy.kind === 'offensive' &&
        this.formationOrder.policy.targetEnemyId &&
        u.role === 'shooter'
      ) {
        u.targetId = this.formationOrder.policy.targetEnemyId;
        u.targetHoldTimer = 1.0;
      }

      let decision;
      if (u.role === 'anchor') {
        decision = updateAnchorAI(
          u,
          this.units,
          this.enemies,
          this.attackSystem.activeAttacks,
          refOrigin,
          combatHeading,
          defendRegroup,
          this.partyController.positioning,
          this.attackSystem,
          this.config,
          this.events,
          tick,
          this.clock.combatTimeSec,
        );
      } else if (u.role === 'striker') {
        decision = updateStrikerAI(
          u,
          this.enemies,
          refOrigin,
          combatHeading,
          defendRegroup,
          this.partyController.positioning,
          this.attackSystem,
          this.config,
          this.events,
          tick,
          this.clock.combatTimeSec,
        );
      } else {
        decision = updateShooterAI(
          u,
          this.enemies,
          defendRegroup,
          this.attackSystem,
          this.config,
          this.events,
          tick,
          this.clock.combatTimeSec,
        );
      }
      this.aiMoveTargets.set(u.id, decision.moveTarget);
    }

    for (const e of this.enemies) {
      if (!e.isAlive) continue;
      const intent = updateEnemyAI(
        e,
        this.units,
        this.partyController.magiRegion,
        this.attackDirector,
        this.attackSystem,
        this.config,
        this.events,
        tick,
      );
      this.enemyMoveIntents.set(e.id, {
        target: intent.moveTarget,
        speedMult: intent.speedMultiplier,
      });
    }
  }

  private integrateUnitMovements(
    controlled: Unit,
    moveWorld: Vec2,
    dt: number,
    tick: number,
  ): void {
    for (const u of this.units) {
      if (u.state === 'Evade' && u.evadeRemainingSec > 0) {
        const step = Math.min(dt, u.evadeRemainingSec);
        u.evadeRemainingSec = Math.max(0, u.evadeRemainingSec - step);
        u.velocity = { x: u.evadeDir.x * u.evadeSpeed, z: u.evadeDir.z * u.evadeSpeed };
        u.position = clampVec2Arena(
          {
            x: u.position.x + u.evadeDir.x * u.evadeSpeed * step,
            z: u.position.z + u.evadeDir.z * u.evadeSpeed * step,
          },
          this.config.arenaHalfSize,
          u.radius + 0.4,
        );
        continue;
      }

      if (u.assaultTargetId && u.assaultAttackKind) {
        u.assaultTimeoutSec -= dt;
        const enemy = this.enemies.find((e) => e.id === u.assaultTargetId && e.isAlive);
        if (!enemy || u.assaultTimeoutSec <= 0) {
          u.assaultTargetId = null;
          u.assaultAttackKind = null;
          u.state = 'Idle';
          this.reservations.release(u.id, u.reservationId ?? undefined);
          u.reservationId = null;
          continue;
        }
        const dist = distVec2(u.position, enemy.position);
        const reach = this.config.roles[u.role].attackRange + enemy.radius;
        if (dist <= reach) {
          this.executeAutoLinkStrikeNow(
            u,
            enemy,
            u.assaultDamage,
            u.assaultStagger,
            u.assaultOpportunityId,
            1,
            tick,
          );
          continue;
        }
        const dir = normalizeVec2({
          x: enemy.position.x - u.position.x,
          z: enemy.position.z - u.position.z,
        });
        const assaultSpeed = u.getEffectiveMoveSpeed(this.config) * 1.45;
        u.facing = headingFromDir(dir.x, dir.z);
        u.velocity = { x: dir.x * assaultSpeed, z: dir.z * assaultSpeed };
        u.position = clampVec2Arena(
          { x: u.position.x + u.velocity.x * dt, z: u.position.z + u.velocity.z * dt },
          this.config.arenaHalfSize,
          u.radius + 0.4,
        );
        continue;
      }

      if (u.id === controlled.id && u.actionOwner === 'player') {
        const mag = lenVec2(moveWorld);
        if (mag > 0.05 && u.state !== 'ManualAttack' && u.state !== 'Technique') {
          const dir = normalizeVec2(moveWorld);
          const speed = u.getEffectiveMoveSpeed(this.config) * Math.min(1, mag);
          u.velocity = { x: dir.x * speed, z: dir.z * speed };
          u.facing = headingFromDir(dir.x, dir.z);
          u.position = clampVec2Arena(
            { x: u.position.x + u.velocity.x * dt, z: u.position.z + u.velocity.z * dt },
            this.config.arenaHalfSize,
            u.radius + 0.4,
          );
          if (u.state === 'Idle') u.state = 'Move';
        } else {
          u.velocity = { x: 0, z: 0 };
          if (u.state === 'Move') u.state = 'Idle';
        }
        continue;
      }

      const goal = this.aiMoveTargets.get(u.id);
      if (u.state !== 'AutoAttack' && u.state !== 'LinkAttack' && u.state !== 'Technique') {
        let vx = 0;
        let vz = 0;
        const maxSpeed = u.getEffectiveMoveSpeed(this.config);

        if (goal) {
          const d = distVec2(u.position, goal);
          if (d > 0.25) {
            const dir = normalizeVec2({ x: goal.x - u.position.x, z: goal.z - u.position.z });
            const speed = Math.min(maxSpeed, d / Math.max(dt, 0.01));
            vx += dir.x * speed;
            vz += dir.z * speed;
          }
        }

        // Player yield steering
        if (controlled.actionOwner === 'player' && u.id !== controlled.id) {
          const rx = u.position.x - controlled.position.x;
          const rz = u.position.z - controlled.position.z;
          const distP = Math.hypot(rx, rz);
          const yieldRadius = u.role === 'anchor' ? 2.8 : 2.3;

          if (distP < yieldRadius && distP > 1e-4) {
            const pushWeight = ((yieldRadius - distP) / yieldRadius) * maxSpeed * 1.15;
            vx += (rx / distP) * pushWeight;
            vz += (rz / distP) * pushWeight;
          }

          const pMoveMag = lenVec2(moveWorld);
          if (pMoveMag > 0.1) {
            const pDir = normalizeVec2(moveWorld);
            const proj = rx * pDir.x + rz * pDir.z;
            if (proj > -0.2 && proj < 3.0) {
              const perpX = rx - pDir.x * proj;
              const perpZ = rz - pDir.z * proj;
              const perpDist = Math.hypot(perpX, perpZ);
              if (perpDist < 1.6) {
                const sideX =
                  perpDist > 0.05 ? perpX / perpDist : -pDir.z * (u.homeLateral < 0 ? -1 : 1);
                const sideZ =
                  perpDist > 0.05 ? perpZ / perpDist : pDir.x * (u.homeLateral < 0 ? -1 : 1);
                const sidestepSpeed = ((1.6 - perpDist) / 1.6) * maxSpeed * 1.3;
                vx += sideX * sidestepSpeed;
                vz += sideZ * sidestepSpeed;
              }
            }
          }
        }

        const vMag = Math.hypot(vx, vz);
        if (vMag > 0.15) {
          const clampedMag = Math.min(maxSpeed * 1.1, vMag);
          const nx = vx / vMag;
          const nz = vz / vMag;
          u.velocity = { x: nx * clampedMag, z: nz * clampedMag };
          u.facing = headingFromDir(nx, nz);
          u.position = clampVec2Arena(
            { x: u.position.x + u.velocity.x * dt, z: u.position.z + u.velocity.z * dt },
            this.config.arenaHalfSize,
            u.radius + 0.4,
          );
          if (u.state === 'Idle') u.state = 'Move';
        } else {
          u.velocity = { x: 0, z: 0 };
          if (u.state === 'Move') u.state = 'Idle';
        }
      } else {
        u.velocity = { x: 0, z: 0 };
      }
    }
  }

  private integrateEnemyMovements(dt: number): void {
    for (const e of this.enemies) {
      if (!e.isAlive) continue;
      const intent = this.enemyMoveIntents.get(e.id);
      if (!intent || !intent.target || intent.speedMult <= 0) {
        e.velocity = { x: 0, z: 0 };
        continue;
      }

      const d = distVec2(e.position, intent.target);
      if (d <= 0.15) {
        e.velocity = { x: 0, z: 0 };
        continue;
      }

      const dir = normalizeVec2({
        x: intent.target.x - e.position.x,
        z: intent.target.z - e.position.z,
      });
      const speed = Math.min(e.moveSpeed * intent.speedMult, d / Math.max(dt, 0.01));
      const prevPos = { x: e.position.x, z: e.position.z };
      const rawNext = clampVec2Arena(
        { x: prevPos.x + dir.x * speed * dt, z: prevPos.z + dir.z * speed * dt },
        this.config.arenaHalfSize,
        e.radius + 0.4,
      );

      // Operation-mode leash: enemies do not chase indefinitely beyond enemyLeashRadius (24m)
      let leashedNext = rawNext;
      if (this.gameMode === 'operation') {
        const snap = this.operation.activation.getActiveSnapshot();
        if (snap) {
          const dLeash = distVec2(rawNext, snap.leashCenter);
          const maxLeash = this.operation.opConfig.enemyLeashRadius;
          if (dLeash > maxLeash) {
            const lDir = normalizeVec2({
              x: rawNext.x - snap.leashCenter.x,
              z: rawNext.z - snap.leashCenter.z,
            });
            leashedNext = {
              x: snap.leashCenter.x + lDir.x * maxLeash,
              z: snap.leashCenter.z + lDir.z * maxLeash,
            };
          }
        }
      }

      const finalPos = this.config.flags.enableMagiRegion
        ? this.partyController.magiRegion.sweptConstrainMove(
            prevPos,
            leashedNext,
            e.radius,
            this.config.arenaHalfSize,
          ).position
        : leashedNext;

      e.velocity = { x: (finalPos.x - prevPos.x) / dt, z: (finalPos.z - prevPos.z) / dt };
      e.position = finalPos;
    }
  }

  private resolveMutualCollisions(): void {
    for (let i = 0; i < this.units.length; i++) {
      for (let j = i + 1; j < this.units.length; j++) {
        const a = this.units[i];
        const b = this.units[j];
        const minD = a.radius + b.radius + 0.18;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        if (d < minD && d > 1e-4) {
          const overlap = minD - d;
          const nx = dx / d;
          const nz = dz / d;
          const aIsPlayer = a.actionOwner === 'player';
          const bIsPlayer = b.actionOwner === 'player';
          const pushA = aIsPlayer ? 0 : bIsPlayer ? overlap : overlap * 0.5;
          const pushB = bIsPlayer ? 0 : aIsPlayer ? overlap : overlap * 0.5;

          if (pushA > 0) {
            a.position = clampVec2Arena(
              { x: a.position.x - nx * pushA, z: a.position.z - nz * pushA },
              this.config.arenaHalfSize,
              a.radius + 0.4,
            );
          }
          if (pushB > 0) {
            b.position = clampVec2Arena(
              { x: b.position.x + nx * pushB, z: b.position.z + nz * pushB },
              this.config.arenaHalfSize,
              b.radius + 0.4,
            );
          }
        }
      }
    }

    for (const u of this.units) {
      for (const e of this.enemies) {
        if (!e.isAlive) continue;
        const minD = u.radius + e.radius + 0.05;
        const dx = u.position.x - e.position.x;
        const dz = u.position.z - e.position.z;
        const d = Math.hypot(dx, dz);
        if (d < minD && d > 1e-4) {
          const push = minD - d;
          const nx = dx / d;
          const nz = dz / d;
          u.position = clampVec2Arena(
            { x: u.position.x + nx * push, z: u.position.z + nz * push },
            this.config.arenaHalfSize,
            u.radius + 0.4,
          );
        }
      }
    }

    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      if (!a.isAlive) continue;
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        if (!b.isAlive) continue;
        const minD = a.radius + b.radius + 0.25;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        if (d < minD && d > 1e-4) {
          const push = (minD - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          a.position = clampVec2Arena(
            { x: a.position.x - nx * push, z: a.position.z - nz * push },
            this.config.arenaHalfSize,
            a.radius + 0.4,
          );
          b.position = clampVec2Arena(
            { x: b.position.x + nx * push, z: b.position.z + nz * push },
            this.config.arenaHalfSize,
            b.radius + 0.4,
          );
          if (this.config.flags.enableMagiRegion) {
            a.position = this.partyController.magiRegion.pushOutward(
              a.position,
              a.radius,
              this.config.arenaHalfSize,
            ).position;
            b.position = this.partyController.magiRegion.pushOutward(
              b.position,
              b.radius,
              this.config.arenaHalfSize,
            ).position;
          }
        }
      }
    }
  }

  private verifyMagiZeroIntrusion(): void {
    if (!this.config.flags.enableMagiRegion) return;
    for (const e of this.enemies) {
      if (!e.isAlive) continue;
      if (this.partyController.magiRegion.isEnemyIntruding(e.position, e.radius)) {
        this.partyController.magiRegion.intrusionCount++;
        e.position = this.partyController.magiRegion.pushOutward(
          e.position,
          e.radius,
          this.config.arenaHalfSize,
        ).position;
      }
    }
  }

  private cameraLocalToWorld(local: Vec2, cameraYaw: number): Vec2 {
    if (Math.abs(local.x) < 1e-5 && Math.abs(local.z) < 1e-5) {
      return { x: 0, z: 0 };
    }
    const fwd = forwardFromHeading(cameraYaw);
    const right = rightFromHeading(cameraYaw);
    return {
      x: right.x * local.x + fwd.x * -local.z,
      z: right.z * local.x + fwd.z * -local.z,
    };
  }

  private pushToast(label: string, kind: 'manual' | 'auto' | 'command'): void {
    this.linkToasts.push({
      id: `toast_${this.clock.simTick}_${this.linkToasts.length}`,
      label,
      kind,
      remainingSec: 2.0,
    });
    while (this.linkToasts.length > 2) {
      this.linkToasts.shift();
    }
  }

  getTelemetrySummary(): TelemetrySummary {
    return this.telemetry.buildSummary(
      this.seed,
      this.evalMode,
      this.getMatchStatus(),
      this.clock.combatTimeSec,
      this.clock.realTimeSec,
      this.clock.commandPauseTimeSec,
      this.commandEnergy.totalSpent,
      this.partyController.magiRegion.intrusionCount,
      this.reservations.conflictCount,
    );
  }
}
