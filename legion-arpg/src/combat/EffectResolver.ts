import type { BalanceConfig } from '../config/balance';
import type { ActionDef } from '../config/skills';
import type { EventBus } from '../core/EventBus';
import { clamp } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { StaggerSystem } from './StaggerSystem';
import type { StatusEffectSystem } from './StatusEffectSystem';

export interface ResolvedEffectSummary {
  hit: boolean;
  damage: number;
  staggerApplied: number;
  healedTotal: number;
  consumedStacks: number;
  appliedStatuses: string[];
  killed: boolean;
  staggered: boolean;
}

/**
 * Effect Resolution Pipeline (Section 12.4):
 * Strict order guaranteed on every skill/combo resolution:
 * 1. Verify hit / valid target (miss skips hit-dependent effects).
 * 2. Snapshot pre-hit statuses (output_boost, vulnerable, bind, break) and compute multiplier (capped at 5.0).
 * 3. Apply damage / heal / stagger.
 * 4. Apply hit-dependent status consumption, status application/refresh, and resonance in definition order.
 * 5. Caller emits EffectResolved so the next queue entry sees the committed state.
 */
export class EffectResolver {
  resolveActionEffects(
    action: ActionDef,
    actor: Unit,
    targetEnemy: Enemy | null,
    allUnits: readonly Unit[],
    statuses: StatusEffectSystem,
    staggerSystem: StaggerSystem,
    config: BalanceConfig,
    events: EventBus,
    simTick: number,
    isHit = true,
  ): ResolvedEffectSummary {
    const summary: ResolvedEffectSummary = {
      hit: isHit,
      damage: 0,
      staggerApplied: 0,
      healedTotal: 0,
      consumedStacks: 0,
      appliedStatuses: [],
      killed: false,
      staggered: false,
    };

    const fx = action.effects;

    // Non-enemy party buffs (e.g. A3 Barrier, R1 Magi Boost) always apply to party
    if (action.targetType === 'party') {
      if (fx.applyPartyStatus) {
        for (const u of allUnits) {
          statuses.applyStatus(
            actor.id,
            u.id,
            fx.applyPartyStatus.statusId,
            fx.applyPartyStatus.stacks,
            simTick,
            config.tickRate,
            events,
          );
        }
        summary.appliedStatuses.push(`party:${fx.applyPartyStatus.statusId}`);
      }
      return summary;
    }

    // Enemy-targeted skill: Step 1 verify valid target & hit
    if (!targetEnemy || !targetEnemy.isAlive || !isHit) {
      summary.hit = false;
      return summary;
    }

    // Step 2: Pre-hit status snapshot
    const atkBoost = statuses.getAllyAttackBonus(actor.id);
    const vulnBonus = statuses.getEnemyVulnerableBonus(targetEnemy.id);
    const isBroken = targetEnemy.state === 'Staggered';
    const isBound = targetEnemy.boundTimer > 0 || statuses.hasStatus(targetEnemy.id, 'bind');
    const bonusStackCount = fx.bonusDamagePerEnemyStatus
      ? statuses.getStacks(targetEnemy.id, fx.bonusDamagePerEnemyStatus.statusId)
      : 0;

    let condMult = 1.0;
    if (fx.breakMultiplier && isBroken) condMult *= fx.breakMultiplier;
    if (fx.boundMultiplier && isBound) condMult *= fx.boundMultiplier;

    const totalMult = clamp((1 + atkBoost) * (1 + vulnBonus) * condMult, 0.5, 5.0);

    // Step 3: Apply damage, heal, and stagger
    if (fx.baseDamage && fx.baseDamage > 0) {
      const flatBonus = fx.bonusDamagePerEnemyStatus
        ? bonusStackCount * fx.bonusDamagePerEnemyStatus.perStack
        : 0;
      const rawDamage = (fx.baseDamage + flatBonus) * totalMult * actor.attackMultiplier;
      const dmg = targetEnemy.applyDamage(rawDamage);
      summary.damage = dmg;

      events.emit({
        type: 'damage_dealt',
        tick: simTick,
        attackId: `skill_${action.id}_${simTick}`,
        sourceId: actor.id,
        targetId: targetEnemy.id,
        targetIsEnemy: true,
        damage: dmg,
        isWeakPoint: false,
        isLink: true,
        linkType: 'command',
        position: { x: targetEnemy.position.x, z: targetEnemy.position.z },
      });

      if (!targetEnemy.isAlive) {
        summary.killed = true;
        events.emit({
          type: 'enemy_defeated',
          tick: simTick,
          enemyId: targetEnemy.id,
          enemyKind: targetEnemy.kind,
          position: { x: targetEnemy.position.x, z: targetEnemy.position.z },
        });
      }
    }

    if (fx.healPartyAmount && fx.healPartyAmount > 0) {
      for (const u of allUnits) {
        const before = u.hp;
        u.hp = Math.min(u.maxHp, u.hp + fx.healPartyAmount);
        summary.healedTotal += u.hp - before;
      }
    }

    let extraStagger = fx.staggerDamage ?? 0;

    // Step 4: Hit-dependent status consumption, application/refresh, and resonance
    if (!summary.killed) {
      if (fx.consumeEnemyStatus) {
        summary.consumedStacks = statuses.consumeStatus(targetEnemy.id, fx.consumeEnemyStatus);
      }

      if (fx.applyEnemyStatus) {
        if (fx.applyEnemyStatus.statusId === 'bind') {
          // Section 12.3: Boss is immune to movement root; gains +15 extra stagger instead
          if (targetEnemy.kind === 'large') {
            extraStagger += 15;
          } else {
            statuses.applyStatus(
              actor.id,
              targetEnemy.id,
              'bind',
              fx.applyEnemyStatus.stacks,
              simTick,
              config.tickRate,
              events,
            );
            targetEnemy.boundTimer = Math.max(targetEnemy.boundTimer, 2.0);
            if (targetEnemy.state !== 'Staggered') targetEnemy.state = 'Bound';
            summary.appliedStatuses.push('enemy:bind');
          }
        } else {
          statuses.applyStatus(
            actor.id,
            targetEnemy.id,
            fx.applyEnemyStatus.statusId,
            fx.applyEnemyStatus.stacks,
            simTick,
            config.tickRate,
            events,
          );
          summary.appliedStatuses.push(`enemy:${fx.applyEnemyStatus.statusId}`);
        }
      }

      if (extraStagger > 0) {
        summary.staggerApplied = extraStagger;
        summary.staggered = staggerSystem.applyStagger(
          targetEnemy,
          extraStagger,
          config,
          events,
          simTick,
        );
      }
    }

    // R2 Resonance Shot: on hit, allies who already have output_boost gain +1 stack (refreshed to 6s)
    if (fx.resonatePartyStatus) {
      let resonated = 0;
      for (const u of allUnits) {
        if (statuses.hasStatus(u.id, fx.resonatePartyStatus.statusId)) {
          statuses.applyStatus(
            actor.id,
            u.id,
            fx.resonatePartyStatus.statusId,
            fx.resonatePartyStatus.addStacks,
            simTick,
            config.tickRate,
            events,
          );
          resonated++;
        }
      }
      if (resonated > 0) {
        summary.appliedStatuses.push(`resonate:${fx.resonatePartyStatus.statusId}`);
      }
    }

    return summary;
  }
}
