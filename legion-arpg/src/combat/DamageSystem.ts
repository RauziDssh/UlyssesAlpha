import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import type { AttackInstance } from '../entities/AttackInstance';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { StaggerSystem } from './StaggerSystem';
import type { StatusEffectSystem } from './StatusEffectSystem';

export interface DamageResult {
  applied: boolean;
  damage: number;
  killed: boolean;
  staggered: boolean;
}

/**
 * Applies damage and stagger with strict hitTargetSet deduplication (no multi-hit per attackId)
 * and HP-ratio scaling for allies (Section 14).
 */
export class DamageSystem {
  applyAttackToEnemy(
    attack: AttackInstance,
    attacker: Unit | undefined,
    enemy: Enemy,
    config: BalanceConfig,
    staggerSystem: StaggerSystem,
    events: EventBus,
    simTick: number,
    statuses?: StatusEffectSystem,
  ): DamageResult {
    if (!enemy.isAlive || attack.hitTargetSet.has(enemy.id)) {
      return { applied: false, damage: 0, killed: false, staggered: false };
    }
    attack.hitTargetSet.add(enemy.id);

    const hpScale = attacker ? attacker.attackMultiplier : 1.0;
    const armorBonus = enemy.armorBrokenTimer > 0 ? 1.2 : 1.0;
    const weakBonus = attack.isWeakPointHit && enemy.weakPoint.active ? config.allyShooterWeakMult : 1.0;
    const atkBoost = statuses && attacker ? 1 + statuses.getAllyAttackBonus(attacker.id) : 1.0;
    const vulnBonus = statuses ? 1 + statuses.getEnemyVulnerableBonus(enemy.id) : 1.0;
    const rawDamage = attack.damage * hpScale * armorBonus * weakBonus * atkBoost * vulnBonus;
    const damage = enemy.applyDamage(rawDamage);

    const isLink =
      attack.category === 'manual_relay' ||
      attack.category === 'relay_finish' ||
      attack.category === 'auto_link' ||
      attack.category === 'command_link';
    const linkType =
      attack.category === 'manual_relay' || attack.category === 'relay_finish'
        ? 'manual'
        : attack.category === 'auto_link'
          ? 'auto'
          : attack.category === 'command_link'
            ? 'command'
            : undefined;

    events.emit({
      type: 'damage_dealt',
      tick: simTick,
      attackId: attack.id,
      sourceId: attack.sourceId,
      targetId: enemy.id,
      targetIsEnemy: true,
      damage,
      isWeakPoint: attack.isWeakPointHit,
      isLink,
      linkType,
      position: { x: enemy.position.x, z: enemy.position.z },
    });

    const killed = !enemy.isAlive;
    let staggered = false;

    if (!killed) {
      if (attack.causesBind && enemy.kind !== 'large') {
        enemy.boundTimer = Math.max(enemy.boundTimer, 1.4);
        if (enemy.state !== 'Staggered') {
          enemy.state = 'Bound';
        }
      }
      if (attack.causesLaunch && enemy.kind === 'small') {
        enemy.launchTimer = 0.7;
        enemy.state = 'Launched';
      }
      if (attack.causesArmorBreak) {
        enemy.armorBrokenTimer = Math.max(enemy.armorBrokenTimer, 4.0);
      }
      if (attack.staggerDamage > 0) {
        staggered = staggerSystem.applyStagger(enemy, attack.staggerDamage, config, events, simTick);
      }
    } else {
      events.emit({
        type: 'enemy_defeated',
        tick: simTick,
        enemyId: enemy.id,
        enemyKind: enemy.kind,
        position: { x: enemy.position.x, z: enemy.position.z },
      });
    }

    return { applied: true, damage, killed, staggered };
  }

  applyAttackToUnit(
    attack: AttackInstance,
    unit: Unit,
    events: EventBus,
    simTick: number,
    statuses?: StatusEffectSystem,
  ): DamageResult {
    if (attack.hitTargetSet.has(unit.id)) {
      return { applied: false, damage: 0, killed: false, staggered: false };
    }
    attack.hitTargetSet.add(unit.id);

    const barrierMit = statuses ? statuses.getAllyBarrierMitigation(unit.id) : 0;
    const damage = unit.applyDamage(attack.damage, barrierMit);
    if (damage > 0) {
      events.emit({
        type: 'damage_dealt',
        tick: simTick,
        attackId: attack.id,
        sourceId: attack.sourceId,
        targetId: unit.id,
        targetIsEnemy: false,
        damage,
        isWeakPoint: false,
        isLink: false,
        position: { x: unit.position.x, z: unit.position.z },
      });
    }
    return { applied: true, damage, killed: false, staggered: false };
  }
}
