import { clamp, distVec2, headingFromDir, normalizeVec2 } from '../core/Math2D';
import type { BalanceConfig } from '../config/balance';
import type { UnitId } from '../config/formations';
import type { Unit } from '../entities/Unit';
import type { Enemy } from '../entities/Enemy';
import type { AttackInstance } from '../entities/AttackInstance';
import type { EventBus } from '../core/EventBus';
import type { LegionController } from '../legion/LegionController';

export interface ComboCandidate {
  unit: Unit;
  score: number;
  reachScore: number;
  effectivenessScore: number;
  varietyScore: number;
  frontlineImpact: number;
}

export class ComboSystem {
  /**
   * Evaluates all eligible combo candidates for the given target using the single shared scoring function.
   * Used both for HUD candidate indicator and for actual combo execution (re-validated at input time).
   */
  evaluateCandidates(
    tick: number,
    target: Enemy | null,
    units: readonly Unit[],
    legion: LegionController,
    config: BalanceConfig,
  ): ComboCandidate[] {
    if (!target || !target.isAlive) return [];

    const candidates: ComboCandidate[] = [];
    const lastId = legion.comboState.lastComboUnitId;
    const w = config.combo.weights;

    for (const unit of units) {
      if (!this.isUnitEligible(unit, target, lastId, legion, config)) continue;

      const reachScore = this.computeReachScore(unit, target, config);
      const effectivenessScore = this.computeEffectivenessScore(unit, target, config);
      const varietyScore = this.computeVarietyScore(unit, legion, tick, config);
      const frontlineImpact = this.computeFrontlineImpact(unit, config);

      const score =
        w.reach * reachScore +
        w.effectiveness * effectivenessScore +
        w.variety * varietyScore -
        w.frontlinePenalty * frontlineImpact;

      candidates.push({
        unit,
        score,
        reachScore,
        effectivenessScore,
        varietyScore,
        frontlineImpact,
      });
    }

    // Sort by score desc, then longest time since last combo (smaller lastComboTick), then ID asc
    candidates.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
      if (a.unit.lastComboTick !== b.unit.lastComboTick) {
        return a.unit.lastComboTick - b.unit.lastComboTick;
      }
      return a.unit.id.localeCompare(b.unit.id);
    });

    return candidates;
  }

  /**
   * Returns the top candidate (if any) for previewing on HUD / unit ring.
   */
  getTopCandidate(
    tick: number,
    target: Enemy | null,
    units: readonly Unit[],
    legion: LegionController,
    config: BalanceConfig,
  ): ComboCandidate | null {
    const list = this.evaluateCandidates(tick, target, units, legion, config);
    return list.length > 0 ? list[0] : null;
  }

  /**
   * Buffers a combo input edge (max 1 buffered input, expires after inputBufferSec).
   */
  bufferInput(tick: number, legion: LegionController, config: BalanceConfig): void {
    const bufferTicks = Math.round(config.combo.inputBufferSec * config.tickRate);
    legion.comboState.bufferedInputExpireTick = tick + bufferTicks;
  }

  /**
   * Processes chain grace expiration and attempts to consume buffered combo input.
   */
  update(
    tick: number,
    target: Enemy | null,
    units: readonly Unit[],
    legion: LegionController,
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
  ): boolean {
    const cs = legion.comboState;
    const graceTicks = Math.round(config.combo.chainGraceSec * config.tickRate);

    // Expire chain if grace window elapsed
    if (cs.chainCount > 0 && tick - cs.lastComboSuccessTick > graceTicks) {
      events.emit({
        type: 'combo_reset',
        tick,
        maxChain: cs.chainCount,
      });
      cs.chainCount = 0;
      cs.lastComboUnitId = null;
      cs.participantsInChain.clear();
    }

    // No buffered input?
    if (cs.bufferedInputExpireTick < 0) return false;

    // Buffer expired -> discard
    if (tick > cs.bufferedInputExpireTick) {
      cs.bufferedInputExpireTick = -1;
      events.emit({
        type: 'combo_misfire',
        tick,
        reason: 'buffer_expired',
      });
      return false;
    }

    // Enforce minimum input interval
    const minIntervalTicks = Math.round(config.combo.minInputIntervalSec * config.tickRate);
    if (tick - cs.lastComboInputTick < minIntervalTicks) {
      return false;
    }

    // Consume input once
    cs.bufferedInputExpireTick = -1;
    cs.lastComboInputTick = tick;

    if (!target || !target.isAlive) {
      events.emit({
        type: 'combo_misfire',
        tick,
        reason: 'no_target',
      });
      return false;
    }

    // Re-validate candidates at execution time
    const top = this.getTopCandidate(tick, target, units, legion, config);
    if (!top) {
      events.emit({
        type: 'combo_misfire',
        tick,
        reason: 'no_eligible_unit',
      });
      return false;
    }

    this.executeComboAttack(
      tick,
      top.unit,
      target,
      legion,
      config,
      events,
      createAttackId,
      activeAttacks,
    );
    return true;
  }

  private executeComboAttack(
    tick: number,
    unit: Unit,
    target: Enemy,
    legion: LegionController,
    config: BalanceConfig,
    events: EventBus,
    createAttackId: () => number,
    activeAttacks: AttackInstance[],
  ): void {
    const roleStats = config.roles[unit.role];

    // If canceling an AutoAttack in windup, cancel its pending AttackInstance to prevent double damage
    if (unit.state === 'AutoAttack' && unit.activeAttackId !== null) {
      for (const atk of activeAttacks) {
        if (atk.id === unit.activeAttackId && !atk.resolved) {
          atk.resolved = true;
        }
      }
      unit.activeAttackId = null;
    }

    // Melee combos (Striker / Anchor) launch a high-speed ghost to strike without moving the physical body
    const origin = { x: unit.position.x, z: unit.position.z };
    let strikePos = { x: target.position.x, z: target.position.z };
    let ghostDurationSec = 0;

    if (unit.role === 'striker' || unit.role === 'anchor') {
      const dist = distVec2(unit.position, target.position);
      const stopDist = roleStats.range * 0.75 + target.radius;
      if (dist > stopDist) {
        const dir = normalizeVec2({
          x: target.position.x - unit.position.x,
          z: target.position.z - unit.position.z,
        });
        const maxDash =
          unit.role === 'anchor'
            ? config.zoc.localInterceptRange + roleStats.range
            : legion.isRingDefenseActive
              ? Math.min(config.ringDefense.strikerMaxRingAssaultDist, config.movement.strikerMaxAssaultDist)
              : config.movement.strikerMaxAssaultDist;
        const dashDist = Math.min(dist - stopDist, maxDash);
        strikePos = {
          x: unit.position.x + dir.x * dashDist,
          z: unit.position.z + dir.z * dashDist,
        };
      } else {
        strikePos = { x: unit.position.x, z: unit.position.z };
      }
      ghostDurationSec = roleStats.comboWindup + roleStats.comboActive;
      unit.comboGhostTimer = ghostDurationSec;
    }

    unit.facing = headingFromDir(
      target.position.x - unit.position.x,
      target.position.z - unit.position.z,
    );
    unit.state = 'ComboAttack';
    unit.attackPhase = 'windup';
    unit.stateTimer = roleStats.comboWindup;
    unit.targetId = target.id;
    unit.lastComboTick = tick;

    // Schedule combo AttackInstance (RingDefense applies focused-fire tradeoff multiplier)
    const attackId = createAttackId();
    const hitTick = tick + Math.max(1, Math.round(roleStats.comboWindup * config.tickRate));
    const ringMult = legion.isRingDefenseActive ? config.ringDefense.comboDamageMultiplier : 1.0;
    const damage = roleStats.comboDamage * unit.attackPowerMultiplier(config.hpPenaltyEnabled) * ringMult;

    const atk: AttackInstance = {
      id: attackId,
      sourceId: unit.id,
      sourceKind: 'unit',
      role: unit.role,
      isCombo: true,
      targetId: target.id,
      shape: 'point',
      origin: unit.role === 'shooter' ? origin : strikePos,
      targetPos: { x: target.position.x, z: target.position.z },
      heading: unit.facing,
      radius: roleStats.range,
      length: 0,
      width: 0,
      arcRad: 0,
      startTick: tick,
      hitTick,
      damage,
      parryable: false,
      resolved: false,
      parried: false,
      hitEntityIds: new Set(),
    };
    activeAttacks.push(atk);
    unit.activeAttackId = attackId;

    // Update combo chain state
    const cs = legion.comboState;
    cs.chainCount += 1;
    if (cs.chainCount > cs.maxChainCount) {
      cs.maxChainCount = cs.chainCount;
    }
    cs.lastComboUnitId = unit.id;
    cs.lastComboSuccessTick = tick;
    cs.participantsInChain.add(unit.id);

    events.emit({
      type: 'combo_started',
      tick,
      unitId: unit.id,
      role: unit.role,
      targetId: target.id,
      chainCount: cs.chainCount,
      origin,
      targetPos: unit.role === 'shooter' ? { x: target.position.x, z: target.position.z } : strikePos,
      ghostDurationSec,
    });

    events.emit({
      type: 'attack_started',
      tick,
      attackId,
      sourceId: unit.id,
      sourceKind: 'unit',
      role: unit.role,
      isCombo: true,
      origin: { x: unit.position.x, z: unit.position.z },
      targetPos: { x: target.position.x, z: target.position.z },
      targetId: target.id,
    });
  }

  private isUnitEligible(
    unit: Unit,
    target: Enemy,
    lastComboUnitId: UnitId | null,
    legion: LegionController,
    config: BalanceConfig,
  ): boolean {
    // No consecutive selection of the exact same Lily
    if (lastComboUnitId === unit.id) return false;
    if (!unit.canStartCombo()) return false;

    const roleStats = config.roles[unit.role];
    const dist = distVec2(unit.position, target.position) - target.radius;

    if (unit.role === 'anchor') {
      // Anchor cannot leave assigned area; target must be within melee + local intercept range
      const maxAnchorRange = roleStats.range + config.zoc.localInterceptRange;
      if (dist > maxAnchorRange) return false;
      // Do not severely compromise frontline if Anchor is already breached
      if (unit.frontlineStatus === 'breached') return false;
      return true;
    }

    if (unit.role === 'striker') {
      // Striker must be back near its slot before next assault
      const distFromSlot = distVec2(unit.position, unit.slot);
      if (distFromSlot > 2.2) return false;

      if (legion.isRingDefenseActive) {
        // In RingDefense, only allow Striker combo if it does NOT leave a hole in the outer ring:
        // target must be close to the Striker's outer ring slot, and Striker must not be holding another enemy
        if (unit.boundEnemyIds.length > 0 && !unit.boundEnemyIds.includes(target.id)) {
          return false;
        }
        return dist <= config.ringDefense.strikerMaxRingAssaultDist + roleStats.range;
      }

      // Normal formation: Target must be within safe assault distance (8m) + melee range
      if (dist > config.movement.strikerMaxAssaultDist + roleStats.range) return false;
      return true;
    }

    // Shooter: target within shooting range
    return dist <= roleStats.range + 1.5;
  }

  private computeReachScore(unit: Unit, target: Enemy, config: BalanceConfig): number {
    const roleStats = config.roles[unit.role];
    const dist = Math.max(0, distVec2(unit.position, target.position) - target.radius);
    const maxDist =
      unit.role === 'striker'
        ? config.movement.strikerMaxAssaultDist + roleStats.range
        : unit.role === 'anchor'
          ? roleStats.range + config.zoc.localInterceptRange
          : roleStats.range + 1.5;
    return clamp(1 - dist / Math.max(1, maxDist), 0, 1);
  }

  private computeEffectivenessScore(unit: Unit, target: Enemy, config: BalanceConfig): number {
    const roleStats = config.roles[unit.role];
    const dmg = roleStats.comboDamage * unit.attackPowerMultiplier(config.hpPenaltyEnabled);
    // Normalize against max base comboDamage (50)
    let score = clamp(dmg / 50, 0, 1);
    // Bonus if target is staggered or armor-exposed
    if (target.state === 'stagger' || target.armorExposedTimer > 0) {
      score = clamp(score + 0.15, 0, 1);
    }
    return score;
  }

  private computeVarietyScore(
    unit: Unit,
    legion: LegionController,
    tick: number,
    config: BalanceConfig,
  ): number {
    const notYetInChain = !legion.comboState.participantsInChain.has(unit.id);
    if (notYetInChain) return 1.0;
    const ticksSince = tick - unit.lastComboTick;
    return clamp(ticksSince / (config.tickRate * 4), 0.1, 0.85);
  }

  private computeFrontlineImpact(unit: Unit, config: BalanceConfig): number {
    if (unit.role !== 'anchor') return 0;
    // Anchors under high pressure or holding many enemies have higher frontline cost
    const pressureCost = clamp(unit.pressureRatio / config.zoc.rhoRetreatMax, 0, 1);
    const bindCost = clamp(unit.boundEnemyIds.length / config.zoc.smallBindCapacity, 0, 1);
    return clamp(pressureCost * 0.65 + bindCost * 0.35, 0, 1);
  }
}
