import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { distVec2, headingFromDir, normalizeVec2 } from '../core/Math2D';
import type { AttackSystem } from '../combat/AttackSystem';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { AIDecision } from './AnchorAI';

/**
 * Shooter AI (Section 4, 8, 9.1):
 * - Maintains 6..12m firing position relative to primary enemy.
 * - Continuous ranged fire; periodically fires armor-breaking / stagger-inducing precision shot
 *   to create 'armor_break_heavy' LinkOpportunities for Anchors and Strikers.
 */
export function updateShooterAI(
  unit: Unit,
  enemies: readonly Enemy[],
  defendRegroupActive: boolean,
  attackSystem: AttackSystem,
  config: BalanceConfig,
  events: EventBus,
  simTick: number,
  combatTimeSec: number,
): AIDecision {
  const target = pickShooterTarget(unit, enemies, config);
  if (!target) {
    return { moveTarget: unit.desiredPos };
  }

  const stats = config.roles.shooter;
  const dist = distVec2(unit.position, target.position);
  const inRange = dist <= stats.attackRange + target.radius;

  const dir = normalizeVec2({
    x: target.position.x - unit.position.x,
    z: target.position.z - unit.position.z,
  });
  unit.facing = headingFromDir(dir.x, dir.z);

  if (inRange && unit.cooldowns.autoAttack <= 0 && !defendRegroupActive) {
    // Every ~4s, Shooter fires an armor-breaking precision shot to create link opportunities
    const isArmorBreakShot = unit.cooldowns.bindSkill <= 0;
    if (isArmorBreakShot) {
      unit.cooldowns.bindSkill = 4.2;
    }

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
        range: stats.attackRange + 1.0,
        radius: 0.5,
        windupSec: 0.12,
        activeSec: 0.05,
        recoverySec: 0.15,
        damage: isArmorBreakShot ? stats.autoDamage + 4 : stats.autoDamage,
        staggerDamage: isArmorBreakShot ? 16 : config.staggerValues.normal,
        causesArmorBreak: isArmorBreakShot,
      },
      simTick,
      config,
      events,
    );

    unit.cooldowns.autoAttack = stats.autoIntervalSec;
    unit.lastAutoAttackTimeSec = combatTimeSec;
    unit.state = 'AutoAttack';
    unit.stateTimer = 0.22;
  }

  // Hold position if already in comfortable firing band [6m, 12m]
  if (!defendRegroupActive && dist >= 5.5 && dist <= stats.attackRange) {
    if (distVec2(unit.position, unit.desiredPos) < config.repositionDeadzone * 1.4) {
      return { moveTarget: null };
    }
  }
  return { moveTarget: unit.desiredPos };
}

function pickShooterTarget(unit: Unit, enemies: readonly Enemy[], config: BalanceConfig): Enemy | null {
  if (unit.targetId && unit.targetHoldTimer > 0) {
    const existing = enemies.find((e) => e.id === unit.targetId && e.isAlive);
    if (existing) return existing;
  }

  let best: Enemy | null = null;
  let bestScore = -Infinity;
  for (const e of enemies) {
    if (!e.isAlive) continue;
    const d = distVec2(unit.position, e.position);
    let score = -d * 0.2;
    if (e.launchTimer > 0) score += 8.0;
    if (e.weakPoint.active) score += 2.0;
    if (score > bestScore || (score === bestScore && best && e.id < best.id)) {
      bestScore = score;
      best = e;
    }
  }
  unit.targetId = best ? best.id : null;
  unit.targetHoldTimer = config.targetHoldSec;
  return best;
}
