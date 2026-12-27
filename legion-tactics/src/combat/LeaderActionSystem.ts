import {
  angleDiff,
  clampVec2Arena,
  distVec2,
  forwardFromHeading,
  headingFromDir,
  lenVec2,
  normalizeVec2,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import { TargetSelector } from './TargetSelector';

/**
 * v0.4 Fixed Leader Personal Action System (Section 3):
 * - Camera-yaw-relative direct movement (3.5 m/s)
 * - 3-hit forward cone combo (12/16/24 dmg, 2.5m range, 0.2s buffer, multi-enemy cleave)
 * - Personal Parry (200ms window, 0.6s CD): ONLY parries attacks that actually hit the Leader
 * - Personal Evade (2.5m, 0.3s, 0.18s i-frame, 0.7s CD) without forcing squad evade
 */
export class LeaderActionSystem {
  private readonly targetSelector = new TargetSelector();

  /**
   * Converts raw WASD / Left Stick input (x = right, z = down/+S) into world XZ relative to cameraYaw.
   */
  toCameraRelativeMove(rawMove: Vec2, cameraYaw: number): Vec2 {
    if (lenVec2(rawMove) < 0.01) return { x: 0, z: 0 };
    // At cameraYaw=0, forward is North (0, -1) and right is East (1, 0)
    const fwd = forwardFromHeading(cameraYaw);
    const right = { x: Math.cos(cameraYaw), z: Math.sin(cameraYaw) };
    // rawMove.z is -1 for W (forward), +1 for S (backward)
    const wx = right.x * rawMove.x + fwd.x * -rawMove.z;
    const wz = right.z * rawMove.x + fwd.z * -rawMove.z;
    const l = Math.hypot(wx, wz);
    return l > 1 ? { x: wx / l, z: wz / l } : { x: wx, z: wz };
  }

  /**
   * Processes personal action inputs in LeaderCombat mode and resolves personal parry BEFORE damage.
   */
  update(
    tick: number,
    dt: number,
    leader: Unit,
    moveWorldDir: Vec2,
    attackPressed: boolean,
    parryPressed: boolean,
    evadePressed: boolean,
    enemies: readonly Enemy[],
    activeAttacks: AttackInstance[],
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
  ): void {
    const cfg = config.v04;

    // Update personal timers
    leader.leaderComboBufferTimer = Math.max(0, leader.leaderComboBufferTimer - dt);
    leader.leaderComboChainTimer = Math.max(0, leader.leaderComboChainTimer - dt);
    leader.leaderParryCooldown = Math.max(0, leader.leaderParryCooldown - dt);
    leader.leaderEvadeCooldown = Math.max(0, leader.leaderEvadeCooldown - dt);
    leader.leaderEvadeInvulnTimer = Math.max(0, leader.leaderEvadeInvulnTimer - dt);

    if (leader.leaderComboChainTimer <= 0 && leader.state !== 'AutoAttack') {
      leader.leaderComboStep = 0;
    }

    // 1. Personal Parry press -> open 200ms personal parry window (0.6s CD)
    if (parryPressed && leader.leaderParryCooldown <= 0 && leader.canBeDefenseInterrupted()) {
      leader.leaderParryWindowTimer = cfg.leaderParryWindowSec;
      leader.leaderParryCooldown = cfg.leaderParryCooldownSec;
      events.emit({
        type: 'legion_parry_window',
        tick,
        durationSec: cfg.leaderParryWindowSec,
      });
    }

    // Resolve active personal parry window ONLY for attacks that actually hit the Leader!
    if (leader.leaderParryWindowTimer > 0) {
      const justTicks = Math.round(cfg.leaderParryWindowSec * config.tickRate);
      const enemyMap = new Map(enemies.map((e) => [e.id, e]));

      for (const atk of activeAttacks) {
        if (
          atk.resolved ||
          atk.parried ||
          atk.sourceKind !== 'enemy' ||
          !atk.parryable ||
          atk.hitTick < tick ||
          atk.hitTick - tick > justTicks
        ) {
          continue;
        }

        // Strict Leader-only check: NEVER negate attacks aimed at other allies!
        const hitsLeader = this.doesAttackHitLeader(leader, atk);
        if (!hitsLeader) continue;

        const src = enemyMap.get(atk.sourceId);
        if (!src || !src.isAlive) continue;

        atk.parried = true;
        atk.resolved = true;
        src.state = 'stagger';
        src.staggerTimer = config.parry.staggerDurationSec;
        src.activeAttackId = null;
        src.isCharging = false;

        // Cancel any windup personal attack
        if (leader.state === 'AutoAttack' && leader.activeAttackId !== null) {
          for (const a of activeAttacks) {
            if (a.id === leader.activeAttackId && !a.resolved) a.resolved = true;
          }
          leader.activeAttackId = null;
        }

        leader.state = 'Defend';
        leader.attackPhase = 'none';
        leader.stateTimer = 0.2;
        leader.guardTimer = 0.2;
        leader.leaderParryWindowTimer = 0;
        leader.facing = headingFromDir(
          src.position.x - leader.position.x,
          src.position.z - leader.position.z,
        );

        events.emit({
          type: 'parry_success',
          tick,
          unitId: leader.id,
          enemyId: src.id,
          attackId: atk.id,
          position: { x: leader.position.x, z: leader.position.z },
        });
        break;
      }

      if (leader.leaderParryWindowTimer > 0) {
        leader.leaderParryWindowTimer = Math.max(0, leader.leaderParryWindowTimer - dt);
        if (leader.leaderParryWindowTimer <= 0) {
          events.emit({ type: 'legion_parry_miss', tick });
        }
      }
    }

    // 2. Personal Evade press -> short directional step (2.5m, 0.3s, 0.18s i-frame, 0.7s CD)
    if (
      evadePressed &&
      leader.leaderEvadeCooldown <= 0 &&
      leader.state !== 'Evade' &&
      leader.state !== 'ComboAttack'
    ) {
      const fwd = forwardFromHeading(leader.facing);
      const stepDir =
        lenVec2(moveWorldDir) > 0.05
          ? normalizeVec2(moveWorldDir)
          : { x: -fwd.x, z: -fwd.z }; // Backward if neutral

      const targetPos = clampVec2Arena(
        {
          x: leader.position.x + stepDir.x * cfg.leaderEvadeDistance,
          z: leader.position.z + stepDir.z * cfg.leaderEvadeDistance,
        },
        config.arenaHalfSize,
        leader.radius + 0.6,
      );

      // Cancel pending windup personal attack on evade
      if (leader.state === 'AutoAttack' && leader.attackPhase === 'windup' && leader.activeAttackId !== null) {
        for (const a of activeAttacks) {
          if (a.id === leader.activeAttackId && !a.resolved) a.resolved = true;
        }
        leader.activeAttackId = null;
      }

      leader.state = 'Evade';
      leader.attackPhase = 'none';
      leader.stateTimer = cfg.leaderEvadeDurationSec;
      leader.evadeTotalDuration = cfg.leaderEvadeDurationSec;
      leader.evadeStart = { x: leader.position.x, z: leader.position.z };
      leader.evadeTarget = targetPos;
      leader.leaderEvadeInvulnTimer = cfg.leaderEvadeInvulnSec;
      leader.leaderEvadeCooldown = cfg.leaderEvadeCooldownSec;
      leader.facing = headingFromDir(stepDir.x, stepDir.z);

      events.emit({
        type: 'evade_triggered',
        tick,
        unitIds: [leader.id],
        byPlayer: true,
      });
      return;
    }

    // 3. Personal 3-hit combo input buffer (0.2s)
    if (attackPressed) {
      leader.leaderComboBufferTimer = cfg.leaderComboBufferSec;
    }

    if (leader.leaderComboBufferTimer > 0 && this.canStartPersonalSwing(leader)) {
      leader.leaderComboBufferTimer = 0;
      this.startPersonalSwing(tick, leader, moveWorldDir, enemies, config, events, createAttackId, activeAttacks);
    }
  }

  /**
   * Computes Leader direct movement velocity in LeaderCombat mode.
   */
  computeMoveVelocity(leader: Unit, moveWorldDir: Vec2, config: BalanceConfig): Vec2 {
    if (
      leader.state === 'Evade' ||
      leader.state === 'ComboAttack' ||
      leader.state === 'Recovery' ||
      leader.state === 'Defend'
    ) {
      return { x: 0, z: 0 };
    }
    if (leader.state === 'AutoAttack' && leader.attackPhase !== 'recovery') {
      return { x: 0, z: 0 };
    }

    const len = lenVec2(moveWorldDir);
    if (len < 0.05) {
      if (leader.state === 'Move') leader.state = 'Hold';
      return { x: 0, z: 0 };
    }

    const dir = len > 1 ? normalizeVec2(moveWorldDir) : moveWorldDir;
    const speed = config.v04.leaderMoveSpeed * leader.moveSpeedMultiplier(config.hpPenaltyEnabled);
    leader.facing = headingFromDir(dir.x, dir.z);
    if (leader.state === 'Hold' || leader.state === 'Return') {
      leader.state = 'Move';
    }
    return { x: dir.x * speed, z: dir.z * speed };
  }

  private canStartPersonalSwing(leader: Unit): boolean {
    if (leader.state === 'Evade' || leader.state === 'ComboAttack' || leader.state === 'Recovery' || leader.state === 'Defend') {
      return false;
    }
    if (leader.state === 'AutoAttack') {
      // Allow chaining into next combo hit during recovery phase of hits 1 & 2
      return leader.attackPhase === 'recovery' && leader.leaderComboStep < 3;
    }
    return true;
  }

  private startPersonalSwing(
    tick: number,
    leader: Unit,
    moveWorldDir: Vec2,
    enemies: readonly Enemy[],
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
  ): void {
    const cfg = config.v04;
    const stepIdx = leader.leaderComboStep % 3; // 0, 1, 2
    const nextStep = stepIdx + 1; // 1, 2, 3

    // Face input direction if held, with light aim-assist toward a close frontal enemy (no long-range auto-chase)
    if (lenVec2(moveWorldDir) > 0.1) {
      leader.facing = headingFromDir(moveWorldDir.x, moveWorldDir.z);
    }
    const assistTarget = this.findCloseFrontalAssist(leader, enemies, cfg.leaderComboRange + 1.0);
    if (assistTarget) {
      leader.facing = headingFromDir(
        assistTarget.position.x - leader.position.x,
        assistTarget.position.z - leader.position.z,
      );
    }

    const windup = stepIdx === 2 ? 0.18 : 0.12;
    const active = 0.12;
    const recovery = stepIdx === 2 ? cfg.leaderComboFinisherRecoverySec : cfg.leaderComboStepMinSec;

    leader.state = 'AutoAttack';
    leader.attackPhase = 'windup';
    leader.stateTimer = windup;
    leader.leaderComboStep = nextStep === 3 ? 0 : nextStep;
    leader.leaderComboChainTimer = windup + active + cfg.leaderComboStepMaxSec;

    // Reuse existing Anchor attack infrastructure as a forward cone cleave
    const attackId = createAttackId();
    const hitTick = tick + Math.max(1, Math.round(windup * config.tickRate));
    const baseDmg = cfg.leaderComboDamages[stepIdx];
    const damage = baseDmg * leader.attackPowerMultiplier(config.hpPenaltyEnabled);
    const fwd = forwardFromHeading(leader.facing);
    const targetPos = {
      x: leader.position.x + fwd.x * (cfg.leaderComboRange * 0.75),
      z: leader.position.z + fwd.z * (cfg.leaderComboRange * 0.75),
    };

    const atk: AttackInstance = {
      id: attackId,
      sourceId: leader.id,
      sourceKind: 'unit',
      role: 'anchor',
      isCombo: false,
      targetId: assistTarget?.id ?? null,
      shape: 'cone',
      origin: { x: leader.position.x, z: leader.position.z },
      targetPos,
      heading: leader.facing,
      radius: cfg.leaderComboRange,
      length: 0,
      width: 0,
      arcRad: cfg.leaderComboArcRad,
      startTick: tick,
      hitTick,
      damage,
      parryable: false,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    };
    activeAttacks.push(atk);
    leader.activeAttackId = attackId;

    // Slight forward attack step (0.35m) absorbed by elastic formation
    leader.position = clampVec2Arena(
      {
        x: leader.position.x + fwd.x * 0.35,
        z: leader.position.z + fwd.z * 0.35,
      },
      config.arenaHalfSize,
      leader.radius + 0.5,
    );

    events.emit({
      type: 'leader_combo_step',
      tick,
      unitId: leader.id,
      step: nextStep,
      origin: { x: leader.position.x, z: leader.position.z },
      facing: leader.facing,
    });
    events.emit({
      type: 'attack_started',
      tick,
      attackId,
      sourceId: leader.id,
      sourceKind: 'unit',
      role: 'anchor',
      isCombo: nextStep === 3,
      origin: { x: leader.position.x, z: leader.position.z },
      targetPos,
      targetId: assistTarget?.id ?? null,
    });

    // Store custom recovery duration on attackCooldown for finisher
    leader.attackCooldown = recovery;
  }

  private doesAttackHitLeader(leader: Unit, atk: AttackInstance): boolean {
    if (atk.shape === 'point') {
      if (atk.targetId !== leader.id) return false;
      return distVec2(leader.position, atk.targetPos) <= atk.radius + leader.radius + 1.4;
    }
    return this.targetSelector.isPointInAttack(leader.position, leader.radius + 0.35, atk);
  }

  private findCloseFrontalAssist(leader: Unit, enemies: readonly Enemy[], maxDist: number): Enemy | null {
    let best: Enemy | null = null;
    let bestDist = maxDist;
    for (const e of enemies) {
      if (!e.isAlive) continue;
      const d = distVec2(leader.position, e.position) - e.radius;
      if (d > bestDist) continue;
      const ang = headingFromDir(e.position.x - leader.position.x, e.position.z - leader.position.z);
      if (Math.abs(angleDiff(leader.facing, ang)) <= Math.PI * 0.45) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }
}
