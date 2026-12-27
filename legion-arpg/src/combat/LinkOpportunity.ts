import type { BalanceConfig, UnitRole } from '../config/balance';
import type { EventBus, LinkKind } from '../core/EventBus';
import { distVec2 } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { ActionReservationLedger } from './ActionReservation';

export interface LinkOpportunity {
  id: string;
  sourceId: string;
  enemyId: string;
  kind: LinkKind;
  depth: number;
  createdTick: number;
  expiryTick: number;
  reservedByUnitId: string | null;
  consumed: boolean;
}

export interface LinkDispatch {
  opportunity: LinkOpportunity;
  responder: Unit;
  label: string;
}

/**
 * Event-driven Autonomous Link Action System (Section 8):
 * - Mandatory P0 links:
 *   1. bind_assault: Anchor bind -> Striker short assault
 *   2. armor_break_heavy: Shooter armor break / stagger -> Anchor or Striker heavy strike
 *   3. parry_counter: Controlled character parry -> Nearby ally counter
 * - Additional supported links:
 *   4. launch_air_shot: Launch (small enemy) -> Shooter aerial shot
 *   5. stagger_player_followup: Ally heavy stagger -> Player link marker on enemy
 *   6. threat_anchor_cover: Heavy threat on ally -> Anchor cover
 * - Enforces max depth 2, 1 responder per opportunity, per-unit CD 3.0s, global interval 0.8s.
 */
export class LinkOpportunityManager {
  readonly opportunities: LinkOpportunity[] = [];
  private nextId = 1;
  private lastGlobalLinkTick = -9999;

  reset(): void {
    this.opportunities.length = 0;
    this.nextId = 1;
    this.lastGlobalLinkTick = -9999;
  }

  createOpportunity(
    sourceId: string,
    enemyId: string,
    kind: LinkKind,
    depth: number,
    currentTick: number,
    config: BalanceConfig,
    events: EventBus,
  ): LinkOpportunity | null {
    // Prevent infinite chaining (max depth 2: origin depth 0 -> response depth 1 -> derived depth 2)
    if (depth >= config.linkMaxDepth) return null;

    // Avoid duplicate active opportunity of same kind on same enemy
    const dup = this.opportunities.find(
      (o) => !o.consumed && o.enemyId === enemyId && o.kind === kind && currentTick < o.expiryTick,
    );
    if (dup) return null;

    const expiryTick = currentTick + Math.max(1, Math.round(config.linkOpportunityExpirySec * config.tickRate));
    const opp: LinkOpportunity = {
      id: `link_${this.nextId++}`,
      sourceId,
      enemyId,
      kind,
      depth,
      createdTick: currentTick,
      expiryTick,
      reservedByUnitId: null,
      consumed: false,
    };
    this.opportunities.push(opp);

    events.emit({
      type: 'link_opportunity_created',
      tick: currentTick,
      opportunityId: opp.id,
      kind: opp.kind,
      sourceId: opp.sourceId,
      enemyId: opp.enemyId,
    });

    return opp;
  }

  prune(currentTick: number, enemies: readonly Enemy[]): void {
    const aliveIds = new Set(enemies.filter((e) => e.isAlive).map((e) => e.id));
    for (let i = this.opportunities.length - 1; i >= 0; i--) {
      const o = this.opportunities[i];
      if (o.consumed || currentTick >= o.expiryTick || !aliveIds.has(o.enemyId)) {
        this.opportunities.splice(i, 1);
      }
    }
  }

