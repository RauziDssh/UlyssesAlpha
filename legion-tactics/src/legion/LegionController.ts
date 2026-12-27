import {
  angleDiff,
  clampVec2Arena,
  distVec2,
  forwardFromHeading,
  headingFromDir,
  lenVec2,
  normalizeVec2,
  rightFromHeading,
  scaleVec2,
  subVec2,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig, CombatMode, TacticalCommandType } from '../config/balance';
import { FORMATIONS, type UnitId } from '../config/formations';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import { TACTICAL_COMMANDS } from './TacticalCommand';
import { FormationSystem, type FormationMode } from './FormationSystem';
import { EncirclementDetector, type EncirclementSnapshot } from './EncirclementDetector';

export interface LegionComboState {
  chainCount: number;
  maxChainCount: number;
  lastComboUnitId: UnitId | null;
  lastComboSuccessTick: number;
  lastComboInputTick: number;
  bufferedInputExpireTick: number;
  participantsInChain: Set<UnitId>;
}

export class LegionController {
  requestedAnchor: Vec2;
  effectiveAnchor: Vec2;
  heading = 0; // Facing North (-Z)
  command: TacticalCommandType = 'HOLD';
  /** Command saved when FLANK is deferred during encirclement */
  deferredFlank = false;

  /** Aim point in world XZ */
  aimWorldPos: Vec2 = { x: 0, z: 0 };
  /** Aim direction vector (used for right-stick retention) */
  aimDirection: Vec2 = { x: 0, z: -1 };
  /** Currently targeted enemy ID near aim */
  selectedEnemyId: string | null = null;

  /** Timer for SPREAD automatic return to HOLD when danger clears */
  spreadSafeTimer = 0;

  /** v0.4 Combat Mode & Elastic Companion Follow state */
  combatMode: CombatMode = 'LeaderCombat';
  private evadeFollowSuppressTimer = 0;
  private headingHysteresisTimer = 0;
  private pendingHeadingDir: Vec2 = { x: 0, z: -1 };

  /** v0.2 Encirclement & RingDefense formation state */
  readonly encirclement = new EncirclementDetector(8);
  formationMode: FormationMode = 'normal';
  private targetFormationMode: 'normal' | 'ring_defense' = 'normal';
  transitionTimer = 0;

  /** v0.2 Legion Parry window state */
  parryWindowTimer = 0;
  parryWindowCooldown = 0;
  parryWindowHadSuccess = false;

  /** v0.2 Squad Directional Evade state */
  squadEvadeTimer = 0;
  squadEvadeCooldown = 0;
  squadEvadeDir: Vec2 = { x: 0, z: 0 };

  comboState: LegionComboState = {
    chainCount: 0,
    maxChainCount: 0,
    lastComboUnitId: null,
    lastComboSuccessTick: -10000,
    lastComboInputTick: -10000,
    bufferedInputExpireTick: -1,
    participantsInChain: new Set(),
  };

  readonly formationSystem = new FormationSystem();

  constructor(initialAnchor: Vec2 = { x: 0, z: 14 }) {
    this.requestedAnchor = { x: initialAnchor.x, z: initialAnchor.z };
    this.effectiveAnchor = { x: initialAnchor.x, z: initialAnchor.z };
    this.aimWorldPos = { x: initialAnchor.x, z: initialAnchor.z - 12 };
  }

  get isRingDefenseActive(): boolean {
    return this.targetFormationMode === 'ring_defense' && this.command !== 'SPREAD';
  }

  get isSquadEvading(): boolean {
    return this.squadEvadeTimer > 0;
  }

  getEncirclementSnapshot(): EncirclementSnapshot {
    return this.encirclement.getSnapshot();
  }

  setCommand(
    cmd: TacticalCommandType,
    tick: number,
    events: EventBus,
    byPlayer = true,
  ): void {
    // FLANK is deferred while encircled in RingDefense (Section 2.2)
    if (cmd === 'FLANK' && this.targetFormationMode === 'ring_defense') {
      this.deferredFlank = true;
      events.emit({
        type: 'tactical_command',
        tick,
        command: cmd,
        byPlayer,
      });
      return;
    }

    this.deferredFlank = false;
    if (this.command === cmd) return;
    this.command = cmd;
    this.spreadSafeTimer = 0;

    // SPREAD temporarily takes priority over RingDefense (Section 2.2)
    if (cmd === 'SPREAD' && this.formationMode !== 'normal') {
      this.formationSystem.unlockRingSlots();
      this.formationMode = 'normal';
    }

    events.emit({
      type: 'tactical_command',
      tick,
      command: cmd,
      byPlayer,
    });
  }

