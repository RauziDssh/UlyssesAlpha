import { distVec2 } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import { TargetSelector } from './TargetSelector';

export class DamageSystem {
  private readonly targetSelector = new TargetSelector();

  /**
   * Resolves all attacks whose hitTick <= current tick.
   * Defense interventions (parry/evade) are processed BEFORE this step in the same tick.
   */
  resolveAttacks(
    tick: number,
    units: readonly Unit[],
    enemies: readonly Enemy[],
    attacks: AttackInstance[],
    config: BalanceConfig,
    events: EventBus,
  ): void {
    const unitMap = new Map(units.map((u) => [u.id as string, u]));
    const enemyMap = new Map(enemies.map((e) => [e.id, e]));

    for (const atk of attacks) {
      if (atk.resolved || atk.hitTick > tick) continue;
      atk.resolved = true;

      if (atk.parried) {
        continue;
      }

      if (atk.sourceKind === 'unit') {
        this.resolveUnitAttack(tick, atk, enemies, enemyMap, config, events);
      } else {
        this.resolveEnemyAttack(tick, atk, unitMap, units, enemyMap, events);
      }
    }
  }

  private resolveUnitAttack(
    tick: number,
    atk: AttackInstance,
    enemies: readonly Enemy[],
    enemyMap: Map<string, Enemy>,
    config: BalanceConfig,
    events: EventBus,
  ): void {
    // Forward cone cleave (v0.4 Leader personal 3-hit combo): hits multiple enemies once each
    if (atk.shape === 'cone') {
      for (const target of enemies) {
        if (!target.isAlive || atk.hitEntityIds.has(target.id)) continue;
        if (!this.targetSelector.isPointInAttack(target.position, target.radius, atk)) continue;
        this.applyDamageToEnemy(tick, atk, target, config, events);
      }
      return;
    }

    if (!atk.targetId) return;
    const target = enemyMap.get(atk.targetId);
    if (!target || !target.isAlive) {
      return;
    }
    if (atk.hitEntityIds.has(target.id)) return;

    const maxHitDist = atk.role === 'shooter' ? 22 : atk.radius + target.radius + 3.5;
    if (distVec2(atk.origin, target.position) > maxHitDist && atk.shape === 'point') {
      return;
    }

    this.applyDamageToEnemy(tick, atk, target, config, events);
  }

  private applyDamageToEnemy(
    tick: number,
    atk: AttackInstance,
    target: Enemy,
    config: BalanceConfig,
    events: EventBus,
  ): void {
    atk.hitEntityIds.add(target.id);

    let dmg = atk.damage;
    if (target.kind === 'large' && target.armorExposedTimer > 0) {
      dmg *= config.boss.armorExposeDamageMultiplier;
    }
    dmg = Math.round(dmg * 10) / 10;

    target.hp = Math.max(0, target.hp - dmg);
    events.emit({
      type: 'attack_hit',
      tick,
      attackId: atk.id,
      sourceId: atk.sourceId,
      targetId: target.id,
      damage: dmg,
      isCombo: atk.isCombo,
      position: { x: target.position.x, z: target.position.z },
    });

    if (target.hp <= 0 && target.state !== 'dead') {
      target.state = 'dead';
      target.binderId = null;
      events.emit({
        type: 'enemy_killed',
        tick,
        enemyId: target.id,
        kind: target.kind,
        position: { x: target.position.x, z: target.position.z },
      });
    }
  }

  private resolveEnemyAttack(
    tick: number,
    atk: AttackInstance,
    unitMap: Map<string, Unit>,
    units: readonly Unit[],
    enemyMap: Map<string, Enemy>,
    events: EventBus,
  ): void {
    const sourceEnemy = enemyMap.get(atk.sourceId);
    if (!sourceEnemy || !sourceEnemy.isAlive || sourceEnemy.state === 'stagger') {
      return;
    }

    const candidates: Unit[] = [];
    if (atk.shape === 'point' && atk.targetId) {
      const u = unitMap.get(atk.targetId);
      if (u) {
        // Check if target is still in range of point attack
        if (distVec2(u.position, atk.targetPos) <= atk.radius + u.radius + 1.2) {
          candidates.push(u);
        }
      }
    } else {
      for (const u of units) {
        if (this.targetSelector.isPointInAttack(u.position, u.radius, atk)) {
          candidates.push(u);
        }
      }
    }

    for (const u of candidates) {
      if (atk.hitEntityIds.has(u.id)) continue;
      atk.hitEntityIds.add(u.id);

      // Personal Evade grants brief invulnerability (0.18s) or AI local Evade dash
      if (u.leaderEvadeInvulnTimer > 0 || (u.state === 'Evade' && u.evadeStart !== null)) {
        events.emit({
          type: 'attack_hit',
          tick,
          attackId: atk.id,
          sourceId: atk.sourceId,
          targetId: u.id,
          damage: 0,
          isCombo: false,
          position: { x: u.position.x, z: u.position.z },
          evaded: true,
        });
        continue;
      }

      // Guard / AI auto-defense reduces damage
      let dmg = atk.damage;
      let guarded = false;
      if (u.state === 'Defend' || u.guardTimer > 0) {
        // Player early-guard or active Defend stance
        dmg *= u.role === 'anchor' ? 0.35 : 0.45;
        guarded = true;
      } else if (u.isAutoDefending) {
        // Baseline autonomous AI defense
        dmg *= u.role === 'anchor' ? 0.65 : 0.78;
        guarded = true;
      }

      dmg = Math.round(dmg * 10) / 10;
      // HP clamped to >= 0; units never become incapacitated (Section 10)
      u.hp = Math.max(0, u.hp - dmg);

      events.emit({
        type: 'attack_hit',
        tick,
        attackId: atk.id,
        sourceId: atk.sourceId,
        targetId: u.id,
        damage: dmg,
        isCombo: false,
        position: { x: u.position.x, z: u.position.z },
        guarded,
      });
    }
  }
}
