import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { distVec2, headingFromDir, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { AttackSystem } from '../combat/AttackSystem';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { MagiRegion } from '../party/MagiRegion';
import type { AttackDirector } from './AttackDirector';

export interface EnemyMoveIntent {
  moveTarget: Vec2 | null;
  speedMultiplier: number;
}

/**
 * Enemy AI for Small / Medium / Large (Section 13.2 & 13.3):
 * - Approaches valid exterior contact point outside the MagiRegion.
 * - Normal attacks run per enemy AI; heavy telegraphed attacks require an AttackDirector token (max 1).
 * - Targets are locked at attack start (no unfair last-frame snapping).
 * - Large boss alternates parryable front sweep and dodgeable circular AoE.
 */
export function updateEnemyAI(
  enemy: Enemy,
  units: readonly Unit[],
  magiRegion: MagiRegion,
  attackDirector: AttackDirector,
  attackSystem: AttackSystem,
  config: BalanceConfig,
  events: EventBus,
  simTick: number,
): EnemyMoveIntent {
  if (!enemy.isAlive) return { moveTarget: null, speedMultiplier: 0 };

  if (
    enemy.state === 'Staggered' ||
    enemy.state === 'Bound' ||
    enemy.state === 'Launched' ||
    enemy.state === 'Recover'
  ) {
    return { moveTarget: null, speedMultiplier: 0 };
  }

  // If currently winding up or attacking, hold position (charge moves forward separately)
  if (enemy.state === 'Windup' || enemy.state === 'Attack') {
    return { moveTarget: null, speedMultiplier: 0 };
  }

  const target = pickEnemyTarget(enemy, units, config);
  if (!target) return { moveTarget: null, speedMultiplier: 0 };

  const dir = normalizeVec2({
    x: target.position.x - enemy.position.x,
    z: target.position.z - enemy.position.z,
  });
  enemy.facing = headingFromDir(dir.x, dir.z);

  const stats = config.enemies[enemy.kind];
  const dist = distVec2(enemy.position, target.position);
  const effectiveRange = stats.attackRange + target.radius;

  // Attempt heavy telegraphed attack if in range and AttackDirector grants token
  if (
    dist <= effectiveRange + (enemy.kind === 'large' ? 2.5 : 1.0) &&
    enemy.heavyAttackCooldown <= 0 &&
    attackDirector.tryAcquire(enemy.id, config)
  ) {
    enemy.hasAttackToken = true;
    const useAoe = enemy.kind === 'large' && simTick % 2 === 0;

    const atk = attackSystem.spawnAttack(
      {
        sourceId: enemy.id,
        sourceIsEnemy: true,
        category: useAoe ? 'enemy_heavy_aoe' : 'enemy_heavy_sweep',
        shape: useAoe ? 'circle' : 'cone',
        origin: enemy.position,
        direction: dir,
        targetId: target.id,
        targetPos: useAoe ? { ...target.position } : {
          x: enemy.position.x + dir.x * stats.attackRange,
          z: enemy.position.z + dir.z * stats.attackRange,
        },
        range: stats.attackRange + (enemy.kind === 'large' ? 1.4 : 0.6),
        radius: useAoe ? 3.8 : 2.4,
        coneHalfAngleRad: Math.PI * 0.45,
        windupSec: stats.heavyWindupSec,
        activeSec: 0.16,
        recoverySec: 0.55,
        damage: stats.heavyDamage,
        staggerDamage: 0,
        parryable: !useAoe, // Front sweep is parryable; circular AoE is dodgeable
        isHeavy: true,
        usesHeavyToken: true,
      },
      simTick,
      config,
      events,
    );

    enemy.currentAttackId = atk.id;
    enemy.state = 'Windup';
    enemy.stateTimer = stats.heavyWindupSec + 0.7;
    enemy.heavyAttackCooldown = enemy.kind === 'large' ? 4.5 : enemy.kind === 'medium' ? 5.0 : 6.0;
    enemy.normalAttackCooldown = Math.max(enemy.normalAttackCooldown, stats.normalIntervalSec);
    return { moveTarget: null, speedMultiplier: 0 };
  }

  // Normal attack
  if (dist <= effectiveRange && enemy.normalAttackCooldown <= 0) {
    const atk = attackSystem.spawnAttack(
      {
        sourceId: enemy.id,
        sourceIsEnemy: true,
        category: 'enemy_normal',
        shape: 'cone',
        origin: enemy.position,
        direction: dir,
        targetId: target.id,
        targetPos: { ...target.position },
        range: stats.attackRange + 0.4,
        radius: 1.5,
        coneHalfAngleRad: Math.PI * 0.36,
        windupSec: 0.35,
        activeSec: 0.12,
        recoverySec: 0.3,
        damage: stats.normalDamage,
        staggerDamage: 0,
        parryable: true,
        isHeavy: false,
        usesHeavyToken: false,
      },
      simTick,
      config,
      events,
    );
    enemy.currentAttackId = atk.id;
    enemy.state = 'Windup';
    enemy.stateTimer = 0.75;
    enemy.normalAttackCooldown = stats.normalIntervalSec;
    return { moveTarget: null, speedMultiplier: 0 };
  }

  // Approach exterior contact point toward target (respecting MagiRegion)
  enemy.state = 'Approach';
  const rawGoal: Vec2 = {
    x: target.position.x - dir.x * (enemy.radius + target.radius + 0.5),
    z: target.position.z - dir.z * (enemy.radius + target.radius + 0.5),
  };
  const safeGoal = config.flags.enableMagiRegion
    ? magiRegion.projectPointOutside(rawGoal, enemy.radius, config.arenaHalfSize)
    : rawGoal;

  return { moveTarget: safeGoal, speedMultiplier: 1.0 };
}

function pickEnemyTarget(enemy: Enemy, units: readonly Unit[], config: BalanceConfig): Unit | null {
  if (enemy.targetId && enemy.targetHoldTimer > 0) {
    const existing = units.find((u) => u.id === enemy.targetId);
    if (existing) return existing;
  }

  // Prefer nearest frontline Anchor / Leader so enemies don't orbit the party needlessly
  let best: Unit | null = null;
  let bestScore = -Infinity;
  for (const u of units) {
    const d = distVec2(enemy.position, u.position);
    let score = -d;
    if (u.role === 'anchor') score += 1.6;
    if (u.isLeader) score += 0.6;
    if (score > bestScore || (score === bestScore && best && u.id < best.id)) {
      bestScore = score;
      best = u;
    }
  }
  enemy.targetId = best ? best.id : null;
  enemy.targetHoldTimer = Math.max(1.5, config.targetHoldSec);
  return best;
}
