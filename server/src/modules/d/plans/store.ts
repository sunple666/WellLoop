import type {
  ChangeView,
  DecisionKind,
  Draft,
  Instance,
  Plan,
  UndoWindow,
} from '@wellloop/contracts/types';

export interface StoredDraft extends Draft {
  userId: string;
  committedPlanId: string | null;
}

export interface StoredPlan extends Plan {
  userId: string;
  createdAt: string;
  updatedAt: string;
}

export interface RequestRecord {
  userId: string;
  requestId: string;
  kind: 'commit_plan' | 'decide_plan' | 'change_plan' | 'undo_plan';
  payloadHash: string;
  result: unknown;
  createdAt: string;
}

export interface DecisionRecord {
  id: string;
  userId: string;
  planId: string;
  planVersion: number;
  decision: DecisionKind;
  reason: string | null;
  at: string;
}

export interface AuditRecord {
  id: string;
  userId: string;
  action: string;
  planId: string | null;
  planVersion: number | null;
  detail: Record<string, unknown>;
  at: string;
}

/**
 * D-owned persistence boundary. C can provide a SQLite implementation and wrap
 * commit/decision writes in withTransaction; tests use InMemoryPlanStore.
 */
export interface PlanStore {
  withTransaction<T>(fn: () => T): T;
  saveDraft(draft: StoredDraft): void;
  getDraft(userId: string, draftId: string): StoredDraft | undefined;
  savePlan(plan: StoredPlan): void;
  getPlan(userId: string, planId: string, version?: number): StoredPlan | undefined;
  getCurrentPlan(userId: string): StoredPlan | undefined;
  getRequest(userId: string, requestId: string): RequestRecord | undefined;
  saveRequest(record: RequestRecord): void;
  saveDecision(record: DecisionRecord): void;
  saveAudit(record: AuditRecord): void;
  listAudits(userId: string): AuditRecord[];
  saveChange(userId: string, change: ChangeView): void;
  getChange(userId: string, changeId: string): ChangeView | undefined;
  saveUndoWindow(userId: string, window: UndoWindow): void;
  getUndoWindow(userId: string, windowId: string): UndoWindow | undefined;
  getOpenUndoWindow(userId: string, planId: string): UndoWindow | undefined;
}

export class InMemoryPlanStore implements PlanStore {
  private readonly drafts = new Map<string, StoredDraft>();
  private readonly plans = new Map<string, StoredPlan>();
  private readonly current = new Map<string, string>();
  private readonly requests = new Map<string, RequestRecord>();
  private readonly decisions = new Map<string, DecisionRecord>();
  private readonly audits: AuditRecord[] = [];
  private readonly changes = new Map<string, ChangeView>();
  private readonly undoWindows = new Map<string, UndoWindow>();

  withTransaction<T>(fn: () => T): T {
    return fn();
  }

  saveDraft(draft: StoredDraft): void {
    this.drafts.set(key(draft.userId, draft.id), clone(draft));
  }

  getDraft(userId: string, draftId: string): StoredDraft | undefined {
    const value = this.drafts.get(key(userId, draftId));
    return value ? clone(value) : undefined;
  }

  savePlan(plan: StoredPlan): void {
    this.plans.set(versionKey(plan.userId, plan.id, plan.version), clone(plan));
    // Every save is a newly committed version and therefore the current plan.
    this.current.set(plan.userId, plan.id);
  }

  getPlan(userId: string, planId: string, version?: number): StoredPlan | undefined {
    if (version !== undefined) {
      const value = this.plans.get(versionKey(userId, planId, version));
      return value ? clone(value) : undefined;
    }
    let latest: StoredPlan | undefined;
    for (const plan of this.plans.values()) {
      if (plan.userId !== userId || plan.id !== planId) continue;
      if (!latest || plan.version > latest.version) latest = plan;
    }
    return latest ? clone(latest) : undefined;
  }

  getCurrentPlan(userId: string): StoredPlan | undefined {
    const id = this.current.get(userId);
    return id ? this.getPlan(userId, id) : undefined;
  }

  getRequest(userId: string, requestId: string): RequestRecord | undefined {
    const value = this.requests.get(key(userId, requestId));
    return value ? clone(value) : undefined;
  }

  saveRequest(record: RequestRecord): void {
    this.requests.set(key(record.userId, record.requestId), clone(record));
  }

  saveDecision(record: DecisionRecord): void {
    this.decisions.set(record.id, clone(record));
  }

  saveAudit(record: AuditRecord): void {
    this.audits.push(clone(record));
  }

  listAudits(userId: string): AuditRecord[] {
    return this.audits.filter((a) => a.userId === userId).map(clone);
  }

  saveChange(userId: string, change: ChangeView): void {
    this.changes.set(key(userId, change.changeId), clone(change));
  }

  getChange(userId: string, changeId: string): ChangeView | undefined {
    const value = this.changes.get(key(userId, changeId));
    return value ? clone(value) : undefined;
  }

  saveUndoWindow(userId: string, window: UndoWindow): void {
    this.undoWindows.set(key(userId, window.id), clone(window));
  }

  getUndoWindow(userId: string, windowId: string): UndoWindow | undefined {
    const value = this.undoWindows.get(key(userId, windowId));
    return value ? clone(value) : undefined;
  }

  getOpenUndoWindow(userId: string, planId: string): UndoWindow | undefined {
    const value = [...this.undoWindows.entries()]
      .filter(([entryKey]) => entryKey.startsWith(`${userId}:`))
      .map(([, window]) => window)
      .find((window) => window.planId === planId && window.status === 'open');
    return value ? clone(value) : undefined;
  }
}

function key(userId: string, id: string): string {
  return `${userId}:${id}`;
}

function versionKey(userId: string, planId: string, version: number): string {
  return `${userId}:${planId}:v${version}`;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
