import { saveReason } from '../reasons.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { PlannedInstance, Preferences, RecordSyncResult, TodayResult } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';
import { dateStartUtc, localDate, localSeconds, parseDate, shiftDate, weekday } from '../../lib/local-time.ts';
import { readSettingsContext } from '../settings/service.ts';
import { bumpEvidenceRevision } from '../stats/evidence.ts';
import { missingPlanDependencies, planDependencyUnavailable, queryValidInstances } from './dependencies.ts';
import type { PlanDependencies } from './dependencies.ts';
import { mergeRecord, readRecord } from './repository.ts';
import { operationId, parseRecordSync } from './validation.ts';
import { enqueueRecordChange } from './outbox.ts';

function validatePostpone(instance: PlannedInstance, target: string, preferences: Preferences, serverTime: number) {
  const start = Date.parse(target);
  const end = start + instance.action.durationMinutes * 60000;
  const date = localDate(start, preferences.timezone);
  const clockStart = localSeconds(start, preferences.timezone);
  const clockEnd = localSeconds(end, preferences.timezone);
  const seconds = (value: string) => Number(value.slice(0, 2)) * 3600 + Number(value.slice(3)) * 60;
  const fitsSlot = (slot: Preferences['availableSlots'][number]) => {
    if (!slot.weekdays.includes(weekday(date)) || clockStart < seconds(slot.start) || clockEnd > seconds(slot.end)) return false;
    // Across a DST fallback the end clock can precede the start clock. Check the
    // covered local minutes as well, so an unavailable repeated hour is not skipped.
    for (let instant = start; instant < end; instant = (Math.floor(instant / 60000) + 1) * 60000) {
      const clock = localSeconds(instant, preferences.timezone);
      if (localDate(instant, preferences.timezone) !== date || clock < seconds(slot.start) || clock >= seconds(slot.end)) return false;
    }
    return true;
  };
  if (start <= serverTime || !Number.isSafeInteger(instance.action.durationMinutes) || instance.action.durationMinutes <= 0 ||
      date !== localDate(Date.parse(instance.scheduledAt), preferences.timezone) || date !== localDate(end, preferences.timezone) ||
      !preferences.availableSlots.some(fitsSlot)) {
    throw new ApiError(400, 'VALIDATION_ERROR', '推迟时间须在同一本地日的未来可用时段内', { field: 'postponedTo' });
  }
}
export function createRecordService(db: DatabaseSync, dependencies: PlanDependencies = missingPlanDependencies, now: () => number = Date.now) {
  return {
    getToday(userId: string, requestedDate?: unknown): TodayResult {
      if (requestedDate !== undefined) parseDate(requestedDate);
      return withTransaction(db, tx => {
        const context = readSettingsContext(tx, userId);
        if (!context.preferences) throw new ApiError(409, 'SETTINGS_REQUIRED', '请先保存时间偏好');
        const timezone = context.preferences.timezone;
        const time = now();
        const today = localDate(time, timezone);
        const date = requestedDate === undefined ? today : parseDate(requestedDate);
        if (date < today || date > shiftDate(today, 6)) throw new ApiError(400, 'DATE_OUT_OF_RANGE', '仅可查询今天起七个本地日');
        const serverTime = new Date(time).toISOString();
        const plan = dependencies.getCurrentPlan(tx, userId, context.dataGeneration);
        if (plan !== null && (!plan || !['active', 'paused'].includes(plan.status))) return planDependencyUnavailable('getCurrentPlan');
        const instances = plan === null ? [] : queryValidInstances(tx, dependencies, userId, {
          startAt: new Date(dateStartUtc(date, timezone)).toISOString(),
          endAt: new Date(dateStartUtc(shiftDate(date, 1), timezone)).toISOString(),
          dataGeneration: context.dataGeneration, serverTime,
        }).map(instance => mergeRecord(instance, readRecord(tx, userId, context.dataGeneration, instance.id)));
        return { date, timezone, serverTime, dataGeneration: context.dataGeneration, plan, instances };
      });
    },
    sync(userId: string, input: unknown): RecordSyncResult {
      const body = parseRecordSync(input);
      const payload = JSON.stringify(body);
      return withTransaction(db, tx => {
        const context = readSettingsContext(tx, userId);
        if (body.dataGeneration !== context.dataGeneration) {
          throw new ApiError(409, 'DATA_GENERATION_MISMATCH', '数据已清除，请刷新本地数据', { dataGeneration: context.dataGeneration });
        }
        const previous = tx.prepare(`SELECT payload_json, result_json FROM record_operations
          WHERE user_id = ? AND data_generation = ? AND operation_id = ?`).get(userId, context.dataGeneration, body.operationId);
        if (previous) {
          if (previous.payload_json !== payload) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '操作编号已用于其他内容');
          return JSON.parse(String(previous.result_json)) as RecordSyncResult;
        }
        let snapshot = dependencies.getInstance(tx, userId, body.instanceId);
        if (!snapshot || snapshot.ownerUserId !== userId) throw new ApiError(404, 'NOT_FOUND', '资源不存在');
        if (snapshot.instance.id !== body.instanceId) return planDependencyUnavailable('getInstance');
        if (snapshot.retired || snapshot.dataGeneration !== context.dataGeneration) {
          throw new ApiError(409, 'INSTANCE_RETIRED', '行动实例已失效，请刷新计划');
        }
        const stored = readRecord(tx, userId, context.dataGeneration, body.instanceId);
        const currentInstance = mergeRecord(snapshot.instance, stored);
        if (body.baseRevision !== currentInstance.recordRevision) {
          throw new ApiError(409, 'REVISION_CONFLICT', '记录已更新，请确认', { currentInstance });
        }
        if (stored && stored.record.status !== 'postponed') {
          throw new ApiError(409, 'RECORD_FINALIZED', '记录已完成或跳过，当前阶段不支持更正', { currentInstance });
        }
        const time = now();
        if (body.status === 'postponed') {
          if (!context.preferences) throw new ApiError(409, 'SETTINGS_REQUIRED', '请先保存时间偏好');
          const originalTime = Date.parse(body.recordedAt);
          if (originalTime > time || Date.parse(body.postponedTo!) <= originalTime) {
            throw new ApiError(400, 'VALIDATION_ERROR', '推迟的原操作时刻不合法', { field: 'recordedAt' });
          }
          validatePostpone(snapshot.instance, body.postponedTo!, context.preferences, originalTime);
          if (Date.parse(body.postponedTo!) <= time) {
            throw new ApiError(409, 'POSTPONE_EXPIRED', '离线推迟时间已过，请确认当前状态', { currentInstance, serverTime: new Date(time).toISOString() });
          }
          // A D repository may reuse/mutate its snapshot object. Preserve the
          // original identity before invoking it so the return checks remain meaningful.
          const original = structuredClone(snapshot.instance);
          snapshot = dependencies.validateAndPostpone(tx, userId, {
            instanceId: body.instanceId, postponedTo: body.postponedTo!, serverTime: new Date(time).toISOString(),
            dataGeneration: context.dataGeneration, preferences: context.preferences,
            recordedAt: body.recordedAt, originalScheduledAt: original.scheduledAt, originalDueAt: original.dueAt,
          });
          if (!snapshot || snapshot.ownerUserId !== userId || snapshot.dataGeneration !== context.dataGeneration || snapshot.retired ||
              snapshot.instance.id !== original.id || snapshot.instance.planId !== original.planId ||
              snapshot.instance.planVersion !== original.planVersion ||
              snapshot.instance.action.actionId !== original.action.actionId ||
              snapshot.instance.action.actionVersion !== original.action.actionVersion ||
              snapshot.instance.action.durationMinutes !== original.action.durationMinutes ||
              Date.parse(snapshot.instance.scheduledAt) !== Date.parse(body.postponedTo!) ||
              Date.parse(snapshot.instance.dueAt) !== Date.parse(body.postponedTo!) + original.action.durationMinutes * 60000) {
            return planDependencyUnavailable('validateAndPostpone');
          }
        }
        if (body.reasonCode && context.goal) {
          saveReason(tx,userId,context.dataGeneration,context.goal.id,'skip',body.reasonCode,time,body.note,body.topic);
        }
        const revision = currentInstance.recordRevision + 1;
        tx.prepare(`INSERT INTO records (user_id, data_generation, instance_id, revision, status, reason_code, postponed_to, recorded_at, received_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, data_generation, instance_id) DO UPDATE SET
          revision = excluded.revision, status = excluded.status, reason_code = excluded.reason_code,
          postponed_to = excluded.postponed_to, recorded_at = excluded.recorded_at, received_at = excluded.received_at`)
          .run(userId, context.dataGeneration, body.instanceId, revision, body.status, body.reasonCode, body.postponedTo, body.recordedAt, time);
        const record = { status: body.status, reasonCode: body.reasonCode, postponedTo: body.postponedTo, recordedAt: body.recordedAt };
        const result: RecordSyncResult = { operationId: body.operationId, dataGeneration: context.dataGeneration,
          evidenceRevision: bumpEvidenceRevision(tx, userId), instance: { ...snapshot.instance, recordRevision: revision, record } };
        tx.prepare(`INSERT INTO record_operations (user_id, data_generation, operation_id, payload_json, result_json, received_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(userId, context.dataGeneration, body.operationId, payload, JSON.stringify(result), time);
        enqueueRecordChange(tx, { userId, dataGeneration: context.dataGeneration, operationId: body.operationId,
          instanceId: body.instanceId, recordRevision: revision, evidenceRevision: result.evidenceRevision,
          previousStatus: stored?.record.status ?? null, record, receivedAt: new Date(time).toISOString() });
        return result;
      });
    },
    getOperation(userId: string, id: unknown): RecordSyncResult {
      const key = operationId(id);
      // Generation and operation lookup share one snapshot, including when clear is concurrent.
      const row = db.prepare(`SELECT o.result_json FROM users u JOIN record_operations o
        ON o.user_id = u.id AND o.data_generation = u.data_generation WHERE u.id = ? AND o.operation_id = ?`).get(userId, key);
      if (!row) throw new ApiError(404, 'OPERATION_NOT_FOUND', '操作结果不存在，请重发原编号和原载荷');
      return JSON.parse(String(row.result_json)) as RecordSyncResult;
    },
  };
}
export type RecordService = ReturnType<typeof createRecordService>;
