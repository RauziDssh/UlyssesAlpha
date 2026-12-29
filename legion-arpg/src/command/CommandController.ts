import {
  getActionDef,
  getIndividualActionsForActor,
  GLOBAL_ACTIONS,
  INDIVIDUAL_ACTIONS,
  INDIVIDUAL_ACTOR_ORDER,
} from '../config/skills';
import { lenVec2, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';

export type CommandTab = 'individual' | 'global' | 'strategy';

/**
 * Manages CommandPause UI selection state for the unified Individual (9 chars x multiple skills)
 * + Global (5) + Strategy Map UI:
 * - Up/Down in 'individual' tab navigates across the 9 characters.
 * - Left/Right in 'individual' tab cycles among that character's multiple unique skills.
 * - L1/R1 (or Z/C / [/]) switches across tabs.
 */
export class CommandController {
  activeTab: CommandTab = 'individual';
  selectedActionDefId: string = INDIVIDUAL_ACTIONS[0].id;
  selectedActorId: string = INDIVIDUAL_ACTOR_ORDER[0];
  /** Remembers the chosen skill slot index per character */
  selectedSkillIndexByActor = new Map<string, number>();
  selectedEnemyId: string | null = null;
  selectedDirection: Vec2 = { x: 0, z: 1 };
  selectedDraftIndex = -1;
  /** Selected territory node on the Strategy Map tab (B/W/E/H) */
  selectedNodeId: string = 'H';

  lastNotice = '';
  lastNoticeTimer = 0;

  reset(): void {
    this.activeTab = 'individual';
    this.selectedActorId = INDIVIDUAL_ACTOR_ORDER[0];
    this.selectedSkillIndexByActor.clear();
    this.selectedActionDefId = INDIVIDUAL_ACTIONS[0].id;
    this.selectedEnemyId = null;
    this.selectedDirection = { x: 0, z: 1 };
    this.selectedDraftIndex = -1;
    this.lastNotice = '';
    this.lastNoticeTimer = 0;
  }

  tickCombat(dt: number): void {
    this.lastNoticeTimer = Math.max(0, this.lastNoticeTimer - dt);
    if (this.lastNoticeTimer <= 0) this.lastNotice = '';
  }

  setNotice(msg: string): void {
    this.lastNotice = msg;
    this.lastNoticeTimer = 2.5;
  }

  onEnterPause(lockedEnemyId: string | null, enemies: readonly Enemy[]): void {
    const alive = enemies.filter((e) => e.isAlive);
    if (lockedEnemyId && alive.some((e) => e.id === lockedEnemyId)) {
      this.selectedEnemyId = lockedEnemyId;
    } else if (!this.selectedEnemyId || !alive.some((e) => e.id === this.selectedEnemyId)) {
      this.selectedEnemyId = alive.length > 0 ? alive[0].id : null;
    }
  }

  getSelectedSkillForActor(actorId: string): { actionId: string; index: number; total: number } {
    const skills = getIndividualActionsForActor(actorId);
    if (skills.length === 0) {
      return { actionId: INDIVIDUAL_ACTIONS[0].id, index: 0, total: 1 };
    }
    const idx = Math.max(0, Math.min(skills.length - 1, this.selectedSkillIndexByActor.get(actorId) ?? 0));
    return { actionId: skills[idx].id, index: idx, total: skills.length };
  }

  setTab(tab: CommandTab): void {
    this.activeTab = tab;
    if (tab === 'individual') {
      const sel = this.getSelectedSkillForActor(this.selectedActorId);
      this.selectedActionDefId = sel.actionId;
    } else if (tab === 'global') {
      if (!GLOBAL_ACTIONS.some((a) => a.id === this.selectedActionDefId)) {
        this.selectedActionDefId = GLOBAL_ACTIONS[0].id;
      }
    }
  }

  cycleTab(delta: -1 | 1, includeStrategy: boolean): void {
    const order: CommandTab[] = includeStrategy
      ? ['individual', 'global', 'strategy']
      : ['individual', 'global'];
    const idx = order.indexOf(this.activeTab);
    const next = order[(idx + delta + order.length) % order.length];
    this.setTab(next);
  }

  cycleNodeSelection(nodeIds: readonly string[], delta: -1 | 1): void {
    if (nodeIds.length === 0) return;
    const idx = nodeIds.indexOf(this.selectedNodeId);
    this.selectedNodeId = nodeIds[(idx + delta + nodeIds.length) % nodeIds.length];
  }

  selectAction(actionDefId: string): void {
    this.selectedActionDefId = actionDefId;
    const def = getActionDef(actionDefId);
    if (def?.scope === 'Individual' && def.actorId) {
      this.activeTab = 'individual';
      this.selectedActorId = def.actorId;
      const skills = getIndividualActionsForActor(def.actorId);
      const sIdx = skills.findIndex((s) => s.id === actionDefId);
      if (sIdx >= 0) this.selectedSkillIndexByActor.set(def.actorId, sIdx);
    } else if (GLOBAL_ACTIONS.some((a) => a.id === actionDefId)) {
      this.activeTab = 'global';
    }
  }

  /** Cycles left (-1) or right (+1) through the currently selected character's multiple unique skills */
  cycleActorSkill(delta: -1 | 1, actorId = this.selectedActorId): void {
    const skills = getIndividualActionsForActor(actorId);
    if (skills.length === 0) return;
    const cur = this.selectedSkillIndexByActor.get(actorId) ?? 0;
    const next = (cur + delta + skills.length) % skills.length;
    this.selectedSkillIndexByActor.set(actorId, next);
    this.selectedActorId = actorId;
    this.selectedActionDefId = skills[next].id;
    this.activeTab = 'individual';
  }

  selectByDigit(digit: number): void {
    if (this.activeTab === 'individual') {
      const idx = digit - 1;
      if (idx >= 0 && idx < INDIVIDUAL_ACTOR_ORDER.length) {
        this.selectedActorId = INDIVIDUAL_ACTOR_ORDER[idx];
        this.selectedActionDefId = this.getSelectedSkillForActor(this.selectedActorId).actionId;
      }
    } else if (this.activeTab === 'global') {
      const idx = digit - 1;
      if (idx >= 0 && idx < GLOBAL_ACTIONS.length) {
        this.selectedActionDefId = GLOBAL_ACTIONS[idx].id;
      }
    }
  }

  /**
   * Moves focused selection up (-1) or down (+1):
   * - In 'individual' tab: moves between the 9 characters (keeping each character's selected skill).
   * - In 'global' tab: moves between the 5 global actions.
   */
  moveActionSelection(delta: -1 | 1): void {
    if (this.activeTab === 'individual') {
      const curIdx = INDIVIDUAL_ACTOR_ORDER.indexOf(this.selectedActorId);
      const nextIdx =
        curIdx < 0
          ? 0
          : (curIdx + delta + INDIVIDUAL_ACTOR_ORDER.length) % INDIVIDUAL_ACTOR_ORDER.length;
      this.selectedActorId = INDIVIDUAL_ACTOR_ORDER[nextIdx];
      this.selectedActionDefId = this.getSelectedSkillForActor(this.selectedActorId).actionId;
      return;
    }
    const list = GLOBAL_ACTIONS;
    if (list.length === 0) return;
    const curIdx = list.findIndex((a) => a.id === this.selectedActionDefId);
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
    this.selectedActionDefId = list[nextIdx].id;
  }

  setTargetEnemy(enemyId: string | null): void {
    this.selectedEnemyId = enemyId;
  }

  setDirection(dir: Vec2): void {
    if (lenVec2(dir) > 0.1) {
      this.selectedDirection = normalizeVec2(dir);
    }
  }
}
