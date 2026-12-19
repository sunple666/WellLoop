import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AvailableSlot, Goal, Preferences, QuietHours, SettingsContext } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';
import { parseGoal, parsePreferences } from './validation.ts';

// D implements these using its repositories and the supplied transaction connection.
// Both active and paused current formal plans must block M1 settings edits.
export interface SettingsDependencies {
  hasCurrentPlan(connection: DatabaseSync, userId: string): boolean;
  isApprovedGoalCode(connection: DatabaseSync, goalCode: string): boolean;
}
function unavailable(dependency: keyof SettingsDependencies): never {
  throw new ApiError(503, 'SETTINGS_DEPENDENCY_UNAVAILABLE', '设置依赖服务尚未接入或暂时不可用', { dependency });
}
const missingDependencies: SettingsDependencies = {
  hasCurrentPlan() { return unavailable('hasCurrentPlan'); },
  isApprovedGoalCode() { return unavailable('isApprovedGoalCode'); },
};
function booleanResult(value: boolean, dependency: keyof SettingsDependencies): boolean {
  // Also reject accidentally injected async callbacks instead of treating a Promise as approval.
  if (typeof value !== 'boolean') return unavailable(dependency);
  return value;
}

/** Read current settings/generation; safe inside D's existing synchronous transaction. */
export function readSettingsContext(connection: DatabaseSync, userId: string): SettingsContext {
  // One SELECT gives a consistent snapshot even when called outside a transaction.
  const row = connection.prepare(`SELECT u.data_generation,
    g.id AS goal_id, g.goal_code, g.status AS goal_status, g.revision AS goal_revision,
    p.revision AS preferences_revision, p.timezone, p.available_slots, p.reminder_limit, p.quiet_hours
    FROM users u LEFT JOIN goals g ON g.user_id = u.id LEFT JOIN preferences p ON p.user_id = u.id
    WHERE u.id = ?`).get(userId);
  if (!row) throw new ApiError(401, 'UNAUTHENTICATED', '请重新登录');
  return {
    dataGeneration: Number(row.data_generation),
    goal: row.goal_id === null ? null : {
      id: String(row.goal_id), goalCode: String(row.goal_code),
      status: row.goal_status as Goal['status'], revision: Number(row.goal_revision),
    },
    preferences: row.preferences_revision === null ? null : {
      revision: Number(row.preferences_revision), timezone: String(row.timezone),
      availableSlots: JSON.parse(String(row.available_slots)) as AvailableSlot[],
      reminderLimit: Number(row.reminder_limit),
      quietHours: row.quiet_hours === null ? null : JSON.parse(String(row.quiet_hours)) as QuietHours,
    },
  };
}

export function createSettingsService(db: DatabaseSync, dependencies: SettingsDependencies = missingDependencies) {
  function currentSettings(tx: DatabaseSync, userId: string, generation: number | undefined) {
    const current = readSettingsContext(tx, userId);
    if (current.dataGeneration !== generation) {
      throw new ApiError(409, 'DATA_GENERATION_MISMATCH', '数据已更新，请刷新', { dataGeneration: current.dataGeneration });
    }
    return current;
  }
  function guardPlan(tx: DatabaseSync, userId: string) {
    if (booleanResult(dependencies.hasCurrentPlan(tx, userId), 'hasCurrentPlan')) {
      throw new ApiError(409, 'PLAN_CHANGE_REQUIRED', '已有正式计划，设置修改需通过计划变更流程');
    }
  }
  return {
    getGoal(userId: string): Goal | null { return readSettingsContext(db, userId).goal; },
    getPreferences(userId: string): Preferences | null { return readSettingsContext(db, userId).preferences; },
    putGoal(userId: string, input: unknown): Goal {
      const body = parseGoal(input);
      return withTransaction(db, tx => {
        const current = currentSettings(tx, userId, body.dataGeneration).goal;
        if (body.baseRevision !== (current?.revision ?? 0)) {
          throw new ApiError(409, 'REVISION_CONFLICT', '目标已更新，请确认', { currentGoal: current });
        }
        guardPlan(tx, userId);
        if (!booleanResult(dependencies.isApprovedGoalCode(tx, body.goalCode), 'isApprovedGoalCode')) {
          throw new ApiError(400, 'VALIDATION_ERROR', '请选择当前可用的审核目标', { field: 'goalCode' });
        }
        const goal: Goal = { id: current?.id ?? randomUUID(), goalCode: body.goalCode,
          status: current?.status ?? 'active', revision: (current?.revision ?? 0) + 1 };
        tx.prepare(`INSERT INTO goals (id, user_id, goal_code, status, revision) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET goal_code = excluded.goal_code, revision = excluded.revision`)
          .run(goal.id, userId, goal.goalCode, goal.status, goal.revision);
        return goal;
      });
    },
    putPreferences(userId: string, input: unknown): Preferences {
      const { baseRevision, dataGeneration, ...fields } = parsePreferences(input);
      return withTransaction(db, tx => {
        const current = currentSettings(tx, userId, dataGeneration).preferences;
        if (baseRevision !== (current?.revision ?? 0)) {
          throw new ApiError(409, 'REVISION_CONFLICT', '偏好已更新，请确认', { currentPreferences: current });
        }
        guardPlan(tx, userId);
        const preferences: Preferences = { ...fields, revision: (current?.revision ?? 0) + 1 };
        tx.prepare(`INSERT INTO preferences (user_id, revision, timezone, available_slots, reminder_limit, quiet_hours)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET revision = excluded.revision,
          timezone = excluded.timezone, available_slots = excluded.available_slots,
          reminder_limit = excluded.reminder_limit, quiet_hours = excluded.quiet_hours`)
          .run(userId, preferences.revision, preferences.timezone, JSON.stringify(preferences.availableSlots),
            preferences.reminderLimit, preferences.quietHours === null ? null : JSON.stringify(preferences.quietHours));
        return preferences;
      });
    },
  };
}
export type SettingsService = ReturnType<typeof createSettingsService>;
