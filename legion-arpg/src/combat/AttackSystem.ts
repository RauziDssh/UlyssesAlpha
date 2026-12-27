import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { distVec2, dotVec2, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { AttackCategory, AttackInstance, AttackShape } from '../entities/AttackInstance';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { CommandEnergy } from '../command/CommandEnergy';
import type { DamageSystem } from './DamageSystem';
import type { LinkOpportunityManager } from './LinkOpportunity';
import type { ParrySystem } from './ParrySystem';
import type { StaggerSystem } from './StaggerSystem';
import type { StatusEffectSystem } from './StatusEffectSystem';

export interface SpawnAttackParams {
  sourceId: string;
  sourceIsEnemy: boolean;
  category: AttackCategory;
  shape: AttackShape;
  origin: Vec2;
  direction: Vec2;
  targetId: string | null;
  targetPos: Vec2;
  range: number;
  radius: number;
  coneHalfAngleRad?: number;
  windupSec: number;
  activeSec: number;
  recoverySec: number;
  damage: number;
  staggerDamage: number;
  parryable?: boolean;
  isHeavy?: boolean;
  isWeakPointHit?: boolean;
  causesLaunch?: boolean;
  causesBind?: boolean;
  causesArmorBreak?: boolean;
  linkDepth?: number;
  opportunityId?: string | null;
  usesHeavyToken?: boolean;
}

export interface AttackResolutionCallbacks {
  onLeaderHitEnemy?: (enemyId: string) => void;
  onEnemyAttackEnded?: (attack: AttackInstance) => void;
}

/**
 * Manages active AttackInstances, windup/active/recovery timings, geometric hit detection,
 * parry resolution, damage/stagger application, and link opportunity emission.
 */
export class AttackSystem {
  readonly activeAttacks: AttackInstance[] = [];
  private nextAttackId = 1;

  reset(): void {
    this.activeAttacks.length = 0;
    this.nextAttackId = 1;
  }

  spawnAttack(
    params: SpawnAttackParams,
    currentTick: number,
    config: BalanceConfig,
    events: EventBus,
  ): AttackInstance {
    const id = `atk_${this.nextAttackId++}`;
    const windupTicks = Math.max(1, Math.round(params.windupSec * config.tickRate));
    const activeTicks = Math.max(1, Math.round(params.activeSec * config.tickRate));
    const recoveryTicks = Math.max(1, Math.round(params.recoverySec * config.tickRate));

    const inst: AttackInstance = {
      id,
      sourceId: params.sourceId,
      sourceIsEnemy: params.sourceIsEnemy,
      category: params.category,
      shape: params.shape,
      origin: { x: params.origin.x, z: params.origin.z },
      direction: normalizeVec2(params.direction),
      targetId: params.targetId,
      targetPos: { x: params.targetPos.x, z: params.targetPos.z },
      range: params.range,
      radius: params.radius,
      coneHalfAngleRad: params.coneHalfAngleRad ?? Math.PI * 0.42,
      createdTick: currentTick,
      windupTick: currentTick + windupTicks,
      activeTick: currentTick + windupTicks,
      endTick: currentTick + windupTicks + activeTicks,
      recoveryTick: currentTick + windupTicks + activeTicks + recoveryTicks,
      damage: params.damage,
      staggerDamage: params.staggerDamage,
      parryable: params.parryable ?? false,
      isHeavy: params.isHeavy ?? false,
      isWeakPointHit: params.isWeakPointHit ?? false,
      causesLaunch: params.causesLaunch ?? false,
      causesBind: params.causesBind ?? false,
      causesArmorBreak: params.causesArmorBreak ?? false,
      linkDepth: params.linkDepth ?? 0,
      opportunityId: params.opportunityId ?? null,
      hitTargetSet: new Set<string>(),
      energyGranted: false,
      usesHeavyToken: params.usesHeavyToken ?? false,
      cancelled: false,
      finished: false,
    };

    this.activeAttacks.push(inst);

    events.emit({
      type: 'attack_started',
      tick: currentTick,
      attackId: inst.id,
      sourceId: inst.sourceId,
      isEnemy: inst.sourceIsEnemy,
      kind: inst.category,
      origin: { ...inst.origin },
      targetPos: { ...inst.targetPos },
      radius: inst.radius,
    });

    return inst;
  }

  cancelAttacksBySource(sourceId: string, callbacks?: AttackResolutionCallbacks): void {
    for (const atk of this.activeAttacks) {
      if (atk.sourceId === sourceId && !atk.finished) {
        atk.cancelled = true;
        atk.finished = true;
        callbacks?.onEnemyAttackEnded?.(atk);
      }
    }
  }

  /**
   * Resolves all active attacks at currentTick (Section 16.4 step 5 & 6).
   */
  resolveTick(
    currentTick: number,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    controlledUnitId: string,
    config: BalanceConfig,
    damageSystem: DamageSystem,
    staggerSystem: StaggerSystem,
    parrySystem: ParrySystem,
    linkManager: LinkOpportunityManager,
    commandEnergy: CommandEnergy,
    events: EventBus,
    callbacks?: AttackResolutionCallbacks,
    statuses?: StatusEffectSystem,
    recoveryMultiplier = 1.0,
  ): void {
    for (const atk of this.activeAttacks) {
      if (atk.cancelled || atk.finished) continue;

      // Update origin to track attacker during windup for melee attacks
      if (currentTick < atk.activeTick) {
        if (atk.sourceIsEnemy) {
          const enemy = enemies.find((e) => e.id === atk.sourceId);
          if (!enemy || !enemy.isAlive || enemy.state === 'Staggered') {
            atk.cancelled = true;
            atk.finished = true;
            callbacks?.onEnemyAttackEnded?.(atk);
            continue;
          }
          atk.origin.x = enemy.position.x;
          atk.origin.z = enemy.position.z;
        }
        continue;
      }

      if (currentTick >= atk.activeTick && currentTick <= atk.endTick) {
        if (atk.sourceIsEnemy) {
          this.resolveEnemyAttackHits(
            atk,
            currentTick,
            units,
            enemies,
            controlledUnitId,
            config,
            damageSystem,
            staggerSystem,
            parrySystem,
            linkManager,
            commandEnergy,
            events,
            statuses,
            recoveryMultiplier,
          );
        } else {
          this.resolveAllyAttackHits(
            atk,
            currentTick,
            units,
            enemies,
            controlledUnitId,
            config,
            damageSystem,
            staggerSystem,
            linkManager,
            commandEnergy,
            events,
            callbacks,
            statuses,
            recoveryMultiplier,
          );
        }
      }

      if (currentTick >= atk.endTick) {
        atk.finished = true;
        if (atk.sourceIsEnemy) {
          callbacks?.onEnemyAttackEnded?.(atk);
        }
      }
    }

    // Prune completed attacks
    for (let i = this.activeAttacks.length - 1; i >= 0; i--) {
      if (this.activeAttacks[i].finished) {
        this.activeAttacks.splice(i, 1);
      }
    }
  }

  private resolveAllyAttackHits(
    atk: AttackInstance,
    currentTick: number,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    controlledUnitId: string,
    config: BalanceConfig,
    damageSystem: DamageSystem,
    staggerSystem: StaggerSystem,
    linkManager: LinkOpportunityManager,
    commandEnergy: CommandEnergy,
    events: EventBus,
    callbacks?: AttackResolutionCallbacks,
    statuses?: StatusEffectSystem,
    recoveryMultiplier = 1.0,
  ): void {
    const attacker = units.find((u) => u.id === atk.sourceId);

    for (const enemy of enemies) {
      if (!enemy.isAlive) continue;
      if (atk.hitTargetSet.has(enemy.id)) continue;
      if (!this.isTargetHitByShape(atk, enemy.id, enemy.position, enemy.radius)) continue;

      const res = damageSystem.applyAttackToEnemy(
        atk,
        attacker,
        enemy,
        config,
        staggerSystem,
        events,
        currentTick,
        statuses,
      );
      if (!res.applied) continue;

      // CommandEnergy +2 * recoveryMultiplier once per controlled normal attackId (Section 11.3 & 22.3)
      if (
        !atk.energyGranted &&
        atk.sourceId === controlledUnitId &&
        atk.category === 'leader_normal'
      ) {
        atk.energyGranted = true;
        commandEnergy.gain(config.commandEnergyHitGain * recoveryMultiplier);
      }

      if (atk.category === 'leader_normal') {
        callbacks?.onLeaderHitEnemy?.(enemy.id);
      }

      // Emit LinkOpportunities based on actual combat outcomes (Section 8)
      if (!res.killed) {
        if (atk.causesBind && enemy.boundTimer > 0) {
          linkManager.createOpportunity(
            atk.sourceId,
            enemy.id,
            'bind_assault',
            atk.linkDepth,
            currentTick,
            config,
            events,
          );
        }
        if (atk.causesArmorBreak || (attacker?.role === 'shooter' && res.staggered)) {
          linkManager.createOpportunity(
            atk.sourceId,
            enemy.id,
            'armor_break_heavy',
            atk.linkDepth,
            currentTick,
            config,
            events,
          );
        }
        if (atk.causesLaunch && enemy.launchTimer > 0) {
          linkManager.createOpportunity(
            atk.sourceId,
            enemy.id,
            'launch_air_shot',
            atk.linkDepth,
            currentTick,
            config,
            events,
          );
        }
        if (res.staggered) {
          enemy.playerFollowupTimer = 2.0;
          linkManager.createOpportunity(
            atk.sourceId,
            enemy.id,
            'armor_break_heavy',
            atk.linkDepth,
            currentTick,
            config,
            events,
          );
        }
      }
    }
  }

  private resolveEnemyAttackHits(
    atk: AttackInstance,
    currentTick: number,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    controlledUnitId: string,
    config: BalanceConfig,
    damageSystem: DamageSystem,
    staggerSystem: StaggerSystem,
    parrySystem: ParrySystem,
    linkManager: LinkOpportunityManager,
    commandEnergy: CommandEnergy,
    events: EventBus,
    statuses?: StatusEffectSystem,
    recoveryMultiplier = 1.0,
  ): void {
    const attacker = enemies.find((e) => e.id === atk.sourceId);
    if (!attacker || !attacker.isAlive) {
      atk.cancelled = true;
      atk.finished = true;
      return;
    }

    for (const unit of units) {
      if (atk.hitTargetSet.has(unit.id)) continue;
      if (!this.isTargetHitByShape(atk, unit.id, unit.position, unit.radius)) continue;

      const isControlled = unit.id === controlledUnitId && unit.actionOwner === 'player';

      // Personal Parry check ONLY for controlled unit (Section 6.3)
      if (
        parrySystem.tryResolveParry(
          atk,
          unit,
          isControlled,
          attacker,
          config,
          staggerSystem,
          events,
          currentTick,
        )
      ) {
        commandEnergy.gain(config.commandEnergyParryGain * recoveryMultiplier);
        linkManager.createOpportunity(
          unit.id,
          attacker.id,
          'parry_counter',
          0,
          currentTick,
          config,
          events,
        );
        continue;
      }

      damageSystem.applyAttackToUnit(atk, unit, events, currentTick, statuses);
    }
  }

  private isTargetHitByShape(
    atk: AttackInstance,
    targetId: string,
    targetPos: Vec2,
    targetRadius: number,
  ): boolean {
    switch (atk.shape) {
      case 'single':
      case 'ranged': {
        if (atk.targetId && atk.targetId !== targetId) return false;
        const d = distVec2(atk.origin, targetPos);
        return d <= atk.range + targetRadius + 0.6;
      }
      case 'circle': {
        const d = distVec2(atk.targetPos, targetPos);
        return d <= atk.radius + targetRadius;
      }
      case 'cone': {
        const d = distVec2(atk.origin, targetPos);
        if (d > atk.range + targetRadius) return false;
        if (d < 0.2) return true;
        const dirToTarget = normalizeVec2({
          x: targetPos.x - atk.origin.x,
          z: targetPos.z - atk.origin.z,
        });
        const cosAngle = dotVec2(atk.direction, dirToTarget);
        return cosAngle >= Math.cos(atk.coneHalfAngleRad);
      }
      case 'line': {
        const vx = targetPos.x - atk.origin.x;
        const vz = targetPos.z - atk.origin.z;
        const proj = vx * atk.direction.x + vz * atk.direction.z;
        if (proj < -targetRadius || proj > atk.range + targetRadius) return false;
        const perpX = vx - atk.direction.x * proj;
        const perpZ = vz - atk.direction.z * proj;
        return Math.hypot(perpX, perpZ) <= atk.radius + targetRadius;
      }
    }
  }
}
