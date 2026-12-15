import type { DatabaseSync } from 'node:sqlite';
import type { ReasonCode, WeekStats } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';
import { dateStartUtc, localDate, parseDate, shiftDate, weekday } from '../../lib/local-time.ts';
import { readSettingsContext } from '../settings/service.ts';
import { missingPlanDependencies, queryValidInstances } from '../records/dependencies.ts';
import type { PlanDependencies } from '../records/dependencies.ts';
import { readRecord } from '../records/repository.ts';
import { reasonCodes } from '../records/validation.ts';
import { readEvidenceRevision } from './evidence.ts';

export function createStatsService(db: DatabaseSync, dependencies: PlanDependencies = missingPlanDependencies, now: () => number = Date.now) {
  return {
    getWeek(userId: string, requestedWeek?: unknown): WeekStats {
      if (requestedWeek !== undefined && weekday(parseDate(requestedWeek)) !== 1) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'weekStart 必须是本地周一日期');
      }
      return withTransaction(db, tx => {
        const context = readSettingsContext(tx, userId);
        if (!context.preferences) throw new ApiError(409, 'SETTINGS_REQUIRED', '请先保存时间偏好');
        const time = now();
        const timezone = context.preferences.timezone;
        const today = localDate(time, timezone);
        const weekStart = requestedWeek === undefined ? shiftDate(today, 1 - weekday(today)) : parseDate(requestedWeek);
        const instances = queryValidInstances(tx, dependencies, userId, {
          startAt: new Date(dateStartUtc(weekStart, timezone)).toISOString(),
          endAt: new Date(dateStartUtc(shiftDate(weekStart, 7), timezone)).toISOString(),
          dataGeneration: context.dataGeneration, serverTime: new Date(time).toISOString(),
        });
        let dueCount = 0, completedCount = 0, validRecordCount = 0;
        const reasons = new Map<ReasonCode, number>();
        for (const instance of instances) {
          const stored = readRecord(tx, userId, context.dataGeneration, instance.id);
          const valid = stored && stored.receivedAt <= time ? stored : null;
          if (Date.parse(instance.dueAt) <= time) {
            dueCount++;
            if (valid?.record.status === 'completed') completedCount++;
          }
          if (valid) {
            validRecordCount++;
            if (valid.record.status === 'skipped' && valid.record.reasonCode) {
              reasons.set(valid.record.reasonCode, (reasons.get(valid.record.reasonCode) ?? 0) + 1);
            }
          }
        }
        return { weekStart, timezone, dueCount, completedCount, completionRate: dueCount === 0 ? null : completedCount / dueCount,
          validRecordCount, reasonCounts: reasonCodes.filter(code => reasons.has(code)).map(reasonCode => ({ reasonCode, count: reasons.get(reasonCode)! })),
          evidenceRevision: readEvidenceRevision(tx, userId) };
      });
    },
  };
}
export type StatsService = ReturnType<typeof createStatsService>;
