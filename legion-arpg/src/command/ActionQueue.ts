import { getActionDef, type ActionScope } from '../config/skills';
import type { Vec2 } from '../core/Math2D';

export type QueueEntryState =
  | 'Ready'
  | 'Requested'
  | 'Preparing'
  | 'Started'
  | 'EffectResolved'
  | 'Completed'
  | 'Failed'
  | 'Canceled';

export interface TargetSpec {
  enemyId: string | null;
  allyId: string | null;
  direction: Vec2;
}

export interface QueueEntry {
  entryId: string;
  kind: ActionScope;
  actorId: string | null;
  actionDefId: string;
  targetSpec: TargetSpec;
  reservedCost: number;
  state: QueueEntryState;
  failureReason: string;
}

export interface QueueValidationResult {
  ok: boolean;
  reason: string;
}

/**
 * Unified Tactical Action Queue (Section 7.1, 11.2, 11.3 & T05/T06/T32):
 * - Holds both Individual character skills (max 1 per character, up to 9)
 *   and Global orders (max 3 total, max 1 GlobalCombo at a time), total max 12.
 * - Separates editable draft (during CommandPause) from committedPending (ready for combat execution).
 * - Tracks logical reservedEnergy without deducting actual CommandEnergy until start acceptance.
 */
export class ActionQueue {
  draft: QueueEntry[] = [];
  committedPending: QueueEntry[] = [];
  activeEntries: QueueEntry[] = [];
  revision = 0;

  private nextEntrySeq = 1;
  private editing = false;

  readonly maxTotalEntries = 12;
  readonly maxGlobalEntries = 3;

  reset(): void {
    this.draft = [];
    this.committedPending = [];
    this.activeEntries = [];
    this.revision = 0;
    this.nextEntrySeq = 1;
    this.editing = false;
  }

  get reservedEnergy(): number {
    return this.committedPending.reduce((sum, e) => sum + e.reservedCost, 0);
  }

  get draftTotalCost(): number {
    return this.draft.reduce((sum, e) => sum + e.reservedCost, 0);
  }

  get isEditing(): boolean {
    return this.editing;
  }

  /** Opens draft editing session by cloning current unstarted committedPending entries (T32) */
  beginEdit(): void {
    this.editing = true;
    this.draft = this.committedPending.map((e) => ({
      ...e,
      targetSpec: { ...e.targetSpec, direction: { ...e.targetSpec.direction } },
      state: 'Ready',
      failureReason: '',
    }));
  }

  /** Discards draft edits and restores pre-edit committedPending queue unchanged (T05) */
  cancelEdit(): void {
    this.editing = false;
    this.draft = [];
  }

  /** Commits draft to committedPending after checking total cost vs currentEnergy (or unlimitedEnergy) */
  commitEdit(currentEnergy: number, unlimitedEnergy = false): QueueValidationResult {
    const needed = this.draftTotalCost;
    if (!unlimitedEnergy && needed > currentEnergy + 1e-4) {
      return { ok: false, reason: `合計コスト不足 (必要 ${needed} / 所持 ${Math.floor(currentEnergy)})` };
    }
    this.committedPending = this.draft.map((e) => ({
      ...e,
      targetSpec: { ...e.targetSpec, direction: { ...e.targetSpec.direction } },
      state: 'Ready',
      failureReason: '',
    }));
    this.draft = [];
    this.editing = false;
    this.revision++;
    return { ok: true, reason: '' };
  }

  addToDraft(actionDefId: string, targetSpec: TargetSpec): QueueValidationResult {
    const def = getActionDef(actionDefId);
    if (!def) return { ok: false, reason: '未定義のアクション' };

    if (this.draft.length >= this.maxTotalEntries) {
      return { ok: false, reason: `キュー上限 (${this.maxTotalEntries}件)` };
    }

    if (def.scope === 'Individual') {
      if (this.draft.some((e) => e.kind === 'Individual' && e.actorId === def.actorId)) {
        return { ok: false, reason: `${def.actorId} は既にキューに登録済み` };
      }
    } else {
      const globalCount = this.draft.filter((e) => e.kind !== 'Individual').length;
      if (globalCount >= this.maxGlobalEntries) {
        return { ok: false, reason: `全体指示上限 (${this.maxGlobalEntries}件)` };
      }
      if (def.scope === 'GlobalCombo' && this.draft.some((e) => e.kind === 'GlobalCombo')) {
        return { ok: false, reason: '全体レギオンコンボは同時に1件のみ登録可能' };
      }
    }

    const entry: QueueEntry = {
      entryId: `qe_${this.nextEntrySeq++}`,
      kind: def.scope,
      actorId: def.actorId ?? null,
      actionDefId: def.id,
      targetSpec: {
        enemyId: targetSpec.enemyId,
        allyId: targetSpec.allyId,
        direction: { ...targetSpec.direction },
      },
      reservedCost: def.cost,
      state: 'Ready',
      failureReason: '',
    };
    this.draft.push(entry);
    return { ok: true, reason: '' };
  }

  removeFromDraft(index: number): boolean {
    if (index < 0 || index >= this.draft.length) return false;
    this.draft.splice(index, 1);
    return true;
  }

  moveDraftEntry(index: number, delta: -1 | 1): boolean {
    const targetIdx = index + delta;
    if (index < 0 || index >= this.draft.length) return false;
    if (targetIdx < 0 || targetIdx >= this.draft.length) return false;
    const [item] = this.draft.splice(index, 1);
    this.draft.splice(targetIdx, 0, item);
    return true;
  }

  updateDraftTarget(index: number, patch: Partial<TargetSpec>): boolean {
    const item = this.draft[index];
    if (!item) return false;
    if (patch.enemyId !== undefined) item.targetSpec.enemyId = patch.enemyId;
    if (patch.allyId !== undefined) item.targetSpec.allyId = patch.allyId;
    if (patch.direction !== undefined) item.targetSpec.direction = { ...patch.direction };
    return true;
  }

  clearDraft(): void {
    this.draft = [];
  }

  clearPending(): void {
    this.committedPending = [];
    this.draft = [];
    this.editing = false;
  }

  peekHead(): QueueEntry | null {
    return this.committedPending.length > 0 ? this.committedPending[0] : null;
  }

  /** Pops head entry when accepted for start (moves to activeEntries and releases logical reservation) */
  shiftHeadToActive(): QueueEntry | null {
    const head = this.committedPending.shift();
    if (!head) return null;
    head.state = 'Started';
    this.activeEntries.push(head);
    return head;
  }

  /** Pops head entry when failed before start (releases logical reservation, zero energy spent) */
  failHead(reason: string): QueueEntry | null {
    const head = this.committedPending.shift();
    if (!head) return null;
    head.state = 'Failed';
    head.failureReason = reason;
    return head;
  }

  pruneCompletedActive(): void {
    for (let i = this.activeEntries.length - 1; i >= 0; i--) {
      const s = this.activeEntries[i].state;
      if (s === 'Completed' || s === 'Failed' || s === 'Canceled') {
        this.activeEntries.splice(i, 1);
      }
    }
  }
}
