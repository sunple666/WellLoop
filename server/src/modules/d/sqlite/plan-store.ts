import type { DatabaseSync } from 'node:sqlite';
import type { ChangeView, Plan, PlanTemplate, UndoWindow } from '@wellloop/contracts/types';
import { withTransaction } from '../../../db/database.ts';
import type {
  AuditRecord,
  DecisionRecord,
  PlanStore,
  RequestRecord,
  StoredDraft,
  StoredPlan,
} from '../plans/store.ts';

type Row = Record<string, unknown>;

function parseTemplates(value: unknown): PlanTemplate[] {
  return JSON.parse(String(value)) as PlanTemplate[];
}

function toPlan(row: Row): StoredPlan {
  return {
    id: String(row.id),
    version: Number(row.version),
    status: row.status as Plan['status'],
    goalId: String(row.goal_id),
    timezone: String(row.timezone),
    templates: parseTemplates(row.templates_json),
    userId: String(row.user_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toDraft(row: Row): StoredDraft {
  return {
    id: String(row.id),
    status: row.status as StoredDraft['status'],
    source: row.source as StoredDraft['source'],
    goalId: String(row.goal_id),
    goalRevision: Number(row.goal_revision),
    preferencesRevision: Number(row.preferences_revision),
    evidenceRevision: Number(row.evidence_revision),
    basePlanVersion: Number(row.base_plan_version),
    dataGeneration: Number(row.data_generation),
    expiresAt: String(row.expires_at),
    templates: parseTemplates(row.templates_json),
    userId: String(row.user_id),
    committedPlanId: row.committed_plan_id === null ? null : String(row.committed_plan_id),
  };
}

function toChange(row: Row): ChangeView {
  return {
    changeId: String(row.change_id),
    planId: String(row.plan_id),
    planVersion: Number(row.plan_version),
    risk: row.risk as ChangeView['risk'],
    undoDeadline: row.undo_deadline === null ? null : String(row.undo_deadline),
    before: parseTemplates(row.before_json),
    after: parseTemplates(row.after_json),
    ...(row.source === undefined || row.source === null
      ? {}
      : { source: row.source as ChangeView['source'] }),
    ...(row.reason === undefined || row.reason === null ? {} : { reason: String(row.reason) }),
    ...(row.created_at === undefined || row.created_at === null
      ? {}
      : { createdAt: String(row.created_at) }),
  };
}

function toWindow(row: Row): UndoWindow {
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    changeId: String(row.change_id),
    beforeVersion: Number(row.before_version),
    afterVersion: Number(row.after_version),
    deadline: String(row.deadline),
    status: row.status as UndoWindow['status'],
  };
}

export class SqlitePlanStore implements PlanStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.db = db;
    this.now = now;
  }

  withTransaction<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    return withTransaction(this.db, () => fn());
  }

  saveDraft(draft: StoredDraft): void {
    this.db
      .prepare(
        `INSERT INTO d_plan_draft
          (id, user_id, status, source, goal_id, goal_revision, preferences_revision,
           evidence_revision, base_plan_version, data_generation, expires_at,
           templates_json, committed_plan_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           templates_json = excluded.templates_json,
           committed_plan_id = excluded.committed_plan_id`,
      )
      .run(
        draft.id,
        draft.userId,
        draft.status,
        draft.source,
        draft.goalId,
        draft.goalRevision,
        draft.preferencesRevision,
        draft.evidenceRevision,
        draft.basePlanVersion,
        draft.dataGeneration,
        draft.expiresAt,
        JSON.stringify(draft.templates),
        draft.committedPlanId,
        new Date(this.now()).toISOString(),
      );
  }

  getDraft(userId: string, draftId: string): StoredDraft | undefined {
    const row = this.db
      .prepare('SELECT * FROM d_plan_draft WHERE id = ? AND user_id = ?')
      .get(draftId, userId) as Row | undefined;
    return row ? toDraft(row) : undefined;
  }

  savePlan(plan: StoredPlan): void {
    this.db
      .prepare(
        `INSERT INTO d_plan
          (user_id, id, version, status, goal_id, timezone, templates_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, id, version) DO UPDATE SET
           status = excluded.status,
           goal_id = excluded.goal_id,
           timezone = excluded.timezone,
           templates_json = excluded.templates_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        plan.userId,
        plan.id,
        plan.version,
        plan.status,
        plan.goalId,
        plan.timezone,
        JSON.stringify(plan.templates),
        plan.createdAt,
        plan.updatedAt,
      );
  }

  getPlan(userId: string, planId: string, version?: number): StoredPlan | undefined {
    const row = version === undefined
      ? this.db
          .prepare(
            `SELECT * FROM d_plan WHERE user_id = ? AND id = ?
             ORDER BY version DESC LIMIT 1`,
          )
          .get(userId, planId)
      : this.db
          .prepare('SELECT * FROM d_plan WHERE user_id = ? AND id = ? AND version = ?')
          .get(userId, planId, version);
    return row ? toPlan(row as Row) : undefined;
  }

  getCurrentPlan(userId: string): StoredPlan | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM d_plan WHERE user_id = ?
         ORDER BY updated_at DESC, version DESC LIMIT 1`,
      )
      .get(userId);
    return row ? toPlan(row as Row) : undefined;
  }

  getRequest(userId: string, requestId: string): RequestRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM d_plan_request WHERE user_id = ? AND request_id = ?')
      .get(userId, requestId) as Row | undefined;
    if (!row) return undefined;
    return {
      userId: String(row.user_id),
      requestId: String(row.request_id),
      kind: row.kind as RequestRecord['kind'],
      payloadHash: String(row.payload_hash),
      result: JSON.parse(String(row.result_json)),
      createdAt: String(row.created_at),
    };
  }

  saveRequest(record: RequestRecord): void {
    this.db
      .prepare(
        `INSERT INTO d_plan_request
          (user_id, request_id, kind, payload_hash, result_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, request_id) DO UPDATE SET
           kind = excluded.kind,
           payload_hash = excluded.payload_hash,
           result_json = excluded.result_json`,
      )
      .run(
        record.userId,
        record.requestId,
        record.kind,
        record.payloadHash,
        JSON.stringify(record.result),
        record.createdAt,
      );
  }

  saveDecision(record: DecisionRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO d_plan_decision
          (id, user_id, plan_id, plan_version, decision, reason, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.userId,
        record.planId,
        record.planVersion,
        record.decision,
        record.reason,
        record.at,
      );
  }

  saveAudit(record: AuditRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO d_plan_audit
          (id, user_id, action, plan_id, plan_version, detail_json, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.userId,
        record.action,
        record.planId,
        record.planVersion,
        JSON.stringify(record.detail),
        record.at,
      );
  }

  listAudits(userId: string): AuditRecord[] {
    return (
      this.db
        .prepare('SELECT * FROM d_plan_audit WHERE user_id = ? ORDER BY at ASC, rowid ASC')
        .all(userId) as Row[]
    ).map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      action: String(row.action),
      planId: row.plan_id === null ? null : String(row.plan_id),
      planVersion: row.plan_version === null ? null : Number(row.plan_version),
      detail: JSON.parse(String(row.detail_json)) as Record<string, unknown>,
      at: String(row.at),
    }));
  }

  saveChange(userId: string, change: ChangeView): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO d_plan_change
          (user_id, change_id, plan_id, plan_version, risk, undo_deadline, before_json, after_json,
           source, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        change.changeId,
        change.planId,
        change.planVersion,
        change.risk,
        change.undoDeadline,
        JSON.stringify(change.before),
        JSON.stringify(change.after),
        change.source ?? 'rule_template',
        change.reason ?? '',
        change.createdAt ?? '',
      );
  }

  getChange(userId: string, changeId: string): ChangeView | undefined {
    const row = this.db
      .prepare('SELECT * FROM d_plan_change WHERE user_id = ? AND change_id = ?')
      .get(userId, changeId) as Row | undefined;
    return row ? toChange(row) : undefined;
  }

  saveUndoWindow(userId: string, window: UndoWindow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO d_plan_undo_window
          (user_id, id, plan_id, change_id, before_version, after_version, deadline, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        window.id,
        window.planId,
        window.changeId,
        window.beforeVersion,
        window.afterVersion,
        window.deadline,
        window.status,
      );
  }

  getUndoWindow(userId: string, windowId: string): UndoWindow | undefined {
    const row = this.db
      .prepare('SELECT * FROM d_plan_undo_window WHERE user_id = ? AND id = ?')
      .get(userId, windowId) as Row | undefined;
    return row ? toWindow(row) : undefined;
  }

  getOpenUndoWindow(userId: string, planId: string): UndoWindow | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM d_plan_undo_window
         WHERE user_id = ? AND plan_id = ? AND status = 'open'
         ORDER BY deadline ASC LIMIT 1`,
      )
      .get(userId, planId) as Row | undefined;
    return row ? toWindow(row) : undefined;
  }
}
