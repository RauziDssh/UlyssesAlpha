import type { BalanceConfig } from '../config/balance';
import type { FormationPolicy } from '../command/FormationOrder';
import {
  clampVec2Arena,
  distVec2,
  dotVec2,
  forwardFromHeading,
  lenVec2,
  localToWorld,
  normalizeVec2,
  rightFromHeading,
  type Vec2,
} from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';

export interface MeleeSlotOccupancy {
  enemyId: string;
  unitIds: string[];
}

/**
 * Macro-Aware Role Positioning & Melee Occupancy Reservation:
 * - Preserves formation layers (Anchor front-flanks, Leader center corridor, Striker wings, Shooter rear)
 *   aligned to the macro Party->EnemyGroup axis.
 * - Positions frontline Anchors ahead of the Leader within the 3rd-person camera FOV so allies stay visible.
 * - Actively avoids the controlled player's personal space and forward movement corridor.
 * - Limits simultaneous melee attackers per enemy (maxMeleePerEnemy = 3) and assigns side-matched slots.
 */
export class RolePositioning {
  private meleeSlots = new Map<string, string[]>();

  reset(): void {
    this.meleeSlots.clear();
  }

  syncMeleeOccupancy(units: readonly Unit[], enemies: readonly Enemy[], config: BalanceConfig): void {
    const aliveIds = new Set(enemies.filter((e) => e.isAlive).map((e) => e.id));
    for (const key of Array.from(this.meleeSlots.keys())) {
      if (!aliveIds.has(key)) {
        this.meleeSlots.delete(key);
      }
    }

    for (const [enemyId, occupants] of this.meleeSlots.entries()) {
      const kept = occupants.filter((uid) => {
        const u = units.find((unit) => unit.id === uid);
        return u && u.role !== 'shooter' && (u.targetId === enemyId || u.assaultTargetId === enemyId);
      });
      this.meleeSlots.set(enemyId, kept.slice(0, config.maxMeleePerEnemy));
    }
  }

  tryAcquireMeleeSlot(unitId: string, enemyId: string, config: BalanceConfig): number {
    let list = this.meleeSlots.get(enemyId);
    if (!list) {
      list = [];
      this.meleeSlots.set(enemyId, list);
    }
    const existingIdx = list.indexOf(unitId);
    if (existingIdx >= 0) return existingIdx;
    if (list.length >= config.maxMeleePerEnemy) return -1;
    list.push(unitId);
    return list.length - 1;
  }

  releaseMeleeSlot(unitId: string): void {
    for (const list of this.meleeSlots.values()) {
      const idx = list.indexOf(unitId);
      if (idx >= 0) list.splice(idx, 1);
    }
  }

  /**
   * Computes a melee contact point on the party-facing side of the enemy,
   * biased toward the unit's formation flank (homeLateral) so allies never cross over each other or the Leader.
   */
  getMeleeSlotPosition(
    enemy: Enemy,
    slotIndex: number,
    totalSlots: number,
    unitRadius: number,
    combatHeading = 0,
    preferredSideSign = 0,
  ): Vec2 {
    // Party-facing angle is opposite to combatHeading (heading + PI)
    // Spread frontline Anchors wide to the left/right (±55 deg) so they flank the Leader and never clump
    const partySideAngle = combatHeading + Math.PI;
    const flankAngle = Math.PI * 0.32;
    let offset =
      preferredSideSign < 0
        ? -flankAngle
        : preferredSideSign > 0
          ? flankAngle
          : totalSlots <= 1
            ? 0
            : (slotIndex / (totalSlots - 1) - 0.5) * 2 * flankAngle;

    const angle = partySideAngle + offset;
    const dist = enemy.radius + unitRadius + 1.45;
    return {
      x: enemy.position.x + Math.sin(angle) * dist,
      z: enemy.position.z - Math.cos(angle) * dist,
    };
  }

  getAllOccupancy(): MeleeSlotOccupancy[] {
    const out: MeleeSlotOccupancy[] = [];
    for (const [enemyId, unitIds] of this.meleeSlots.entries()) {
      out.push({ enemyId, unitIds: [...unitIds] });
    }
    return out;
  }