  setCombatMode(
    nextMode: CombatMode,
    tick: number,
    leader: Unit | undefined,
    events: EventBus,
  ): void {
    if (this.combatMode === nextMode) return;
    this.combatMode = nextMode;

    // Clear unconsumed input buffers across mode boundary so held/buffered actions never double-fire
    this.comboState.bufferedInputExpireTick = -1;
    if (leader) {
      leader.leaderComboBufferTimer = 0;
    }

    // Preserve current reference frame on switch; sync requestedAnchor to effectiveAnchor
    this.requestedAnchor = { ...this.effectiveAnchor };

    events.emit({
      type: 'combat_mode_changed',
      tick,
      mode: nextMode,
    });
  }

  /**
   * Elastic companion follow in LeaderCombat mode (Section 4):
   * Infers target legion anchor from Leader (A2) position so the 8 companions elastically escort
   * sustained Leader movement without pulling the Leader back.
   */
  updateElasticFollowFromLeader(
    dt: number,
    leader: Unit,
    leaderMoveDir: Vec2,
    enemies: readonly Enemy[],
    config: BalanceConfig,
  ): void {
    const cfg = config.v04;

    // Suppress anchor follow briefly during personal evade (up to 0.3s) so dodge doesn't drag whole squad
    if (leader.state === 'Evade') {
      this.evadeFollowSuppressTimer = Math.min(
        cfg.elasticEvadeSuppressSec,
        this.evadeFollowSuppressTimer + dt,
      );
      if (this.evadeFollowSuppressTimer < cfg.elasticEvadeSuppressSec) {
        return;
      }
    } else {
      this.evadeFollowSuppressTimer = 0;
    }

    // Compute implied anchor position where Leader (A2) sits at its front-center offset
    const offset = this.isRingDefenseActive
      ? { lateral: 0, forward: config.ringDefense.outerRadius }
      : FORMATIONS[this.command][leader.id];
    const fwd = forwardFromHeading(this.heading);
    const right = rightFromHeading(this.heading);

    const impliedAnchor = clampVec2Arena(
      {
        x: leader.position.x - (right.x * offset.lateral + fwd.x * offset.forward),
        z: leader.position.z - (right.z * offset.lateral + fwd.z * offset.forward),
      },
      config.arenaHalfSize,
      6.0,
    );

    const diff = subVec2(impliedAnchor, this.effectiveAnchor);
    const dist = lenVec2(diff);

    // Deadzone absorbs small attack steps / turns without dragging the formation
    if (dist > cfg.elasticDeadzone) {
      const alpha = dt / (cfg.elasticFollowTauSec + dt);
      this.effectiveAnchor = clampVec2Arena(
        {
          x: this.effectiveAnchor.x + diff.x * alpha,
          z: this.effectiveAnchor.z + diff.z * alpha,
        },
        config.arenaHalfSize,
        6.0,
      );
      this.requestedAnchor = { ...this.effectiveAnchor };
    }

    // Update formation heading from sustained movement + primary threat (NEVER from camera yaw alone)
    if (!this.isRingDefenseActive) {
      const moving = lenVec2(leaderMoveDir) > 0.2;
      if (moving) {
        const desiredHeading = headingFromDir(leaderMoveDir.x, leaderMoveDir.z);
        const hDiff = angleDiff(this.heading, desiredHeading);
        if (Math.abs(hDiff) > 0.35) {
          this.headingHysteresisTimer += dt;
          if (this.headingHysteresisTimer >= cfg.elasticHeadingHysteresisSec) {
            const step = Math.sign(hDiff) * Math.min(Math.abs(hDiff), config.movement.facingTurnRate * dt);
            this.heading += step;
          }
        } else {
          this.headingHysteresisTimer = 0;
        }
        this.pendingHeadingDir = { ...leaderMoveDir };
      } else {
        this.headingHysteresisTimer = 0;
        this.heading = this.formationSystem.updateHeading(
          this.heading,
          this.effectiveAnchor,
          enemies,
          config,
          dt,
        );
      }
    }
  }

