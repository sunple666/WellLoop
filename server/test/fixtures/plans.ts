// Test-only, persisted D adapter. Never imported by src/ or the production entry point.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Plan, PlannedInstance, RecordSyncRequest } from '@wellloop/contracts/types';
import { openDatabase } from '../../src/db/database.ts';
import { ApiError } from '../../src/lib/errors.ts';
import { createSettingsService } from '../../src/modules/settings/service.ts';
import { createRecordService } from '../../src/modules/records/service.ts';
import type { PlanDependencies, PlanInstanceSnapshot } from '../../src/modules/records/dependencies.ts';
import { createStatsService } from '../../src/modules/stats/service.ts';

export const TEST_NOW = Date.parse('2026-12-07T12:00:00.000Z');
export function recordInput(instanceId: string, fields: Partial<RecordSyncRequest> = {}): RecordSyncRequest {
  return { instanceId, operationId: randomUUID(), baseRevision: 0, dataGeneration: 0,
    status: 'completed', reasonCode: null, postponedTo: null, recordedAt: new Date(TEST_NOW).toISOString(), ...fields };
}
export function planFixture(db = openDatabase(':memory:'), timezone = 'UTC') {
  let time = TEST_NOW;
  db.exec(`CREATE TABLE test_d_plans (user_id TEXT PRIMARY KEY, generation INTEGER, plan_json TEXT);
    CREATE TABLE test_d_instances (id TEXT PRIMARY KEY, user_id TEXT, generation INTEGER, retired INTEGER, instance_json TEXT);`);
  const settings = createSettingsService(db, { hasCurrentPlan: () => false, isApprovedGoalCode: () => true });
  function addUser(userId: string) {
    db.prepare('INSERT OR IGNORE INTO users VALUES (?, ?, ?, 0, 0)').run(userId, `${userId}@example.test`, 'test-only');
    const goal = settings.putGoal(userId, { goalCode: 'test-goal', baseRevision: 0 });
    settings.putPreferences(userId, { baseRevision: 0, timezone, reminderLimit: 3, quietHours: null,
      availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '23:59' }] });
    const plan: Plan = { id: `plan-${userId}`, version: 1, goalId: goal.id, status: 'active', timezone,
      templates: [8, 10, 18].map((hour, index) => ({ ...action(index), weekdays: [1, 2, 3, 4, 5, 6, 7],
        startTime: `${hour.toString().padStart(2, '0')}:00`, rationale: 'test fixture' })) };
    db.prepare('INSERT INTO test_d_plans VALUES (?, 0, ?)').run(userId, JSON.stringify(plan));
    return plan;
  }
  function action(index = 0) {
    return { actionId: `test-action-${index}`, actionVersion: 1, title: 'Test action', durationMinutes: 10,
      source: { title: 'Test source', url: 'https://example.invalid/test' }, reviewedAt: '2026-12-01T00:00:00.000Z' };
  }
  function seedInstance(id: string, scheduledAt: string, fields: { userId?: string; generation?: number; retired?: boolean; durationMinutes?: number } = {}) {
    const userId = fields.userId ?? 'a';
    const instance: PlannedInstance = { id, planId: `plan-${userId}`, planVersion: 1,
      action: { ...action(), durationMinutes: fields.durationMinutes ?? 10 }, scheduledAt,
      dueAt: new Date(Date.parse(scheduledAt) + (fields.durationMinutes ?? 10) * 60000).toISOString() };
    db.prepare('INSERT INTO test_d_instances VALUES (?, ?, ?, ?, ?)')
      .run(id, userId, fields.generation ?? 0, fields.retired ? 1 : 0, JSON.stringify(instance));
    return instance;
  }
  function snapshot(row: Record<string, unknown>): PlanInstanceSnapshot {
    return { ownerUserId: String(row.user_id), dataGeneration: Number(row.generation), retired: Boolean(row.retired),
      instance: JSON.parse(String(row.instance_json)) as PlannedInstance };
  }
  function sameTransaction(connection: typeof db) { assert.equal(connection, db); assert.equal(db.isTransaction, true); }
  const dependencies: PlanDependencies = {
    getCurrentPlan(connection, userId, generation) {
      sameTransaction(connection);
      const row = db.prepare('SELECT plan_json FROM test_d_plans WHERE user_id = ? AND generation = ?').get(userId, generation);
      return row ? JSON.parse(String(row.plan_json)) as Plan : null;
    },
    listInstances(connection, userId) {
      sameTransaction(connection);
      return db.prepare('SELECT * FROM test_d_instances WHERE user_id = ?').all(userId).map(row => snapshot(row));
    },
    getInstance(connection, userId, id) {
      sameTransaction(connection);
      const row = db.prepare('SELECT * FROM test_d_instances WHERE id = ? AND user_id = ?').get(id, userId);
      return row ? snapshot(row) : null;
    },
    validateAndPostpone(connection, userId, input) {
      sameTransaction(connection);
      const current = this.getInstance(connection, userId, input.instanceId)!;
      const start = Date.parse(input.postponedTo);
      const end = start + current.instance.action.durationMinutes * 60000;
      const others = this.listInstances(connection, userId, { startAt: '', endAt: '', serverTime: '', dataGeneration: input.dataGeneration });
      if (others.some(other => other.instance.id !== input.instanceId && !other.retired && other.dataGeneration === input.dataGeneration &&
          Date.parse(other.instance.scheduledAt) < end && Date.parse(other.instance.dueAt) > start)) {
        throw new ApiError(400, 'VALIDATION_ERROR', '测试实例重叠', { field: 'postponedTo' });
      }
      current.instance.scheduledAt = input.postponedTo;
      current.instance.dueAt = new Date(end).toISOString();
      db.prepare('UPDATE test_d_instances SET instance_json = ? WHERE id = ?').run(JSON.stringify(current.instance), input.instanceId);
      return current;
    },
  };
  addUser('a'); addUser('b');
  return { db, settings, dependencies, seedInstance, addUser, now: () => time, setTime(value: number) { time = value; },
    records: createRecordService(db, dependencies, () => time), stats: createStatsService(db, dependencies, () => time) };
}
