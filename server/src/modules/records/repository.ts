import type { DatabaseSync } from 'node:sqlite';
import type { Instance, PlannedInstance, RecordState } from '@wellloop/contracts/types';

export interface StoredRecord { revision: number; receivedAt: number; record: RecordState }
export function readRecord(connection: DatabaseSync, userId: string, generation: number, instanceId: string): StoredRecord | null {
  const row = connection.prepare(`SELECT * FROM records WHERE user_id = ? AND data_generation = ? AND instance_id = ?`)
    .get(userId, generation, instanceId);
  if (!row) return null;
  return { revision: Number(row.revision), receivedAt: Number(row.received_at), record: {
    status: row.status as RecordState['status'], reasonCode: row.reason_code as RecordState['reasonCode'],
    postponedTo: row.postponed_to as string | null, recordedAt: String(row.recorded_at),
  } };
}
export function mergeRecord(instance: PlannedInstance, stored: StoredRecord | null): Instance {
  return { ...instance, recordRevision: stored?.revision ?? 0, record: stored?.record ?? null };
}
