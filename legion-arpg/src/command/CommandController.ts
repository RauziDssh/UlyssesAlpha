import { GLOBAL_ACTIONS, INDIVIDUAL_ACTIONS } from '../config/skills';
import { lenVec2, normalizeVec2, type Vec2 } from '../core/Math2D';
import type { Enemy } from '../entities/Enemy';

export type CommandTab = 'individual' | 'global' | 'strategy';

/**
 * Manages CommandPause UI selection state for the unified Individual + Global + Strategy Map UI (Section 11.2 & 15.4).
 */
export class CommandController {
  activeTab: CommandTab = 'individual';
  selectedActionDefId: string = INDIVIDUAL_ACTIONS[0].id;
  selectedEnemyId: string | null = null;
  selectedDirection: Vec2 = { x: 0, z: 1 };
  selectedDraftIndex = -1;
  /** Selected territory node on the Strategy Map tab (B/W/E/H) */
  selectedNodeId: string = 'H';

  lastNotice = '';
  lastNoticeTimer = 0;

  reset(): void {
    this.activeTab = 'individual';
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

  setTab(tab: CommandTab): void {
    this.activeTab = tab;
    if (tab === 'individual') {
      if (!INDIVIDUAL_ACTIONS.some((a) => a.id === this.selectedActionDefId)) {
        this.selectedActionDefId = INDIVIDUAL_ACTIONS[0].id;
      }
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
    if (INDIVIDUAL_ACTIONS.some((a) => a.id === actionDefId)) {
      this.activeTab = 'individual';
    } else if (GLOBAL_ACTIONS.some((a) => a.id === actionDefId)) {
      this.activeTab = 'global';
    }
  }

  selectByDigit(digit: number): void {
    if (this.activeTab === 'individual') {
      const idx = digit - 1;
      if (idx >= 0 && idx < INDIVIDUAL_ACTIONS.length) {
        this.selectedActionDefId = INDIVIDUAL_ACTIONS[idx].id;
      }
    } else {
      const idx = digit - 1;
      if (idx >= 0 && idx < GLOBAL_ACTIONS.length) {
        this.selectedActionDefId = GLOBAL_ACTIONS[idx].id;
      }
    }
  }

  /** Moves focused action selection up (-1) or down (+1) with wrap-around in the active tab */
  moveActionSelection(delta: -1 | 1): void {
    const list = this.activeTab === 'individual' ? INDIVIDUAL_ACTIONS : GLOBAL_ACTIONS;
    if (list.length === 0) return;
    const curIdx = list.findIndex((a) => a.id === this.selectedActionDefId);
    const nextIdx =
      curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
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
