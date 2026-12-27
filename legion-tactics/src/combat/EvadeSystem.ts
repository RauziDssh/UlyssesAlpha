import {
  clampVec2Arena,
  distVec2,
  forwardFromHeading,
  lenVec2,
  normalizeVec2,
  rightFromHeading,
  type Vec2,
} from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { Unit } from '../entities/Unit';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import type { LegionController } from '../legion/LegionController';
import { TargetSelector } from './TargetSelector';

export class EvadeSystem {
  private readonly targetSelector = new TargetSelector();

  /**
   * v0.2 Player Evade: Squad-level directional step (3m over 0.4s, 1.5s CD).
   * - Uses WASD / Left Stick direction if provided.
   * - If neutral, picks direction away from primary incoming danger; if no danger, does NOT consume input.
   * - No unconditional invulnerability: actual unit positions & collisions determine hit/miss.
   */
  trySquadEvade(
    tick: number,
    moveInput: Vec2,
    legion: LegionController,
    units: readonly Unit[],
    activeAttacks: readonly AttackInstance[],
    config: BalanceConfig,
    events: EventBus,
  ): boolean {
    if (legion.squadEvadeCooldown > 0 || legion.isSquadEvading) {
      return false;
    }

    let dir: Vec2;
    if (lenVec2(moveInput) > 0.05) {
      dir = normalizeVec2(moveInput);
    } else {
      // No directional input -> pick direction away from primary incoming danger
      const incoming = activeAttacks.filter(
        (atk) => !atk.resolved && !atk.parried && atk.sourceKind === 'enemy' && atk.hitTick >= tick,
      );
      const relevant = incoming.filter((atk) =>
        units.some(
          (u) =>
            atk.targetId === u.id ||
            this.targetSelector.isPointInAttack(u.position, u.radius + 1.0, atk),
        ),
      );
      if (relevant.length === 0) {
        // No danger -> do not consume input or cooldown (Section 5)
        return false;
      }

      // Prioritize heavy attacks, otherwise average danger center
      const primary = relevant.find((a) => a.isHeavy) ?? relevant[0];
      const away = normalizeVec2({
        x: legion.effectiveAnchor.x - primary.targetPos.x,
        z: legion.effectiveAnchor.z - primary.targetPos.z,
      });
      dir =
        lenVec2(away) > 0.05
          ? away
          : { x: -forwardFromHeading(legion.heading).x, z: -forwardFromHeading(legion.heading).z };
    }

    legion.squadEvadeTimer = config.squadEvade.durationSec;
    legion.squadEvadeCooldown = config.squadEvade.cooldownSec;
    legion.squadEvadeDir = dir;

    // Mutual exclusion: cancel any conflicting AI local evade so units cleanly follow the squad step
    for (const u of units) {
      if (u.state === 'Evade') {
        u.state = 'Return';
        u.evadeStart = null;
        u.evadeTarget = null;
      }
    }

    events.emit({
      type: 'squad_evade_started',
      tick,
      direction: { ...dir },
    });
    return true;
  }

  /**
   * Autonomous AI local defense & evade (skipped during squad evade to prevent dual movement orders).
   */
  updateAutonomousDefense(
    tick: number,
    legion: LegionController,
    units: readonly Unit[],
    activeAttacks: readonly AttackInstance[],
    config: BalanceConfig,
    events: EventBus,
  ): void {
    const incoming = activeAttacks.filter(
      (atk) => !atk.resolved && !atk.parried && atk.sourceKind === 'enemy' && atk.hitTick >= tick,
    );

    const evadeWindowTicks = Math.round(0.32 * config.tickRate);

    for (const u of units) {
      u.isAutoDefending = false;
      if (!u.canBeDefenseInterrupted()) continue;

      const imminentThreats = incoming.filter(
        (atk) =>
          atk.hitTick - tick <= evadeWindowTicks &&
          (atk.targetId === u.id ||
            this.targetSelector.isPointInAttack(u.position, u.radius + 0.3, atk)),
      );

      if (imminentThreats.length === 0) continue;

      // Baseline AI auto-defense always applies when not locked in attack
      u.isAutoDefending = true;

      // Skip AI local evade while player squad evade is active (mutual exclusion)
      if (legion.isSquadEvading) continue;

      const hasAoeThreat = imminentThreats.some((a) => a.shape !== 'point' && a.damage >= 30);
      if (hasAoeThreat && u.evadeCooldown <= 0 && (u.role !== 'anchor' || imminentThreats[0].damage >= 50)) {
        const safePos = this.findSafeEvadePosition(u, legion.heading, imminentThreats, incoming, config);
        if (safePos) {
          u.state = 'Evade';
          u.attackPhase = 'none';
          u.stateTimer = config.evade.durationSec;
          u.evadeTotalDuration = config.evade.durationSec;
          u.evadeStart = { x: u.position.x, z: u.position.z };
          u.evadeTarget = safePos;
          u.evadeCooldown = config.evade.cooldownSec * 2.2;
          events.emit({
            type: 'evade_triggered',
            tick,
            unitIds: [u.id],
            byPlayer: false,
          });
        }
      }
    }
  }

  private findSafeEvadePosition(
    unit: Unit,
    heading: number,
    threats: readonly AttackInstance[],
    allIncoming: readonly AttackInstance[],
    config: BalanceConfig,
  ): Vec2 | null {
    const fwd = forwardFromHeading(heading);
    const right = rightFromHeading(heading);
    const dist = config.evade.distance;

    const away = normalizeVec2({
      x: unit.position.x - threats[0].targetPos.x,
      z: unit.position.z - threats[0].targetPos.z,
    });

    const dirs: Vec2[] =
      unit.role === 'anchor'
        ? [right, { x: -right.x, z: -right.z }, { x: -fwd.x, z: -fwd.z }, away]
        : [
            away,
            { x: -fwd.x, z: -fwd.z },
            right,
            { x: -right.x, z: -right.z },
            normalizeVec2({ x: right.x - fwd.x, z: right.z - fwd.z }),
            normalizeVec2({ x: -right.x - fwd.x, z: -right.z - fwd.z }),
          ];

    let bestPos: Vec2 | null = null;
    let bestScore = Infinity;

    for (const d of dirs) {
      if (Math.hypot(d.x, d.z) < 0.01) continue;
      const cand = clampVec2Arena(
        { x: unit.position.x + d.x * dist, z: unit.position.z + d.z * dist },
        config.arenaHalfSize,
        1.0,
      );
      if (distVec2(cand, unit.position) < dist * 0.4) continue;

      const stillInDanger = allIncoming.some((atk) =>
        this.targetSelector.isPointInAttack(cand, unit.radius + 0.15, atk),
      );
      if (stillInDanger) continue;

      const slotDist = distVec2(cand, unit.slot);
      const score = unit.role === 'anchor' ? slotDist * 2.0 : slotDist;
      if (score < bestScore) {
        bestScore = score;
        bestPos = cand;
      }
    }

    return bestPos;
  }
}
