import { otherDetail } from '../reasons.ts';
import type { ReasonCode, RecordSyncRequest } from '@wellloop/contracts/types';
import { ApiError } from '../../lib/errors.ts';

export const reasonCodes: ReasonCode[] = ['time_conflict', 'too_tired', 'forgot', 'unsuitable', 'other'];
function invalid(field: string): never {
  throw new ApiError(400, 'VALIDATION_ERROR', '记录字段不合法，请检查输入', { field });
}
export function operationId(input: unknown, field = 'operationId'): string {
  if (typeof input !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input)) {
    return invalid(field);
  }
  return input.toLowerCase();
}
function revision(input: unknown, field: string): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0) return invalid(field);
  return input;
}
function timestamp(input: unknown, field: string): string {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(input)) return invalid(field);
  const milliseconds = Date.parse(input);
  if (!Number.isFinite(milliseconds)) return invalid(field);
  const result = new Date(milliseconds).toISOString();
  // Reject dates normalized by Date.parse, such as February 30 or 24:00.
  if (result.slice(0, 19) !== input.slice(0, 19)) return invalid(field);
  return result;
}
export function parseRecordSync(input: unknown): RecordSyncRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid('record');
  const body = input as Record<string, unknown>;
  const keys = ['operationId', 'instanceId', 'baseRevision', 'dataGeneration', 'status', 'reasonCode', 'postponedTo', 'recordedAt'];
  if (Object.keys(body).some(key => !keys.includes(key) && !(body.reasonCode === 'other' && ['note','topic'].includes(key))) || keys.some(key => !Object.hasOwn(body, key))) return invalid('record');
  if (typeof body.instanceId !== 'string' || !body.instanceId || body.instanceId.trim() !== body.instanceId) return invalid('instanceId');
  if (typeof body.status !== 'string' || !['completed', 'skipped', 'postponed'].includes(body.status)) return invalid('status');
  if (body.reasonCode !== null && (body.status !== 'skipped' || !reasonCodes.includes(body.reasonCode as ReasonCode))) return invalid('reasonCode');
  if ((body.status === 'postponed' && body.postponedTo === null) || (body.status !== 'postponed' && body.postponedTo !== null)) return invalid('postponedTo');
  return {
    ...otherDetail(body),
    operationId: operationId(body.operationId), instanceId: body.instanceId,
    baseRevision: revision(body.baseRevision, 'baseRevision'), dataGeneration: revision(body.dataGeneration, 'dataGeneration'),
    status: body.status as RecordSyncRequest['status'], reasonCode: body.reasonCode as ReasonCode | null,
    postponedTo: body.postponedTo === null ? null : timestamp(body.postponedTo, 'postponedTo'),
    recordedAt: timestamp(body.recordedAt, 'recordedAt'),
  };
}
