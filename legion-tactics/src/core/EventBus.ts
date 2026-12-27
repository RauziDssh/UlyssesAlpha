import type { Vec2 } from './Math2D';
import type { TacticalCommandType, UnitRole } from '../config/balance';
import type { UnitId } from '../config/formations';

export type SimEvent =
  | {
      type: 'attack_started';
      tick: number;
      attackId: number;
      sourceId: string;
      sourceKind: 'unit' | 'enemy';
      role?: UnitRole;
      isCombo?: boolean;
      origin: Vec2;
      targetPos: Vec2;
      targetId: string | null;
    }
  | {
      type: 'attack_hit';
      tick: number;
      attackId: number;
      sourceId: string;
      targetId: string;
      damage: number;
      isCombo: boolean;
      position: Vec2;
      parried?: boolean;
      evaded?: boolean;
      guarded?: boolean;
    }
  | {
      type: 'combo_started';
      tick: number;
      unitId: UnitId;
      role: UnitRole;
      targetId: string;
      chainCount: number;
      origin: Vec2;
      targetPos: Vec2;
      ghostDurationSec?: number;
    }
  | {
      type: 'combo_misfire';
      tick: number;
      reason: string;
    }
  | {
      type: 'combo_reset';
      tick: number;
      maxChain: number;
    }
  | {
      type: 'parry_success';
      tick: number;
      unitId: UnitId;
      enemyId: string;
      attackId: number;
      position: Vec2;
    }
  | {
      type: 'parry_guard';
      tick: number;
      unitId: UnitId;
      position: Vec2;
    }
  | {
      type: 'evade_triggered';
      tick: number;
      unitIds: UnitId[];
      byPlayer: boolean;
    }
  | {
      type: 'striker_disengage';
      tick: number;
      unitId: UnitId;
      origin: Vec2;
      targetSlot: Vec2;
    }
  | {
      type: 'formation_mode_changed';
      tick: number;
      mode: 'normal' | 'ring_defense' | 'transitioning';
      targetMode: 'normal' | 'ring_defense';
    }
  | {
      type: 'legion_parry_window';
      tick: number;
      durationSec: number;
    }
  | {
      type: 'legion_parry_miss';
      tick: number;
    }
  | {
      type: 'legion_parry_fallback';
      tick: number;
      attackId: number;
      reason: string;
    }
  | {
      type: 'squad_evade_started';
      tick: number;
      direction: Vec2;
    }
  | {
      type: 'combat_mode_changed';
      tick: number;
      mode: 'LeaderCombat' | 'LegionTactical';
    }
  | {
      type: 'leader_combo_step';
      tick: number;
      unitId: UnitId;
      step: number;
      origin: Vec2;
      facing: number;
    }
  | {
      type: 'magi_boundary_contact';
      tick: number;
      enemyId: string;
      position: Vec2;
    }
  | {
      type: 'enemy_spawn_warning';
      tick: number;
      position: Vec2;
      kind: string;
    }
  | {
      type: 'enemy_spawned';
      tick: number;
      enemyId: string;
      kind: string;
      position: Vec2;
    }
  | {
      type: 'enemy_killed';
      tick: number;
      enemyId: string;
      kind: string;
      position: Vec2;
    }
  | {
      type: 'tactical_command';
      tick: number;
      command: TacticalCommandType;
      byPlayer: boolean;
    }
  | {
      type: 'frontline_breach';
      tick: number;
      enemyId: string;
      position: Vec2;
    }
  | {
      type: 'wave_started';
      tick: number;
      waveNumber: number;
      name: string;
    }
  | {
      type: 'wave_cleared';
      tick: number;
      waveNumber: number;
    }
  | {
      type: 'boss_armor_exposed';
      tick: number;
      enemyId: string;
    }
  | {
      type: 'game_over';
      tick: number;
      victory: boolean;
      reason: string;
    };

export type EventListener = (event: SimEvent) => void;

export class EventBus {
  private listeners: EventListener[] = [];
  private tickEvents: SimEvent[] = [];

  subscribe(listener: EventListener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  emit(event: SimEvent): void {
    this.tickEvents.push(event);
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  drainTickEvents(): SimEvent[] {
    const copy = this.tickEvents;
    this.tickEvents = [];
    return copy;
  }

  clear(): void {
    this.tickEvents = [];
  }
}
