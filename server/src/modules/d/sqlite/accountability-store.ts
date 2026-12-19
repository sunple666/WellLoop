import type { DatabaseSync } from 'node:sqlite';
import type {
  AccountabilityEvent,
  EventFeedback,
  EventTrigger,
} from '@wellloop/contracts/types';
import { withTransaction } from '../../../db/database.ts';
import type {
  AccountabilityCounters,
  AccountabilityStore,
} from '../events.ts';

type Row = Record<string, unknown>;

function toEvent(row: Row): AccountabilityEvent {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    goalId: String(row.goal_id),
    triggers: JSON.parse(String(row.triggers_json)) as EventTrigger[],
    status: row.status as AccountabilityEvent['status'],
    createdAt: String(row.created_at),
    deferredUntil: row.deferred_until === null ? null : String(row.deferred_until),
    promptedAt: row.prompted_at === null ? null : String(row.prompted_at),
    resolution: row.resolution === null
      ? null
      : (row.resolution as AccountabilityEvent['resolution']),
    reason: row.reason === null ? null : String(row.reason),
  };
}

export class SqliteAccountabilityStore implements AccountabilityStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  withTransaction<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    return withTransaction(this.db, () => fn());
  }

  getCounters(userId: string, goalId: string): AccountabilityCounters | undefined {
    const row = this.db
      .prepare('SELECT * FROM d_accountability_counters WHERE user_id = ? AND goal_id = ?')
      .get(userId, goalId) as Row | undefined;
    if (!row) return undefined;
    return {
      userId: String(row.user_id),
      goalId: String(row.goal_id),
      skipStreak: Number(row.skip_streak),
      rejectStreak: Number(row.reject_streak),
      lastActivityAt: row.last_activity_at === null ? null : String(row.last_activity_at),
      paused: Boolean(row.paused),
      pausedAt: row.paused_at === null ? null : String(row.paused_at),
    };
  }

  saveCounters(counters: AccountabilityCounters): void {
    this.db
      .prepare(
        `INSERT INTO d_accountability_counters
          (user_id, goal_id, skip_streak, reject_streak, last_activity_at, paused, paused_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, goal_id) DO UPDATE SET
           skip_streak = excluded.skip_streak,
           reject_streak = excluded.reject_streak,
           last_activity_at = excluded.last_activity_at,
           paused = excluded.paused,
           paused_at = excluded.paused_at`,
      )
      .run(
        counters.userId,
        counters.goalId,
        counters.skipStreak,
        counters.rejectStreak,
        counters.lastActivityAt,
        counters.paused ? 1 : 0,
        counters.pausedAt,
      );
  }

  getOpenEvent(userId: string, goalId: string): AccountabilityEvent | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM d_accountability_event
         WHERE user_id = ? AND goal_id = ? AND status <> 'resolved'
         ORDER BY created_at ASC, rowid ASC LIMIT 1`,
      )
      .get(userId, goalId) as Row | undefined;
    return row ? toEvent(row) : undefined;
  }

  getEvent(userId: string, eventId: string): AccountabilityEvent | undefined {
    const row = this.db
      .prepare('SELECT * FROM d_accountability_event WHERE user_id = ? AND id = ?')
      .get(userId, eventId) as Row | undefined;
    return row ? toEvent(row) : undefined;
  }

  saveEvent(event: AccountabilityEvent): void {
    this.db
      .prepare(
        `INSERT INTO d_accountability_event
          (id, user_id, goal_id, triggers_json, status, created_at, deferred_until,
           prompted_at, resolution, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           triggers_json = excluded.triggers_json,
           status = excluded.status,
           deferred_until = excluded.deferred_until,
           prompted_at = excluded.prompted_at,
           resolution = excluded.resolution,
           reason = excluded.reason`,
      )
      .run(
        event.id,
        event.userId,
        event.goalId,
        JSON.stringify(event.triggers),
        event.status,
        event.createdAt,
        event.deferredUntil,
        event.promptedAt,
        event.resolution,
        event.reason,
      );
  }

  listEvents(userId: string): AccountabilityEvent[] {
    return (
      this.db
        .prepare(
          'SELECT * FROM d_accountability_event WHERE user_id = ? ORDER BY created_at ASC, rowid ASC',
        )
        .all(userId) as Row[]
    ).map(toEvent);
  }

  saveFeedback(feedback: EventFeedback): void {
    this.db
      .prepare(
        `INSERT INTO d_accountability_feedback (event_id, user_id, kind, at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(feedback.eventId, feedback.userId, feedback.kind, feedback.at);
  }

  listFeedback(userId: string): EventFeedback[] {
    return (
      this.db
        .prepare(
          `SELECT event_id, user_id, kind, at FROM d_accountability_feedback
           WHERE user_id = ? ORDER BY at ASC, id ASC`,
        )
        .all(userId) as Row[]
    ).map((row) => ({
      eventId: String(row.event_id),
      userId: String(row.user_id),
      kind: row.kind as EventFeedback['kind'],
      at: String(row.at),
    }));
  }

  hasProcessedOperation(userId: string, operationId: string): boolean {
    return Boolean(
      this.db
        .prepare(
          'SELECT 1 FROM d_accountability_operation WHERE user_id = ? AND operation_id = ?',
        )
        .get(userId, operationId),
    );
  }

  markProcessedOperation(userId: string, operationId: string): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO d_accountability_operation (user_id, operation_id, processed_at)
         VALUES (?, ?, ?)`,
      )
      .run(userId, operationId, new Date().toISOString());
  }
}
