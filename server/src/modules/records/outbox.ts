import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { EventDrainResult, RecordChangedEvent } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';

export interface RecordEventConsumer {
  // Only synchronous writes on this connection. Persist D tasks before scheduling a model.
  consume(connection: DatabaseSync, event: RecordChangedEvent): void;
}
export function enqueueRecordChange(connection: DatabaseSync, fields: Omit<RecordChangedEvent, 'id' | 'type'>): string {
  if (!connection.isTransaction) throw new Error('Outbox writes require the caller transaction');
  const event: RecordChangedEvent = { id: randomUUID(), type: 'record.changed', ...fields };
  const time = Date.parse(event.receivedAt);
  connection.prepare(`INSERT INTO record_outbox
    (event_id, user_id, data_generation, operation_id, payload_json, next_attempt_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(event.id, event.userId, event.dataGeneration, event.operationId, JSON.stringify(event), time, time);
  return event.id;
}
export function createRecordEventDispatcher(db: DatabaseSync, consumer?: RecordEventConsumer, now: () => number = Date.now) {
  return {
    hasConsumer: consumer !== undefined,
    drain(limit = 50): EventDrainResult {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Event batch size must be 1–100');
      if (!consumer) throw new ApiError(503, 'EVENT_CONSUMER_UNAVAILABLE', '记录事件消费者尚未接入');
      const result: EventDrainResult = { delivered: 0, retried: 0, cancelled: 0 };
      for (let index = 0; index < limit; index++) {
        let eventId: string | undefined;
        try {
          const outcome = withTransaction(db, tx => {
            const row = tx.prepare(`SELECT o.*, u.data_generation AS current_generation FROM record_outbox o
              JOIN users u ON u.id = o.user_id WHERE o.state = 'pending' AND
              (o.data_generation != u.data_generation OR (o.next_attempt_at <= ? AND NOT EXISTS (
                SELECT 1 FROM record_outbox earlier WHERE earlier.user_id = o.user_id
                AND earlier.data_generation = o.data_generation AND earlier.state = 'pending' AND earlier.sequence < o.sequence)))
              ORDER BY o.sequence LIMIT 1`).get(now());
            if (!row) return 'empty';
            eventId = String(row.event_id);
            if (row.data_generation !== row.current_generation) {
              tx.prepare("UPDATE record_outbox SET state = 'cancelled' WHERE event_id = ?").run(eventId);
              return 'cancelled';
            }
            if (!tx.prepare('SELECT event_id FROM record_event_receipts WHERE event_id = ?').get(eventId)) {
              if (consumer.consume.constructor.name === 'AsyncFunction') throw new Error('Event consumer must be synchronous');
              const returned: unknown = consumer.consume(tx, JSON.parse(String(row.payload_json)) as RecordChangedEvent);
              if (returned && typeof (returned as { then?: unknown }).then === 'function') {
                // Prevent a rejected accidental Promise from escaping as an unhandled rejection.
                void Promise.resolve(returned).catch(() => {});
                throw new Error('Event consumer must be synchronous');
              }
              tx.prepare('INSERT INTO record_event_receipts VALUES (?, ?)').run(eventId, now());
            }
            tx.prepare(`UPDATE record_outbox SET state = 'delivered', attempts = attempts + 1,
              delivered_at = ?, last_error_code = NULL WHERE event_id = ?`).run(now(), eventId);
            return 'delivered';
          });
          if (outcome === 'empty') break;
          result[outcome]++;
        } catch (error) {
          if (!eventId) throw error; // A database failure before selecting work is not a consumer retry.
          const outcome = withTransaction(db, tx => {
            const row = tx.prepare(`SELECT o.attempts, o.data_generation, u.data_generation AS current_generation
              FROM record_outbox o JOIN users u ON u.id = o.user_id WHERE o.event_id = ? AND o.state = 'pending'`).get(eventId!);
            if (!row) return 'none';
            if (row.data_generation !== row.current_generation) {
              tx.prepare("UPDATE record_outbox SET state = 'cancelled' WHERE event_id = ?").run(eventId!);
              return 'cancelled';
            }
            const delay = Math.min(300000, 1000 * 2 ** Math.min(9, Number(row.attempts)));
            tx.prepare(`UPDATE record_outbox SET attempts = attempts + 1, next_attempt_at = ?, last_error_code = 'CONSUMER_FAILED'
              WHERE event_id = ?`).run(now() + delay, eventId!);
            return 'retried';
          });
          if (outcome !== 'none') result[outcome]++;
        }
      }
      return result;
    },
  };
}
export type RecordEventDispatcher = ReturnType<typeof createRecordEventDispatcher>;

export function startRecordEventWorker(dispatcher: RecordEventDispatcher, intervalMs = 1000): () => void {
  if (!dispatcher.hasConsumer) throw new ApiError(503, 'EVENT_CONSUMER_UNAVAILABLE', '记录事件消费者尚未接入');
  if (!Number.isInteger(intervalMs) || intervalMs < 10 || intervalMs > 60000) throw new Error('Event interval must be 10–60000 ms');
  const timer = setInterval(() => {
    try { dispatcher.drain(); } catch { console.error('Record event worker failed'); }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