  /**
   * Attempts to assign at most one eligible AI responder to pending opportunities.
   * Respects global start interval (0.8s), per-unit link CD (3.0s), and ActionReservationLedger.
   */
  tryDispatchAutoLink(
    units: readonly Unit[],
    enemies: readonly Enemy[],
    controlledUnitId: string,
    reservations: ActionReservationLedger,
    config: BalanceConfig,
    currentTick: number,
  ): LinkDispatch | null {
    if (!config.flags.enableAutoLink) return null;

    const globalIntervalTicks = Math.round(config.linkGlobalIntervalSec * config.tickRate);
    if (currentTick - this.lastGlobalLinkTick < globalIntervalTicks) return null;

    for (const opp of this.opportunities) {
      if (opp.consumed || opp.reservedByUnitId !== null) continue;
      if (currentTick >= opp.expiryTick) continue;
      if (opp.kind === 'stagger_player_followup' || opp.kind === 'threat_anchor_cover') continue;

      const enemy = enemies.find((e) => e.id === opp.enemyId && e.isAlive);
      if (!enemy) {
        opp.consumed = true;
        continue;
      }

      const preferredRoles = this.getPreferredRoles(opp.kind);
      const responder = this.pickResponder(
        units,
        enemy,
        opp.sourceId,
        controlledUnitId,
        preferredRoles,
        reservations,
        config,
      );
      if (!responder) continue;

      // Reserve unit with priority 60 (below manual relay 80 / command 90, above ai_auto 30)
      const res = reservations.reserve(
        responder.id,
        opp.id,
        60,
        'auto_link',
        enemy.id,
        currentTick,
        Math.round(config.relayAssaultTimeoutSec * config.tickRate),
      );
      if (!res) continue;

      opp.reservedByUnitId = responder.id;
      opp.consumed = true;
      responder.reservationId = res.id;
      responder.cooldowns.autoLink = config.linkUnitCooldownSec;
      this.lastGlobalLinkTick = currentTick;

      return {
        opportunity: opp,
        responder,
        label: this.formatLinkLabel(opp.sourceId, responder.id, opp.kind),
      };
    }

    return null;
  }

  private getPreferredRoles(kind: LinkKind): UnitRole[] {
    switch (kind) {
      case 'bind_assault':
        return ['striker'];
      case 'armor_break_heavy':
        return ['striker', 'anchor'];
      case 'parry_counter':
        return ['striker', 'anchor', 'shooter'];
      case 'launch_air_shot':
        return ['shooter'];
      default:
        return ['striker', 'anchor', 'shooter'];
    }
  }

  private pickResponder(
    units: readonly Unit[],
    enemy: Enemy,
    sourceId: string,
    controlledUnitId: string,
    preferredRoles: UnitRole[],
    reservations: ActionReservationLedger,
    config: BalanceConfig,
  ): Unit | null {
    let best: Unit | null = null;
    let bestDist = Infinity;

    for (const u of units) {
      if (u.id === sourceId) continue;
      if (u.actionOwner === 'player' && u.id === controlledUnitId) continue;
      if (!preferredRoles.includes(u.role)) continue;
      if (u.cooldowns.autoLink > 0) continue;
      if (u.uninterruptible || u.state === 'Evade') continue;
      if (!reservations.canReserve(u.id, 60)) continue;

      const stats = config.roles[u.role];
      const d = distVec2(u.position, enemy.position);
      const maxReach =
        u.role === 'shooter'
          ? stats.attackRange + enemy.radius
          : stats.attackRange + enemy.radius + config.relayAssaultMaxDist;
      if (d > maxReach) continue;

      if (d < bestDist - 1e-5 || (Math.abs(d - bestDist) <= 1e-5 && best && u.id < best.id)) {
        bestDist = d;
        best = u;
      }
    }
    return best;
  }

  private formatLinkLabel(sourceId: string, responderId: string, kind: LinkKind): string {
    switch (kind) {
      case 'bind_assault':
        return `${sourceId} → ${responderId}：拘束強襲`;
      case 'armor_break_heavy':
        return `${sourceId} → ${responderId}：装甲破壊追撃`;
      case 'parry_counter':
        return `${sourceId} → ${responderId}：パリィ反撃`;
      case 'launch_air_shot':
        return `${sourceId} → ${responderId}：空中追撃`;
      default:
        return `${sourceId} → ${responderId}：連携追撃`;
    }
  }
}
