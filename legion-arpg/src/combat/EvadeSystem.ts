import type { BalanceConfig } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { forwardFromHeading, lenVec2, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { Unit } from '../entities/Unit';

/**
 * Personal Evade (Section 6.4) & Legion Evade (Section 11.3):
 * - Personal Evade: 2.5m over 0.3s in input direction (or backward if no input), invuln 0.18s, CD 0.7s.
 * - Legion Evade: Squad step 3.0m over 0.4s in specified direction, CD 1.5s, no blanket invulnerability.
 */
export class EvadeSystem {
  legionEvadeCooldown = 0;

  reset(): void {
    this.legionEvadeCooldown = 0;
  }

  tick(dt: number): void {
    this.legionEvadeCooldown = Math.max(0, this.legionEvadeCooldown - dt);
  }

  triggerPersonalEvade(
    unit: Unit,
    moveInputWorld: Vec2,
    config: BalanceConfig,
    events: EventBus,
    simTick: number,
  ): boolean {
    if (unit.cooldowns.evade > 0) return false;
    if (unit.uninterruptible && !unit.attackCancelable) return false;

    let dir: Vec2;
    if (lenVec2(moveInputWorld) > 0.1) {
      dir = normalizeVec2(moveInputWorld);
    } else {
      // No input -> step backward relative to current facing
      const fwd = forwardFromHeading(unit.facing);
      dir = { x: -fwd.x, z: -fwd.z };
    }

    const from = { x: unit.position.x, z: unit.position.z };
    unit.state = 'Evade';
    unit.stateTimer = config.evadeDurationSec;
    unit.evadeDir = dir;
    unit.evadeSpeed = config.evadeDistance / Math.max(0.05, config.evadeDurationSec);
    unit.evadeRemainingSec = config.evadeDurationSec;
    unit.invulnTimer = Math.max(unit.invulnTimer, config.evadeInvulnSec);
    unit.cooldowns.evade = config.evadeCooldownSec;
    unit.uninterruptible = true;
    unit.attackCancelable = false;

    const to = {
      x: from.x + dir.x * config.evadeDistance,
      z: from.z + dir.z * config.evadeDistance,
    };

    events.emit({
      type: 'evade_performed',
      tick: simTick,
      unitId: unit.id,
      isLegion: false,
      from,
      to,
    });
    return true;
  }

  triggerLegionEvade(
    units: readonly Unit[],
    direction: Vec2,
    config: BalanceConfig,
    events: EventBus,
    simTick: number,
  ): boolean {
    if (this.legionEvadeCooldown > 0) return false;
    const dir = lenVec2(direction) > 0.1 ? normalizeVec2(direction) : { x: 0, z: 1 };
    this.legionEvadeCooldown = config.legionEvadeCooldownSec;

    const speed = config.legionEvadeDist / Math.max(0.05, config.legionEvadeDurationSec);

    for (const u of units) {
      // No blanket invulnerability for Legion Evade (Section 11.3)
      const from = { x: u.position.x, z: u.position.z };
      u.state = 'Evade';
      u.stateTimer = config.legionEvadeDurationSec;
      u.evadeDir = { x: dir.x, z: dir.z };
      u.evadeSpeed = speed;
      u.evadeRemainingSec = config.legionEvadeDurationSec;
      u.assaultTargetId = null;
      u.assaultAttackKind = null;
      u.uninterruptible = false;

      const to = {
        x: from.x + dir.x * config.legionEvadeDist,
        z: from.z + dir.z * config.legionEvadeDist,
      };
      events.emit({
        type: 'evade_performed',
        tick: simTick,
        unitId: u.id,
        isLegion: true,
        from,
        to,
      });
    }
    return true;
  }
}
