import type { DatabaseSync } from 'node:sqlite';
import { ApiError } from '../../lib/errors.ts';
import type { EvidenceInvalidation, EvidenceStamp } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { readSettingsContext } from '../settings/service.ts';
import { operationId } from '../records/validation.ts';

export function readEvidenceRevision(connection: DatabaseSync, userId: string): number {
  const row = connection.prepare(`SELECT COALESCE(e.revision, 0) AS revision FROM users u
    LEFT JOIN evidence_revisions e ON e.user_id = u.id AND e.data_generation = u.data_generation WHERE u.id = ?`).get(userId);
  if (!row) throw new ApiError(401, 'UNAUTHENTICATED', '请重新登录');
  return Number(row.revision);
}
/** D must call this within its plan/summary write transaction, using the same connection. */
export function bumpEvidenceRevision(connection: DatabaseSync, userId: string): number {
  if (!connection.isTransaction) throw new Error('Evidence updates require the caller transaction');
  const user = connection.prepare('SELECT data_generation FROM users WHERE id = ?').get(userId);
  if (!user) throw new ApiError(401, 'UNAUTHENTICATED', '请重新登录');
  const result = connection.prepare(`INSERT INTO evidence_revisions (user_id, data_generation, revision) VALUES (?, ?, 1)
    ON CONFLICT(user_id, data_generation) DO UPDATE SET revision = revision + 1 RETURNING revision`).get(userId, user.data_generation);
  return Number(result!.revision);
}

export function captureEvidenceStamp(connection: DatabaseSync, userId: string): EvidenceStamp {
  const read = () => {
    const context = readSettingsContext(connection, userId);
    return { dataGeneration: context.dataGeneration, goalRevision: context.goal?.revision ?? 0,
      preferencesRevision: context.preferences?.revision ?? 0, evidenceRevision: readEvidenceRevision(connection, userId) };
  };
  return connection.isTransaction ? read() : withTransaction(connection, read);
}
export function assertEvidenceCurrent(connection: DatabaseSync, userId: string, expected: EvidenceStamp): void {
  const current = captureEvidenceStamp(connection, userId);
  if (expected.dataGeneration !== current.dataGeneration) {
    throw new ApiError(409, 'DATA_GENERATION_MISMATCH', '数据已清除，请刷新', { dataGeneration: current.dataGeneration });
  }
  if (expected.goalRevision !== current.goalRevision || expected.preferencesRevision !== current.preferencesRevision ||
      expected.evidenceRevision !== current.evidenceRevision) {
    throw new ApiError(409, 'EVIDENCE_STALE', '证据已更新，请重新读取', { currentEvidence: current });
  }
}
export function invalidateEvidence(connection: DatabaseSync, userId: string, input: EvidenceInvalidation): number {
  if (!connection.isTransaction) throw new Error('Evidence invalidation requires the caller transaction');
  if (!input || !['plan_changed', 'barrier_corrected'].includes(input.cause) || !Number.isSafeInteger(input.dataGeneration) || input.dataGeneration < 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', '证据失效参数不合法');
  }
  const changeId = operationId(input.changeId, 'changeId');
  const current = captureEvidenceStamp(connection, userId);
  if (input.dataGeneration !== current.dataGeneration) {
    throw new ApiError(409, 'DATA_GENERATION_MISMATCH', '数据已清除，请刷新', { dataGeneration: current.dataGeneration });
  }
  const previous = connection.prepare(`SELECT cause, evidence_revision FROM evidence_invalidations
    WHERE user_id = ? AND data_generation = ? AND change_id = ?`).get(userId, input.dataGeneration, changeId);
  if (previous) {
    if (previous.cause !== input.cause) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '变更编号已用于其他内容');
    return Number(previous.evidence_revision);
  }
  const revision = bumpEvidenceRevision(connection, userId);
  connection.prepare('INSERT INTO evidence_invalidations VALUES (?, ?, ?, ?, ?)')
    .run(userId, input.dataGeneration, changeId, input.cause, revision);
  return revision;
}
