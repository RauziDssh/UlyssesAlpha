import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { distVec2, headingFromDir, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { AttackSystem } from '../combat/AttackSystem';
import type { AttackInstance } from '../entities/AttackInstance';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { RolePositioning } from '../party/RolePositioning';

export interface AIDecision {
  moveTarget: Vec2 | null;
}

/**
 * Anchor AI with Role / WeaponMode Separation:
 * - Role: Frontline defense, bind/intercept, ally cover.
 * - WeaponMode:
 *   - Enemy within melee reach -> Melee mode (bind strike / intercept).
 *   - Enemy outside melee reach or formation hold priority -> Ranged mode (fires while holding formation without chasing).
 * - Uses minimum mode hold timer (1.4s) to avoid erratic back-and-forth transforming.
 */
export function updateAnchorAI(
  unit: Unit,
  units: readonly Unit[],
  enemies: readonly Enemy[],
  activeAttacks: readonly AttackInstance[],
  refOrigin: Vec2,
  combatHeading: number,
  defendRegroupActive: boolean,
  positioning: RolePositioning,
  attackSystem: AttackSystem,
  config: BalanceConfig,
  events: EventBus,
  simTick: number,
  combatTimeSec: number,
): AIDecision {
  unit.coveringUnitId = null;

  const threatenedAlly = findThreatenedAlly(unit, units, activeAttacks);
  if (threatenedAlly || defendRegroupActive) {
    unit.guardTimer = Math.max(unit.guardTimer, 0.35);
    unit.guardMitigation = Math.max(unit.guardMitigation, 0.55);
    if (threatenedAlly) {
      unit.coveringUnitId = threatenedAlly.id;
      unit.state = 'Defend';
      unit.stateTimer = 0.3;
      return {
        moveTarget: {
          x: (threatenedAlly.position.x + unit.desiredPos.x) * 0.5,
          z: (threatenedAlly.position.z + unit.desiredPos.z) * 0.5,
        },
      };
    }
  }

  const target = pickAnchorTarget(unit, enemies, refOrigin, config);
  if (!target) {
    return { moveTarget: unit.desiredPos };
  }

  const stats = config.roles.anchor;
  const dist = distVec2(unit.position, target.position);
  const meleeReach = stats.attackRange + target.radius;
  const rangedReach = 10.5 + target.radius;
  const distFromHome = distVec2(target.position, unit.desiredPos);

  const dir = normalizeVec2({
    x: target.position.x - unit.position.x,
    z: target.position.z - unit.position.z,
  });
  unit.facing = headingFromDir(dir.x, dir.z);

  // Decide desired WeaponMode based on tactical situation
  const wantMelee = !defendRegroupActive && dist <= meleeReach + 0.5;
  const desiredMode = wantMelee ? 'melee' : 'ranged';

  if (
    !unit.isTransformingWeapon &&
    unit.weaponMode !== desiredMode &&
    unit.weaponModeHoldTimer <= 0
  ) {
    const fromMode = unit.weaponMode;
    if (unit.startWeaponTransform(desiredMode, 0.28, 1.4)) {
      events.emit({
        type: 'weapon_transformed',
        tick: simTick,
        unitId: unit.id,
        fromMode,
        toMode: desiredMode,
        phase: 'start',
        position: { ...unit.position },
        isLeader: false,
      });
    }
  }

  if (!unit.isTransformingWeapon && unit.cooldowns.autoAttack <= 0) {
    if (unit.weaponMode === 'melee' && dist <= meleeReach) {
      const doBind = unit.cooldowns.bindSkill <= 0 && target.kind !== 'large';
      if (doBind) unit.cooldowns.bindSkill = 4.5;

      attackSystem.spawnAttack(
        {
          sourceId: unit.id,
          sourceIsEnemy: false,
          category: 'ally_auto',
          shape: 'single',
          origin: unit.position,
          direction: dir,
          targetId: target.id,
          targetPos: target.position,
          range: stats.attackRange,
          radius: 1.1,
          windupSec: 0.14,
          activeSec: 0.1,
          recoverySec: 0.2,
          damage: stats.autoDamage,
          staggerDamage: doBind ? 12 : config.staggerValues.normal,
          causesBind: doBind,
        },
        simTick,
        config,
        events,
      );

      unit.cooldowns.autoAttack = stats.autoIntervalSec;
      unit.lastAutoAttackTimeSec = combatTimeSec;
      unit.state = 'AutoAttack';
      unit.stateTimer = 0.32;
      return { moveTarget: null };
    }

    if (unit.weaponMode === 'ranged' && dist <= rangedReach) {
      // Ranged mode: attack while holding frontline formation without chasing enemies
      attackSystem.spawnAttack(
        {
          sourceId: unit.id,
          sourceIsEnemy: false,
          category: 'ally_auto',
          shape: 'ranged',
          origin: unit.position,
          direction: dir,
          targetId: target.id,
          targetPos: target.position,
          range: rangedReach + 1.0,
          radius: 0.5,
          windupSec: 0.12,
          activeSec: 0.05,
          recoverySec: 0.18,
          damage: Math.round(stats.autoDamage * 0.75),
          staggerDamage: config.staggerValues.normal,
        },
        simTick,
        config,
        events,
      );

      unit.cooldowns.autoAttack = stats.autoIntervalSec;
      unit.lastAutoAttackTimeSec = combatTimeSec;
      unit.state = 'AutoAttack';
      unit.stateTimer = 0.24;
      return { moveTarget: unit.desiredPos };
    }
  }

  // Only step into melee slot if enemy is already close to this Anchor's formation zone (no restless chasing)
  const distFromCore = distVec2(target.position, refOrigin);
  if (!defendRegroupActive && distFromCore <= config.coreActionRadius && distFromHome <= 2.6) {
    const slot = positioning.tryAcquireMeleeSlot(unit.id, target.id, config);
    if (slot >= 0) {
      const sideSign = unit.homeLateral < 0 ? -1 : unit.homeLateral > 0 ? 1 : 0;
      const slotPos = positioning.getMeleeSlotPosition(
        target,
        slot,
        config.maxMeleePerEnemy,
        unit.radius,
        combatHeading,
        sideSign,
      );
      const tooCloseToOtherAnchor = units.some(
        (other) => other.id !== unit.id && other.role === 'anchor' && distVec2(slotPos, other.position) < 3.0,
      );
      if (!tooCloseToOtherAnchor) {
        return { moveTarget: slotPos };
      }
    }
  }

  return { moveTarget: unit.desiredPos };
}

function findThreatenedAlly(
  anchor: Unit,
  units: readonly Unit[],
  activeAttacks: readonly AttackInstance[],
): Unit | null {
  for (const atk of activeAttacks) {
    if (!atk.sourceIsEnemy || !atk.isHeavy || atk.finished) continue;
    for (const ally of units) {
      if (ally.id === anchor.id) continue;
      const d = distVec2(ally.position, atk.targetPos);
      if (d <= atk.radius + 1.5 && distVec2(anchor.position, ally.position) <= 6.5) {
        return ally;
      }
    }
  }
  return null;
}

function pickAnchorTarget(
  unit: Unit,
  enemies: readonly Enemy[],
  refOrigin: Vec2,
  config: BalanceConfig,
): Enemy | null {
  if (unit.targetId && unit.targetHoldTimer > 0) {
    const existing = enemies.find((e) => e.id === unit.targetId && e.isAlive);
    if (existing && distVec2(existing.position, refOrigin) <= config.coreActionRadius + 2) {
      return existing;
    }
  }

  let best: Enemy | null = null;
  let bestDist = Infinity;
  for (const e of enemies) {
    if (!e.isAlive) continue;
    const d = distVec2(unit.position, e.position);
    if (d < bestDist) {
      bestDist = d;
      best = e;
    }
  }
  unit.targetId = best ? best.id : null;
  unit.targetHoldTimer = config.targetHoldSec;
  return best;
}
