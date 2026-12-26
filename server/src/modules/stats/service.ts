import type { DatabaseSync } from 'node:sqlite';
import type { ReasonCode, WeekStats } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';
import {
  dateStartUtc,
  localDate,
  localSeconds,
  parseDate,
  shiftDate,
  weekday,
} from '../../lib/local-time.ts';
import { readSettingsContext } from '../settings/service.ts';
import { missingPlanDependencies, queryValidInstances } from '../records/dependencies.ts';
import type { PlanDependencies } from '../records/dependencies.ts';
import { readRecord } from '../records/repository.ts';
import { reasonCodes } from '../records/validation.ts';
import { readEvidenceRevision } from './evidence.ts';

export function createStatsService(
  db: DatabaseSync,
  dependencies: PlanDependencies = missingPlanDependencies,
  now: () => number = Date.now,
) {
  return {
    impact(userId: string, planId: string, version: number, changedAt: string) {
      return withTransaction(db, (tx) => {
        const context = readSettingsContext(tx, userId);
        const zone = context.preferences!.timezone;
        const time = now();
        const today = localDate(time, zone);
        const date = localDate(Date.parse(changedAt), zone);
        const prior = tx
          .prepare('SELECT created_at FROM d_plan WHERE user_id=? AND id=? AND version=?')
          .get(userId, planId, version - 1);
        let availableBefore = 0;
        let days = 0;
        for (let n = 1; n <= 7; n++) {
          if (!prior || dateStartUtc(shiftDate(date, -n), zone) < Date.parse(String(prior.created_at))) break;
          availableBefore = n;
          if (shiftDate(date, n) < today) days = n;
        }
        const period = (start: string, targetVersion: number) => {
          if (!days) return null;
          const end = shiftDate(start, days);
          const instances = queryValidInstances(tx, dependencies, userId, {
            startAt: new Date(dateStartUtc(start, zone)).toISOString(),
            endAt: new Date(dateStartUtc(end, zone)).toISOString(),
            dataGeneration: context.dataGeneration,
            serverTime: new Date(time).toISOString(),
          });
          const active = new Set<string>();
          let due = 0,
            completed = 0,
            skipped = 0;
          for (const instance of instances) {
            if (
              instance.planId !== planId ||
              instance.planVersion !== targetVersion ||
              Date.parse(instance.dueAt) > time
            )
              continue;
            due++;
            const record = readRecord(tx, userId, context.dataGeneration, instance.id);
            if (!record || record.receivedAt > time) continue;
            if (record.record.status === 'completed') {
              completed++;
              active.add(localDate(Date.parse(instance.scheduledAt), zone));
            } else if (record.record.status === 'skipped') skipped++;
          }
          return { start, end: shiftDate(end, -1), due, completed, skipped, activeDays: active.size };
        };
        return {
          date,
          days,
          availableBefore,
          before: period(shiftDate(date, -days), version - 1),
          after: period(shiftDate(date, 1), version),
        };
      });
    },
    getWeek(userId: string, requestedWeek?: unknown, detailed = false): WeekStats {
      if (requestedWeek !== undefined && weekday(parseDate(requestedWeek)) !== 1) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'weekStart 必须是本地周一日期');
      }
      return withTransaction(db, (tx) => {
        const context = readSettingsContext(tx, userId);
        if (!context.preferences) throw new ApiError(409, 'SETTINGS_REQUIRED', '请先保存时间偏好');
        const time = now();
        const timezone = context.preferences.timezone;
        const today = localDate(time, timezone);
        const weekStart =
          requestedWeek === undefined ? shiftDate(today, 1 - weekday(today)) : parseDate(requestedWeek);
        const instances = queryValidInstances(tx, dependencies, userId, {
          startAt: new Date(dateStartUtc(weekStart, timezone)).toISOString(),
          endAt: new Date(dateStartUtc(shiftDate(weekStart, 7), timezone)).toISOString(),
          dataGeneration: context.dataGeneration,
          serverTime: new Date(time).toISOString(),
        });
        let dueCount = 0,
          completedCount = 0,
          validRecordCount = 0;
        const daily = Array.from({ length: 7 }, (_, i) => ({
          date: shiftDate(weekStart, i),
          due: 0,
          completed: 0,
          skipped: 0,
        }));
        const periods = ['上午', '下午', '晚上'].map((period) => ({ period, due: 0, completed: 0 }));
        const actions = new Map<
          string,
          { actionId: string; title: string; due: number; completed: number }
        >();
        const reasons = new Map<ReasonCode, number>();
        for (const instance of instances) {
          const stored = readRecord(tx, userId, context.dataGeneration, instance.id);
          const valid = stored && stored.receivedAt <= time ? stored : null;
          if (Date.parse(instance.dueAt) <= time) {
            if (detailed) {
              const scheduled = Date.parse(instance.scheduledAt);
              const day = daily[weekday(localDate(scheduled, timezone)) - 1]!;
              const hour = localSeconds(scheduled, timezone) / 3600;
              const period = periods[hour < 12 ? 0 : hour < 18 ? 1 : 2]!;
              const { actionId, title } = instance.action;
              const action = actions.get(actionId) ?? { actionId, title, due: 0, completed: 0 };
              actions.set(actionId, action);
              for (const bucket of [day, period, action]) {
                bucket.due++;
                if (valid?.record.status === 'completed') bucket.completed++;
              }
              if (valid?.record.status === 'skipped') day.skipped++;
            }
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
        let longestStreak = 0,
          run = 0;
        for (const day of daily) {
          run = day.completed > 0 ? run + 1 : 0;
          longestStreak = Math.max(run, longestStreak);
        }
        return {
          ...(detailed && {
            breakdown: { today, daily, periods, longestStreak, actions: [...actions.values()] },
          }),
          weekStart,
          timezone,
          dueCount,
          completedCount,
          completionRate: dueCount === 0 ? null : completedCount / dueCount,
          validRecordCount,
          reasonCounts: reasonCodes
            .filter((code) => reasons.has(code))
            .map((reasonCode) => ({ reasonCode, count: reasons.get(reasonCode)! })),
          evidenceRevision: readEvidenceRevision(tx, userId),
        };
      });
    },
  };
}
export type StatsService = ReturnType<typeof createStatsService>;
