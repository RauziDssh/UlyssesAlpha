import type { Vec2 } from './Math2D';

export type LinkKind =
  | 'bind_assault'
  | 'armor_break_heavy'
  | 'parry_counter'
  | 'launch_air_shot'
  | 'stagger_player_followup'
  | 'threat_anchor_cover';

export type CommandKind =
  | 'concentrated_link'
  | 'defend_regroup'
  | 'legion_evade'
  | 'ally_control';

export type SimEvent =
  | {
      type: 'attack_started';
      tick: number;
      attackId: string;
      sourceId: string;
      isEnemy: boolean;
      kind: string;
      origin: Vec2;
      targetPos: Vec2;
      radius: number;
    }
  | {
      type: 'damage_dealt';
      tick: number;
      attackId: string;
      sourceId: string;
      targetId: string;
      targetIsEnemy: boolean;
      damage: number;
      isWeakPoint: boolean;
      isLink: boolean;
      linkType?: 'manual' | 'auto' | 'command';
      position: Vec2;
    }
  | {
      type: 'parry_success';
      tick: number;
      unitId: string;
      enemyId: string;
      position: Vec2;
    }
  | {
      type: 'evade_performed';
      tick: number;
      unitId: string;
      isLegion: boolean;
      from: Vec2;
      to: Vec2;
    }
  | {
      type: 'manual_relay';
      tick: number;
      unitId: string;
      enemyId: string;
      chainCount: number;
      isFinish: boolean;
      from: Vec2;
      to: Vec2;
    }
  | {
      type: 'auto_link_triggered';
      tick: number;
      opportunityId: string;
      kind: LinkKind;
      sourceId: string;
      responderId: string;
      enemyId: string;
      label: string;
      from: Vec2;
      to: Vec2;
    }
  | {
      type: 'link_opportunity_created';
      tick: number;
      opportunityId: string;
      kind: LinkKind;
      sourceId: string;
      enemyId: string;
    }
  | {
      type: 'enemy_staggered';
      tick: number;
      enemyId: string;
      durationSec: number;
      position: Vec2;
    }
  | {
      type: 'enemy_defeated';
      tick: number;
      enemyId: string;
      enemyKind: string;
      position: Vec2;
    }
  | {
      type: 'command_executed';
      tick: number;
      command: CommandKind;
      cost: number;
      targetId: string | null;
      unitId: string | null;
    }
  | {
      type: 'command_rejected';
      tick: number;
      command: CommandKind;
      reason: string;
    }
  | {
      type: 'mode_changed';
      tick: number;
      from: string;
      to: string;
      controlledUnitId: string;
    }
  | {
      type: 'encounter_started';
      tick: number;
      encounterId: string;
      encounterIndex: number;
    }
  | {
      type: 'encounter_cleared';
      tick: number;
      encounterId: string;
      encounterIndex: number;
    }
  | {
      type: 'ghost_strike';
      tick: number;
      sourceId: string;
      role: 'anchor' | 'striker';
      origin: Vec2;
      targetPos: Vec2;
      durationSec: number;
    }
  | {
      type: 'status_applied';
      tick: number;
      sourceId: string;
      targetId: string;
      statusId: string;
      stacks: number;
      durationSec: number;
    }
  | {
      type: 'queue_entry_started';
      tick: number;
      entryId: string;
      actionDefId: string;
      actorId: string | null;
      source: 'manual' | 'hold';
      cost: number;
    }
  | {
      type: 'queue_entry_resolved';
      tick: number;
      entryId: string;
      actionDefId: string;
      actorId: string | null;
      outcome: 'hit' | 'miss' | 'applied' | 'interrupted';
    }
  | {
      type: 'queue_entry_failed';
      tick: number;
      entryId: string;
      actionDefId: string;
      reason: string;
    }
  | {
      type: 'global_combo_step';
      tick: number;
      stepIndex: number;
      actorId: string;
      enemyId: string;
      isFinish: boolean;
      damage: number;
      from: Vec2;
      to: Vec2;
    }
  | {
      type: 'formation_changed';
      tick: number;
      kind: 'neutral' | 'offensive' | 'defensive' | 'spread';
      targetEnemyId: string | null;
    }
  | {
      type: 'weapon_transformed';
      tick: number;
      unitId: string;
      fromMode: 'melee' | 'ranged';
      toMode: 'melee' | 'ranged';
      phase: 'start' | 'complete';
      position: Vec2;
      isLeader: boolean;
    }
  | {
      type: 'territory_captured';
      tick: number;
      nodeId: string;
      nodeName: string;
    }
  | {
      type: 'reversal_activated';
      tick: number;
      center: Vec2;
      radius: number;
      durationSec: number;
      cost: number;
    }
  | {
      type: 'match_ended';
      tick: number;
      result: 'victory' | 'timeout';
      combatTimeSec: number;
    };

export type SimEventListener = (event: SimEvent) => void;

export class EventBus {
  private listeners: SimEventListener[] = [];
  readonly history: SimEvent[] = [];
  private readonly maxHistory: number;

  constructor(maxHistory = 4000) {
    this.maxHistory = maxHistory;
  }

  subscribe(listener: SimEventListener): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  emit(event: SimEvent): void {
    if (this.history.length >= this.maxHistory) {
      this.history.shift();
    }
    this.history.push(event);
    for (const l of this.listeners) {
      l(event);
    }
  }

  clearHistory(): void {
    this.history.length = 0;
  }
}
