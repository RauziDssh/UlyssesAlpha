import type { BalanceConfig } from '../config/balance';
import { ENCOUNTERS, type EncounterDefinition } from '../config/encounters';
import type { EventBus } from '../core/EventBus';
import { Enemy } from '../entities/Enemy';
import type { Unit } from '../entities/Unit';
import type { MagiRegion } from '../party/MagiRegion';

export type MatchStatus = 'playing' | 'transition' | 'victory' | 'timeout';

/**
 * Manages the 4 sequential encounters (E1..E4), inter-encounter regroup timer (4s),
 * 30% party HP recovery, optional single-encounter test mode, and victory/timeout resolution (Section 14).
 */
export class EncounterController {
  encounterIndex = 0;
  singleEncounterMode = false;
  status: MatchStatus = 'playing';
  transitionTimerSec = 0;
  private nextEnemySeq = 1;

  reset(startEncounterIndex = 0, singleEncounterMode = false): void {
    this.encounterIndex = Math.max(0, Math.min(startEncounterIndex, ENCOUNTERS.length - 1));
    this.singleEncounterMode = singleEncounterMode;
    this.status = 'playing';
    this.transitionTimerSec = 0;
    this.nextEnemySeq = 1;
  }

  get currentEncounter(): EncounterDefinition {
    return ENCOUNTERS[this.encounterIndex];
  }

  spawnCurrentEncounter(
    config: BalanceConfig,
    magiRegion: MagiRegion,
    events: EventBus,
    simTick: number,
  ): Enemy[] {
    const def = this.currentEncounter;
    const spawned: Enemy[] = [];
    const maxCount = Math.min(def.enemies.length, config.maxSimultaneousEnemies);

    for (let i = 0; i < maxCount; i++) {
      const spec = def.enemies[i];
      const stats = config.enemies[spec.kind];
      const safePos = config.flags.enableMagiRegion
        ? magiRegion.enforceSpawnOutside(spec.position, stats.radius, config.arenaHalfSize)
        : { x: spec.position.x, z: spec.position.z };
      const enemyId = `${def.id}_${spec.kind}_${this.nextEnemySeq++}`;
      spawned.push(new Enemy(enemyId, spec.kind, safePos, config));
    }

    this.status = 'playing';
    events.emit({
      type: 'encounter_started',
      tick: simTick,
      encounterId: def.id,
      encounterIndex: this.encounterIndex,
    });
    return spawned;
  }

  /**
   * Checks victory, encounter transitions, and combat time limit.
   * Section 14: If final enemy defeat and time limit occur on the same tick, victory takes priority.
   */
  update(
    enemies: Enemy[],
    units: readonly Unit[],
    combatTimeSec: number,
    config: BalanceConfig,
    magiRegion: MagiRegion,
    events: EventBus,
    simTick: number,
    dt: number,
  ): { newlySpawned: Enemy[] | null } {
    if (this.status === 'victory' || this.status === 'timeout') {
      return { newlySpawned: null };
    }

    if (this.status === 'playing') {
      const anyAlive = enemies.some((e) => e.isAlive);
      if (!anyAlive) {
        events.emit({
          type: 'encounter_cleared',
          tick: simTick,
          encounterId: this.currentEncounter.id,
          encounterIndex: this.encounterIndex,
        });

        const isFinal =
          this.singleEncounterMode || this.encounterIndex >= ENCOUNTERS.length - 1;
        if (isFinal) {
          this.status = 'victory';
          events.emit({
            type: 'match_ended',
            tick: simTick,
            result: 'victory',
            combatTimeSec,
          });
          return { newlySpawned: null };
        }

        // Start 4s regroup transition and heal party by 30% maxHP
        for (const u of units) {
          u.healRatio(config.encounterHealRatio);
        }
        this.status = 'transition';
        this.transitionTimerSec = config.encounterTransitionSec;
        return { newlySpawned: null };
      }
    } else if (this.status === 'transition') {
      this.transitionTimerSec -= dt;
      if (this.transitionTimerSec <= 0) {
        this.encounterIndex++;
        const nextEnemies = this.spawnCurrentEncounter(config, magiRegion, events, simTick);
        return { newlySpawned: nextEnemies };
      }
    }

    // Time limit check (after victory check so same-tick clear wins)
    if (combatTimeSec >= config.timeLimitSec) {
      this.status = 'timeout';
      events.emit({
        type: 'match_ended',
        tick: simTick,
        result: 'timeout',
        combatTimeSec,
      });
    }

    return { newlySpawned: null };
  }
}
