import type { DatabaseSync } from 'node:sqlite';
import type { ActionRef, Plan, PlanTemplate, Preferences } from '@wellloop/contracts/types';
import { ApiError } from '../../../lib/errors.ts';
import {
  dateStartUtc,
  localDate,
  localSeconds,
  shiftDate,
  weekday,
} from '../../../lib/local-time.ts';
import type {
  InstanceRange,
  PlanDependencies,
  PlanInstanceSnapshot,
  PostponeInput,
} from '../../records/dependencies.ts';
import type { StoredPlan } from '../plans/store.ts';
import { instanceId } from '../plans/instances.ts';
import {
  addDaysKey,
  localDateKey,
  weekdayOf,
  zonedDateTimeToUtc,
} from '../time.ts';

type Row = Record<string, unknown>;

interface PlanVersion {
  plan: StoredPlan;
  startMs: number;
  endMs: number | null;
}

interface Override {
  scheduledAt: string;
  dueAt: string;
}

function parsePlan(row: Row): StoredPlan {
  return {
    id: String(row.id),
    version: Number(row.version),
    status: row.status as Plan['status'],
    goalId: String(row.goal_id),
    timezone: String(row.timezone),
    templates: JSON.parse(String(row.templates_json)) as PlanTemplate[],
    userId: String(row.user_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function loadVersions(connection: DatabaseSync, userId: string): PlanVersion[] {
  const rows = connection
    .prepare(
      `SELECT * FROM d_plan WHERE user_id = ?
       ORDER BY created_at ASC, version ASC`,
    )
    .all(userId) as Row[];
  const plans = rows.map(parsePlan);
  return plans.map((plan, index) => ({
    plan,
    startMs: Date.parse(plan.createdAt),
    endMs: index + 1 < plans.length ? Date.parse(plans[index + 1].createdAt) : null,
  }));
}

function loadOverrides(connection: DatabaseSync, userId: string): Map<string, Override> {
  const rows = connection
    .prepare('SELECT instance_id, scheduled_at, due_at FROM d_instance_override WHERE user_id = ?')
    .all(userId) as Row[];
  return new Map(
    rows.map((row) => [
      String(row.instance_id),
      { scheduledAt: String(row.scheduled_at), dueAt: String(row.due_at) },
    ]),
  );
}

function actionRef(template: PlanTemplate): ActionRef {
  return {
    actionId: template.actionId,
    actionVersion: template.actionVersion,
    title: template.title,
    durationMinutes: template.durationMinutes,
    source: { ...template.source },
    reviewedAt: template.reviewedAt,
  };
}

function currentGeneration(connection: DatabaseSync, userId: string): number | null {
  const row = connection
    .prepare('SELECT data_generation FROM users WHERE id = ?')
    .get(userId) as Row | undefined;
  return row ? Number(row.data_generation) : null;
}

function sameInstant(a: string, b: string): boolean {
  const left = Date.parse(a);
  const right = Date.parse(b);
  return Number.isFinite(left) && left === right;
}

function fitsPreferenceSlot(
  targetMs: number,
  durationMinutes: number,
  preferences: Preferences,
): boolean {
  const tz = preferences.timezone;
  const date = localDate(targetMs, tz);
  const endMs = targetMs + durationMinutes * 60_000;
  if (localDate(endMs, tz) !== date) return false;
  const startClock = localSeconds(targetMs, tz);
  const endClock = localSeconds(endMs, tz);
  const seconds = (value: string) => Number(value.slice(0, 2)) * 3600 + Number(value.slice(3)) * 60;
  const slots = preferences.availableSlots.filter((slot) => slot.weekdays.includes(weekday(date)));
  return slots.some((slot) => {
    if (startClock < seconds(slot.start) || endClock > seconds(slot.end)) return false;
    for (
      let instant = targetMs;
      instant < endMs;
      instant = (Math.floor(instant / 60_000) + 1) * 60_000
    ) {
      const clock = localSeconds(instant, tz);
      if (
        localDate(instant, tz) !== date ||
        clock < seconds(slot.start) ||
        clock >= seconds(slot.end)
      ) {
        return false;
      }
    }
    return true;
  });
}

export function createPlanDependencies(db: DatabaseSync): PlanDependencies {
  function getInstance(
    connection: DatabaseSync,
    userId: string,
    instanceIdValue: string,
  ): PlanInstanceSnapshot | null {
    const match = /^inst_(plan_[0-9a-fA-F-]+)_v(\d+)_(\d{4}-\d{2}-\d{2})_(.+)$/.exec(
      instanceIdValue,
    );
    if (!match) return null;
    const [, planId, versionText, dateKey, actionId] = match;
    const version = Number(versionText);
    const row = connection
      .prepare('SELECT * FROM d_plan WHERE user_id = ? AND id = ? AND version = ?')
      .get(userId, planId, version) as Row | undefined;
    if (!row) return null;
    const plan = parsePlan(row);
    if (plan.status === 'paused') return null;
    const dayOfWeek = weekdayOf(dateKey);
    const template = plan.templates.find(
      (item) => item.actionId === actionId && item.weekdays.includes(dayOfWeek),
    );
    if (!template) return null;
    const baseScheduledAt = zonedDateTimeToUtc(dateKey, template.startTime, plan.timezone);
    const baseMs = Date.parse(baseScheduledAt);
    if (baseMs < Date.parse(plan.createdAt)) return null;

    const versions = loadVersions(connection, userId);
    const latest = versions[versions.length - 1];
    if (!latest) return null;
    const isLatest = plan.id === latest.plan.id && plan.version === latest.plan.version;
    const retired = !isLatest && latest.startMs <= baseMs;

    const overrides = loadOverrides(connection, userId);
    const override = overrides.get(instanceIdValue);
    const scheduledAt = override?.scheduledAt ?? baseScheduledAt;
    const dueAt =
      override?.dueAt ??
      new Date(baseMs + template.durationMinutes * 60_000).toISOString();
    const generation = currentGeneration(connection, userId);
    if (generation === null) return null;
    return {
      ownerUserId: userId,
      dataGeneration: generation,
      retired,
      instance: {
        id: instanceIdValue,
        planId: plan.id,
        planVersion: plan.version,
        action: actionRef(template),
        scheduledAt,
        dueAt,
      },
    };
  }

  function listInstances(
    connection: DatabaseSync,
    userId: string,
    range: InstanceRange,
  ): PlanInstanceSnapshot[] {
    const versions = loadVersions(connection, userId);
    if (versions.length === 0) return [];
    const latest = versions[versions.length - 1];
    const timezone = latest.plan.timezone;
    const startMs = Date.parse(range.startAt);
    const endMs = Date.parse(range.endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];

    const fromDate = localDateKey(new Date(startMs), timezone);
    const toDate = localDateKey(new Date(endMs - 1), timezone);
    const dates: string[] = [];
    let date = fromDate;
    for (let guard = 0; date <= toDate && guard < 400; guard += 1) {
      dates.push(date);
      date = addDaysKey(date, 1);
    }
    const overrides = loadOverrides(connection, userId);
    const out: PlanInstanceSnapshot[] = [];

    for (const version of versions) {
      if (version.plan.status === 'paused') continue;
      for (const dateKey of dates) {
        const dayOfWeek = weekdayOf(dateKey);
        for (const template of version.plan.templates) {
          if (!template.weekdays.includes(dayOfWeek)) continue;
          const baseScheduledAt = zonedDateTimeToUtc(
            dateKey,
            template.startTime,
            version.plan.timezone,
          );
          const baseMs = Date.parse(baseScheduledAt);
          if (baseMs < version.startMs) continue;
          if (version.endMs !== null && baseMs >= version.endMs) continue;
          const id = instanceId(version.plan, dateKey, template);
          const override = overrides.get(id);
          const scheduledAt = override?.scheduledAt ?? baseScheduledAt;
          const dueAt =
            override?.dueAt ??
            new Date(baseMs + template.durationMinutes * 60_000).toISOString();
          const scheduledMs = Date.parse(scheduledAt);
          if (!(scheduledMs >= startMs && scheduledMs < endMs)) continue;
          const isLatest =
            version.plan.id === latest.plan.id &&
            version.plan.version === latest.plan.version;
          const retired = !isLatest && latest.startMs <= baseMs;
          out.push({
            ownerUserId: userId,
            dataGeneration: range.dataGeneration,
            retired,
            instance: {
              id,
              planId: version.plan.id,
              planVersion: version.plan.version,
              action: actionRef(template),
              scheduledAt,
              dueAt,
            },
          });
        }
      }
    }
    return out.sort(
      (a, b) =>
        Date.parse(a.instance.scheduledAt) - Date.parse(b.instance.scheduledAt) ||
        a.instance.id.localeCompare(b.instance.id),
    );
  }

  function validateAndPostpone(
    connection: DatabaseSync,
    userId: string,
    input: PostponeInput,
  ): PlanInstanceSnapshot {
    const snapshot = getInstance(connection, userId, input.instanceId);
    if (!snapshot) throw new ApiError(404, 'NOT_FOUND', '资源不存在');
    if (snapshot.dataGeneration !== input.dataGeneration) {
      throw new ApiError(409, 'DATA_GENERATION_MISMATCH', '数据已清除，请刷新', {
        dataGeneration: snapshot.dataGeneration,
      });
    }
    if (snapshot.retired) {
      throw new ApiError(409, 'INSTANCE_RETIRED', '行动实例已失效，请刷新计划');
    }
    if (
      !sameInstant(snapshot.instance.scheduledAt, input.originalScheduledAt) ||
      !sameInstant(snapshot.instance.dueAt, input.originalDueAt)
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', '原安排已变化', { field: 'postponedTo' });
    }

    const recordedMs = Date.parse(input.recordedAt);
    const serverMs = Date.parse(input.serverTime);
    const targetMs = Date.parse(input.postponedTo);
    if (
      !Number.isFinite(recordedMs) ||
      !Number.isFinite(serverMs) ||
      !Number.isFinite(targetMs) ||
      recordedMs > serverMs ||
      targetMs <= recordedMs
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', '推迟时间不合法', { field: 'postponedTo' });
    }
    if (targetMs <= serverMs) {
      throw new ApiError(409, 'POSTPONE_EXPIRED', '离线推迟时间已过', {
        serverTime: input.serverTime,
      });
    }

    const timezone = input.preferences.timezone;
    const originalMs = Date.parse(input.originalScheduledAt);
    const originalDate = localDate(originalMs, timezone);
    const duration = snapshot.instance.action.durationMinutes;
    const targetEnd = targetMs + duration * 60_000;
    if (
      localDate(targetMs, timezone) !== originalDate ||
      localDate(targetEnd, timezone) !== originalDate ||
      !fitsPreferenceSlot(targetMs, duration, input.preferences)
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', '推迟时间须在同一本地日的未来可用时段内', {
        field: 'postponedTo',
      });
    }

    const dayStart = dateStartUtc(originalDate, timezone);
    const dayEnd = dateStartUtc(shiftDate(originalDate, 1), timezone);
    const others = listInstances(connection, userId, {
      startAt: new Date(dayStart).toISOString(),
      endAt: new Date(dayEnd).toISOString(),
      dataGeneration: input.dataGeneration,
      serverTime: input.serverTime,
    });
    for (const other of others) {
      if (other.instance.id === input.instanceId) continue;
      if (other.retired || other.dataGeneration !== input.dataGeneration) continue;
      const otherStart = Date.parse(other.instance.scheduledAt);
      const otherEnd = Date.parse(other.instance.dueAt);
      if (targetMs < otherEnd && otherStart < targetEnd) {
        throw new ApiError(400, 'VALIDATION_ERROR', '推迟时间与其他行动重叠', {
          field: 'postponedTo',
        });
      }
    }

    const dueAt = new Date(targetEnd).toISOString();
    connection
      .prepare(
        `INSERT INTO d_instance_override (user_id, instance_id, scheduled_at, due_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, instance_id) DO UPDATE SET
           scheduled_at = excluded.scheduled_at,
           due_at = excluded.due_at,
           updated_at = excluded.updated_at`,
      )
      .run(userId, input.instanceId, input.postponedTo, dueAt, input.serverTime);

    return {
      ownerUserId: userId,
      dataGeneration: input.dataGeneration,
      retired: false,
      instance: {
        ...snapshot.instance,
        scheduledAt: input.postponedTo,
        dueAt,
      },
    };
  }

  return {
    getCurrentPlan(connection, userId) {
      const row = connection
        .prepare(
          `SELECT * FROM d_plan WHERE user_id = ?
           ORDER BY updated_at DESC, version DESC LIMIT 1`,
        )
        .get(userId) as Row | undefined;
      if (!row) return null;
      const plan = parsePlan(row);
      return {
        id: plan.id,
        version: plan.version,
        status: plan.status,
        goalId: plan.goalId,
        timezone: plan.timezone,
        templates: plan.templates,
      };
    },
    listInstances,
    getInstance,
    validateAndPostpone,
  };
}