  /**
   * Updates encirclement detection, RingDefense transitions, squad evade movement,
   * requested/effective anchor, and all 9 formation slots.
   */
  updateMovementAndFormation(
    tick: number,
    dt: number,
    moveInput: Vec2,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    activeAttacks: readonly AttackInstance[],
    config: BalanceConfig,
    events: EventBus,
    leaderMoveWorldDir: Vec2 = { x: 0, z: 0 },
  ): void {
    // Update squad evade cooldown
    this.squadEvadeCooldown = Math.max(0, this.squadEvadeCooldown - dt);

    // 1. Update encirclement detector
    const enc = this.encirclement.update(this.effectiveAnchor, enemies, config, dt);

    // Determine desired formation mode (SPREAD temporarily overrides RingDefense)
    const desiredMode: 'normal' | 'ring_defense' =
      this.command === 'SPREAD' ? 'normal' : enc.isEncircled ? 'ring_defense' : 'normal';

    if (desiredMode !== this.targetFormationMode) {
      this.targetFormationMode = desiredMode;
      this.transitionTimer = config.ringDefense.transitionDurationSec;
      this.formationMode = 'transitioning';

      if (desiredMode === 'ring_defense') {
        // Assign nearest slots once at transition start to minimize crossing paths
        this.formationSystem.assignRingSlots(this.effectiveAnchor, this.heading, units, config);
        if (this.command === 'FLANK') {
          this.deferredFlank = true;
          this.command = 'HOLD';
        }
      } else {
        this.formationSystem.unlockRingSlots();
        // Restore deferred FLANK when encirclement ends
        if (this.deferredFlank) {
          this.deferredFlank = false;
          this.command = 'FLANK';
        }
      }

      events.emit({
        type: 'formation_mode_changed',
        tick,
        mode: 'transitioning',
        targetMode: desiredMode,
      });
    }

    if (this.transitionTimer > 0) {
      this.transitionTimer = Math.max(0, this.transitionTimer - dt);
      if (this.transitionTimer <= 0) {
        this.formationMode = this.targetFormationMode;
        events.emit({
          type: 'formation_mode_changed',
          tick,
          mode: this.formationMode,
          targetMode: this.targetFormationMode,
        });
      }
    } else if (this.command === 'SPREAD') {
      this.formationMode = 'normal';
    } else {
      this.formationMode = this.targetFormationMode;
    }

    // 2. Anchor movement:
    // - In v0.4 LeaderCombat: elastic follow from Fixed Leader (A2)
    // - In LegionTactical (or v0.4 disabled): Squad Evade step or direct Tactical Anchor movement
    const isLeaderCombat = config.v04.enabled && this.combatMode === 'LeaderCombat';
    if (isLeaderCombat) {
      const leader = units.find((u) => u.id === config.v04.leaderId);
      if (leader) {
        this.updateElasticFollowFromLeader(dt, leader, leaderMoveWorldDir, enemies, config);
      }
    } else if (this.squadEvadeTimer > 0) {
      this.squadEvadeTimer = Math.max(0, this.squadEvadeTimer - dt);
      const stepSpeed = config.squadEvade.distance / Math.max(0.05, config.squadEvade.durationSec);
      const dx = this.squadEvadeDir.x * stepSpeed * dt;
      const dz = this.squadEvadeDir.z * stepSpeed * dt;
      this.effectiveAnchor = clampVec2Arena(
        { x: this.effectiveAnchor.x + dx, z: this.effectiveAnchor.z + dz },
        config.arenaHalfSize,
        6.0,
      );
      this.requestedAnchor = { ...this.effectiveAnchor };
    } else {
      const cmdMeta = TACTICAL_COMMANDS[this.command];
      const anchors = units.filter((u) => u.role === 'anchor');
      const isEngaged =
        anchors.some((a) => a.boundEnemyIds.length > 0 || a.pressureRatio > 0.25) ||
        enemies.some((e) => e.isAlive && distVec2(e.position, this.effectiveAnchor) < 12);

      const avgPressure =
        anchors.length > 0
          ? anchors.reduce((s, a) => s + a.pressureRatio, 0) / anchors.length
          : 0;
      const busyCount = units.filter(
        (u) => u.state === 'ComboAttack' || u.state === 'Recovery' || u.state === 'Evade',
      ).length;
      const combatFactor = isEngaged
        ? config.movement.legionCombatSpeedMultiplier *
          Math.max(0.35, 1 - avgPressure * 0.35) *
          Math.max(0.5, 1 - busyCount * 0.05)
        : 1.0;

      // RingDefense reduces movement speed (Section 2.1 tradeoff)
      const ringFactor = this.isRingDefenseActive ? config.ringDefense.moveSpeedMultiplier : 1.0;
      const speed = config.movement.legionBaseSpeed * cmdMeta.moveMultiplier * combatFactor * ringFactor;

      const inputLen = lenVec2(moveInput);
      if (inputLen > 0.01) {
        const dir = inputLen > 1 ? normalizeVec2(moveInput) : moveInput;
        this.requestedAnchor.x += dir.x * speed * dt;
        this.requestedAnchor.z += dir.z * speed * dt;
      } else if (this.command === 'PUSH') {
        const fwd = forwardFromHeading(this.heading);
        const nearestEnemyDist = this.getNearestEnemyDistance(enemies);
        if (nearestEnemyDist > 7.5 && avgPressure < 1.0) {
          const pushSpeed = config.movement.legionPushSpeed * combatFactor * ringFactor;
          this.requestedAnchor.x += fwd.x * pushSpeed * dt;
          this.requestedAnchor.z += fwd.z * pushSpeed * dt;
        }
      }

      this.requestedAnchor = clampVec2Arena(this.requestedAnchor, config.arenaHalfSize, 6.0);

      const diff = subVec2(this.requestedAnchor, this.effectiveAnchor);
      const diffLen = lenVec2(diff);
      if (diffLen > config.movement.maxRequestOffset) {
        const clamped = scaleVec2(diff, config.movement.maxRequestOffset / diffLen);
        this.requestedAnchor.x = this.effectiveAnchor.x + clamped.x;
        this.requestedAnchor.z = this.effectiveAnchor.z + clamped.z;
      }

      const effSpeed = speed * 1.15;
      if (diffLen > 0.02) {
        const step = Math.min(diffLen, effSpeed * dt);
        this.effectiveAnchor.x += (diff.x / diffLen) * step;
        this.effectiveAnchor.z += (diff.z / diffLen) * step;
      }
      this.effectiveAnchor = clampVec2Arena(this.effectiveAnchor, config.arenaHalfSize, 6.0);
    }

    // 3. SPREAD automatic return to HOLD once danger clears for 2.5s (then re-evaluates encirclement)
    if (this.command === 'SPREAD') {
      const hasDangerousAoe = activeAttacks.some(
        (atk) => !atk.resolved && atk.sourceKind === 'enemy' && atk.shape !== 'point',
      );
      const highPressure = units
        .filter((u) => u.role === 'anchor')
        .some((a) => a.pressureRatio > 1.0);
      if (!hasDangerousAoe && !highPressure) {
        this.spreadSafeTimer += dt;
        if (this.spreadSafeTimer >= 2.5) {
          this.setCommand('HOLD', tick, events, false);
        }
      } else {
        this.spreadSafeTimer = 0;
      }
    }

    // 4. Update heading (freeze rotation in RingDefense or when handled by LeaderCombat elastic follow)
    if (!this.isRingDefenseActive && !isLeaderCombat) {
      this.heading = this.formationSystem.updateHeading(
        this.heading,
        this.effectiveAnchor,
        enemies,
        config,
        dt,
      );
    }
    this.formationSystem.updateFormationSlots(
      this.effectiveAnchor,
      this.heading,
      this.command,
      this.isRingDefenseActive,
      units,
      config,
    );
  }

  private getNearestEnemyDistance(enemies: readonly Enemy[]): number {
    let minD = Infinity;
    for (const e of enemies) {
      if (!e.isAlive) continue;
      const d = distVec2(e.position, this.effectiveAnchor);
      if (d < minD) minD = d;
    }
    return minD;
  }
}
