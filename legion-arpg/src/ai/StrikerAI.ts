import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { distVec2, headingFromDir, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { AttackSystem } from '../combat/AttackSystem';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { RolePositioning } from '../party/RolePositioning';
import type { AIDecision } from './AnchorAI';

/**
 * Mid-line Striker AI with Role / WeaponMode Separation:
 * - Role: Opportunistic high-power burst / assault on bound/broken enemies while keeping mid-line formation.
 * - WeaponMode:
 *   - Enemy is Staggered/Bound or ghost-assault ready within reach -> Melee mode (fast ghost-strike assault).
 *   - Waiting for opening, melee CD active, or formation hold priority -> Ranged mode (mid-range suppression fire).
 */
export function updateStrikerAI(
  unit: Unit,
  enemies: readonly Enemy[],
  refOrigin: Vec2,
  _combatHeading: number,
  defendRegroupActive: boolean,
  positioning: RolePositioning,
  attackSystem: AttackSystem,
  config: BalanceConfig,
  events: EventBus,
  simTick: number,
  combatTimeSec: number,
): AIDecision {
  positioning.releaseMeleeSlot(unit.id);

  if (distVec2(unit.position, refOrigin) > config.assaultMaxRadius) {
    unit.state = 'Return';
    return { moveTarget: unit.desiredPos };
  }

  const target = pickStrikerTarget(unit, enemies, refOrigin, config);
  if (!target) {
    return { moveTarget: unit.desiredPos };
  }

  const stats = config.roles.striker;
  const dist = distVec2(unit.position, target.position);
  const dir = normalizeVec2({
    x: target.position.x - unit.position.x,
    z: target.position.z - unit.position.z,
  });
  unit.facing = headingFromDir(dir.x, dir.z);

  const ghostStrikeMaxRange = stats.attackRange + config.relayAssaultMaxDist + target.radius;
  const midShotMaxRange = 11.5 + target.radius;
  const priorityOpportunity = target.boundTimer > 0 || target.state === 'Staggered';

  const wantMelee =
    !defendRegroupActive &&
    dist <= ghostStrikeMaxRange &&
    (unit.ghostCooldown <= 0 || priorityOpportunity);
  const desiredMode = wantMelee ? 'melee' : 'ranged';

  if (
    !unit.isTransformingWeapon &&
    unit.weaponMode !== desiredMode &&
    (unit.weaponModeHoldTimer <= 0 || priorityOpportunity)
  ) {
    const fromMode = unit.weaponMode;
    if (unit.startWeaponTransform(desiredMode, 0.26, priorityOpportunity ? 0.8 : 1.3)) {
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
    if (unit.weaponMode === 'melee' && dist <= ghostStrikeMaxRange) {
      const stopDist = Math.max(0.8, target.radius + 0.9);
      const strikeDist = Math.max(0, dist - stopDist);
      const strikePos: Vec2 = {
        x: unit.position.x + dir.x * strikeDist,
        z: unit.position.z + dir.z * strikeDist,
      };
      const ghostDuration = 0.34;

      attackSystem.spawnAttack(
        {
          sourceId: unit.id,
          sourceIsEnemy: false,
          category: 'ally_auto',
          shape: 'single',
          origin: strikePos,
          direction: dir,
          targetId: target.id,
          targetPos: target.position,
          range: stats.attackRange + 0.8,
          radius: 1.1,
          windupSec: 0.1,
          activeSec: 0.08,
          recoverySec: 0.14,
          damage: stats.autoDamage,
          staggerDamage: config.staggerValues.normal + 2,
        },
        simTick,
        config,
        events,
      );

      events.emit({
        type: 'ghost_strike',
        tick: simTick,
        sourceId: unit.id,
        role: 'striker',
        origin: { x: unit.position.x, z: unit.position.z },
        targetPos: strikePos,
        durationSec: ghostDuration,
      });

      unit.ghostTimer = ghostDuration;
      unit.ghostCooldown = 2.6;
      unit.cooldowns.autoAttack = stats.autoIntervalSec;
      unit.lastAutoAttackTimeSec = combatTimeSec;
      unit.state = 'AutoAttack';
      unit.stateTimer = 0.24;
      return { moveTarget: unit.desiredPos };
    }

    if (unit.weaponMode === 'ranged' && dist <= midShotMaxRange) {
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
          range: midShotMaxRange + 1.0,
          radius: 0.5,
          windupSec: 0.1,
          activeSec: 0.05,
          recoverySec: 0.14,
          damage: Math.round(stats.autoDamage * 0.65),
          staggerDamage: config.staggerValues.normal,
        },
        simTick,
        config,
        events,
      );

      unit.cooldowns.autoAttack = stats.autoIntervalSec;
      unit.lastAutoAttackTimeSec = combatTimeSec;
      unit.state = 'AutoAttack';
      unit.stateTimer = 0.2;
      return { moveTarget: unit.desiredPos };
    }
  }

  return { moveTarget: unit.desiredPos };
}

function pickStrikerTarget(
  unit: Unit,
  enemies: readonly Enemy[],
  refOrigin: Vec2,
  config: BalanceConfig,
): Enemy | null {
  if (unit.targetId && unit.targetHoldTimer > 0) {
    const existing = enemies.find((e) => e.id === unit.targetId && e.isAlive);
    if (existing && distVec2(existing.position, refOrigin) <= config.assaultMaxRadius) {
      return existing;
    }
  }

  let best: Enemy | null = null;
  let bestScore = -Infinity;
  for (const e of enemies) {
    if (!e.isAlive) continue;
    const d = distVec2(unit.position, e.position);
    let score = -d * 0.4;
    if (e.boundTimer > 0) score += 6.0;
    if (e.state === 'Staggered') score += 5.0;
    if (e.armorBrokenTimer > 0) score += 3.0;
    if (score > bestScore || (score === bestScore && best && e.id < best.id)) {
      bestScore = score;
      best = e;
    }
  }
  unit.targetId = best ? best.id : null;
  unit.targetHoldTimer = config.targetHoldSec;
  return best;
}