  /**
   * Evaluates candidate positions for an AI unit using macro party-vs-enemy geometry,
   * camera framing for frontline roles, and strict avoidance of the controlled player's corridor.
   */
  updateDesiredPosition(
    unit: Unit,
    refOrigin: Vec2,
    combatHeading: number,
    enemyCentroid: Vec2 | null,
    controlledUnit: Unit,
    cameraYaw: number,
    primaryEnemy: Enemy | null,
    allUnits: readonly Unit[],
    formationPolicy: FormationPolicy,
    config: BalanceConfig,
  ): void {
    const defendRegroupActive = formationPolicy.kind === 'defensive' || formationPolicy.regroupingTimerSec > 0;
    const spacingScale = formationPolicy.spacingScale;
    const forwardBias = formationPolicy.forwardBias;
    const scaledLat = unit.homeLateral * spacingScale;
    const scaledFwd = unit.homeForward * (spacingScale > 1 ? 1.1 : spacingScale) + forwardBias;

    // Allow immediate re-evaluation if the unit is too close to the player or another ally
    const playerComfortDist = (unit.role === 'anchor' ? 3.2 : 2.5) * spacingScale;
    const nearPlayer = distVec2(unit.position, controlledUnit.position) < playerComfortDist;
    const minAllyDist = (unit.role === 'anchor' ? 3.6 : 3.0) * spacingScale;
    const nearOtherAlly = allUnits.some(
      (other) =>
        other.id !== unit.id &&
        other.id !== controlledUnit.id &&
        distVec2(unit.position, other.position) < minAllyDist * 0.78,
    );

    const baseHome = clampVec2Arena(
      localToWorld(refOrigin, combatHeading, scaledLat, scaledFwd),
      config.arenaHalfSize,
      unit.radius + 0.8,
    );

    // Natural comfort zone around the initial formation anchor
    const distFromBaseHome = distVec2(unit.position, baseHome);
    if (!defendRegroupActive && !nearPlayer && !nearOtherAlly && distFromBaseHome <= 1.65) {
      unit.desiredPos = { x: unit.position.x, z: unit.position.z };
      return;
    }

    if (unit.positionHoldTimer > 0 && !defendRegroupActive && !nearPlayer && !nearOtherAlly) return;

    const candidates: Vec2[] = [baseHome];

    if (unit.role === 'anchor') {
      const side = unit.homeLateral < 0 ? -1 : 1;
      candidates.push(localToWorld(refOrigin, combatHeading, scaledLat + side * 0.8, scaledFwd + 0.6));
      candidates.push(localToWorld(refOrigin, combatHeading, scaledLat + side * 0.5, scaledFwd - 0.6));
      candidates.push(localToWorld(controlledUnit.position, cameraYaw, side * 4.4 * spacingScale, 2.6 + forwardBias));
    } else if (unit.role === 'striker') {
      const side = unit.homeLateral < 0 ? -1 : unit.homeLateral > 0 ? 1 : 0;
      candidates.push(localToWorld(refOrigin, combatHeading, scaledLat + side * 0.7, scaledFwd + 0.6));
      candidates.push(localToWorld(refOrigin, combatHeading, scaledLat, scaledFwd - 0.8));
    } else {
      candidates.push(localToWorld(refOrigin, combatHeading, scaledLat, scaledFwd - 0.9));
      candidates.push(localToWorld(refOrigin, combatHeading, scaledLat * 1.08, scaledFwd + 0.5));
    }

    const camFwd = forwardFromHeading(cameraYaw);
    const playerMoveMag = lenVec2(controlledUnit.velocity);
    const playerMoveDir = playerMoveMag > 0.25 ? normalizeVec2(controlledUnit.velocity) : null;
    const macroFwd = forwardFromHeading(combatHeading);
    const macroRight = rightFromHeading(combatHeading);

    let bestPos = baseHome;
    let bestScore = -Infinity;

    for (const rawC of candidates) {
      const c = clampVec2Arena(rawC, config.arenaHalfSize, unit.radius + 0.8);
      let score = 0;

      // 1. Strong formation anchor loyalty so initial 3x3 layout stays recognizable
      const distHome = distVec2(c, baseHome);
      score -= distHome * 1.15;

      // Keep within core action radius
      const distCore = distVec2(c, refOrigin);
      if (distCore > config.coreActionRadius) {
        score -= (distCore - config.coreActionRadius) * 2.5;
      }

      // 2. Strict player non-obstruction (wider personal bubble for Anchors + forward movement corridor)
      const toCFromPlayer = {
        x: c.x - controlledUnit.position.x,
        z: c.z - controlledUnit.position.z,
      };
      const distPlayer = lenVec2(toCFromPlayer);
      if (distPlayer < playerComfortDist) {
        score -= (playerComfortDist - distPlayer) * 10.0;
      }
      if (playerMoveDir) {
        const projAhead = dotVec2(toCFromPlayer, playerMoveDir);
        if (projAhead > 0 && projAhead < 3.6) {
          const perpX = toCFromPlayer.x - playerMoveDir.x * projAhead;
          const perpZ = toCFromPlayer.z - playerMoveDir.z * projAhead;
          const perpDist = Math.hypot(perpX, perpZ);
          if (perpDist < 1.9) {
            score -= (1.9 - perpDist) * 8.0;
          }
        }
      }

      // 3. Keep center corridor directly in front of player open, while framing frontline Anchors in camera FOV
      const relMacroFwd = toCFromPlayer.x * macroFwd.x + toCFromPlayer.z * macroFwd.z;
      const relMacroLat = toCFromPlayer.x * macroRight.x + toCFromPlayer.z * macroRight.z;
      if (unit.role === 'anchor') {
        if (Math.abs(relMacroLat) < 2.6 && relMacroFwd > -0.5 && relMacroFwd < 4.2) {
          score -= 6.5; // Keep frontline Anchors clearly to the left/right of the Leader
        }
        // Reward being ahead of the Leader and inside the 3rd-person camera horizontal view cone
        if (distPlayer > 3.2 && distPlayer < 7.2) {
          const dirFromPlayer = normalizeVec2(toCFromPlayer);
          const camAlign = dotVec2(dirFromPlayer, camFwd);
          if (camAlign > 0.5) {
            score += 2.6;
          }
        }
      }

      // 4. Macro role distance preference to enemy group centroid / primary enemy
      const refEnemyPos = enemyCentroid ?? primaryEnemy?.position ?? null;
      if (refEnemyPos) {
        const dEnemy = distVec2(c, refEnemyPos);
        if (unit.role === 'shooter') {
          if (dEnemy >= 7.0 && dEnemy <= 12.0) score += 3.0;
          else if (dEnemy < 7.0) score -= (7.0 - dEnemy) * 2.2;
          else score -= (dEnemy - 12.0) * 0.9;
        } else if (unit.role === 'anchor') {
          const ideal = (primaryEnemy?.radius ?? 1.0) + 2.8;
          score -= Math.abs(dEnemy - ideal) * 0.3;
        } else {
          // Mid-line Striker prefers 4.8..8.0m from enemies (ghost-strikes in & shoots from mid-range)
          if (dEnemy >= 4.8 && dEnemy <= 8.5) score += 2.2;
          else if (dEnemy < 4.8) score -= (4.8 - dEnemy) * 2.4;
          else score -= (dEnemy - 8.5) * 0.6;
        }
      }

      // 5. Generous ally-to-ally spacing (especially between frontline Anchors)
      for (const other of allUnits) {
        if (other.id === unit.id || other.id === controlledUnit.id) continue;
        const dAlly = distVec2(c, other.position);
        if (dAlly < minAllyDist) {
          score -= (minAllyDist - dAlly) * 3.8;
        }
      }

      // Slight hysteresis to avoid jitter
      score -= distVec2(c, unit.position) * 0.1;

      if (score > bestScore) {
        bestScore = score;
        bestPos = c;
      }
    }

    if (
      distVec2(bestPos, unit.position) >= config.repositionDeadzone ||
      defendRegroupActive ||
      nearPlayer ||
      nearOtherAlly
    ) {
      unit.desiredPos = bestPos;
      unit.positionHoldTimer =
        defendRegroupActive || nearPlayer || nearOtherAlly ? 0.35 : config.minPositionHoldSec;
    }
  }
}
