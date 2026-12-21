/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { Instance, Preferences, RecordSyncRequest, TodayResult } from '@wellloop/contracts/types';
import { ApiError, type ApiOptions } from '../src/lib/api.ts';
import { createTodayStore, visibleDay, type Cache } from '../src/features/today/offline.ts';
import { remindersFor } from '../src/features/today/reminders.ts';
import { postponeOptions } from '../src/features/today/schedule.ts';

const at = (time: string) => new Date().toISOString().slice(0, 10) + 'T' + time + ':00.000Z';
function item(id: string, time: string): Instance {
  return {
    id, scheduledAt: at(time), dueAt: new Date(Date.parse(at(time)) + 600000).toISOString(),
    planId: 'plan', planVersion: 1, record: null, recordRevision: 0,
    action: { title: id, actionId: id, actionVersion: 1, durationMinutes: 10,
      reviewedAt: at('01:00'), source: { title: 'fixture', url: 'https://example.test' } },
  };
}
const first = item('walk', '09:00');
const second = item('stand', '09:15');
const day: TodayResult = {
  date: at('00:00').slice(0, 10), timezone: 'UTC', serverTime: at('08:00'), dataGeneration: 0,
  plan: { id: 'plan', version: 1, goalId: 'goal', status: 'active', templates: [], timezone: 'UTC' },
  instances: [first, second],
};
const prefs: Preferences = {
  revision: 1, timezone: 'UTC', availableSlots: [{ weekdays: [1,2,3,4,5,6,7], start: '08:00', end: '12:00' }],
  reminderLimit: 2, quietHours: { start: '22:00', end: '07:00' },
};
const complete = { status: 'completed', reasonCode: null, postponedTo: null } as const;
const skip = { status: 'skipped', reasonCode: 'too_tired', postponedTo: null } as const;
function result(op: RecordSyncRequest) {
  const original = day.instances.find(instance => instance.id === op.instanceId)!;
  return { operationId: op.operationId, dataGeneration: 0, evidenceRevision: 1,
    instance: { ...original, recordRevision: op.baseRevision + 1, record: op } };
}
function setup(handler: (path: string, op: RecordSyncRequest) => unknown) {
  let saved: Cache = { today: day, preferences: prefs, queue: [] };
  const restart = () => createTodayStore(saved, data => { saved = structuredClone(data); },
    async <T>(path: string, options?: ApiOptions) => handler(path, options?.body as RecordSyncRequest) as T, randomUUID);
  return { restart, read: () => saved };
}
function idle(store: ReturnType<typeof createTodayStore>) {
  return new Promise<void>(resolve => {
    if (!store.getState().running) return resolve();
    const unsubscribe = store.subscribe(() => {
      if (!store.getState().running) { unsubscribe(); resolve(); }
    });
  });
}

test('offline postpone followed by completion survives restart and replays in revision order', async () => {
  const sent: RecordSyncRequest[] = [];
  const { restart, read } = setup((path, op) => {
    assert.equal(path, '/records/sync');
    sent.push(op);
    return result(op);
  });
  const store = restart();
  store.setOnline(false);
  store.record(first, { status: 'postponed', postponedTo: at('11:00'), reasonCode: null });
  store.record(visibleDay(read())!.instances[0], complete);
  store.record(first, skip);
  assert.equal(read().queue.length, 2);
  assert.equal(visibleDay(read())!.instances[0].record?.status, 'completed');
  const ids = read().queue.map(entry => entry.operation.operationId);
  await restart().sync();
  assert.deepEqual(sent.map(op => op.operationId), ids);
  assert.deepEqual(sent.map(op => op.baseRevision), [0, 1]);
  assert.equal(read().queue.length, 0);
  assert.equal(read().today?.instances[0].recordRevision, 2);
});

for (const received of [false, true]) {
  test('lost acknowledgement queries before retry, server received = ' + received, async () => {
    const paths: string[] = [];
    let original: RecordSyncRequest;
    const { restart, read } = setup((path, op) => {
      paths.push(path);
      if (paths.length === 1) { original = op; throw new ApiError('NETWORK_ERROR', 'offline'); }
      if (path === '/operations/' + original.operationId) {
        if (received) return result(original);
        throw new ApiError('OPERATION_NOT_FOUND', 'not found', 404);
      }
      assert.deepEqual(op, original);
      return result(op);
    });
    const store = restart();
    store.record(first, skip);
    await idle(store);
    const id = read().queue[0].operation.operationId;
    await restart().sync();
    assert.deepEqual(paths, ['/records/sync', '/operations/' + id, ...(received ? [] : ['/records/sync'])]);
    assert.equal(read().queue.length, 0);
    assert.equal(read().today?.instances[0].record?.reasonCode, 'too_tired');
  });
}

test('conflict preserves reason, only blocks one instance and requires explicit resubmission with new ID', async () => {
  const sent: RecordSyncRequest[] = [];
  const { restart, read } = setup((path, op) => {
    sent.push(op);
    if (sent.length === 1) throw new ApiError('REVISION_CONFLICT', 'conflict', 409,
      { currentInstance: { ...first, recordRevision: 2 } });
    return result(op);
  });
  const offline = restart();
  offline.setOnline(false);
  offline.record(first, skip);
  offline.record(second, complete);
  const store = restart();
  await store.sync();
  assert.equal(read().queue.length, 1);
  assert.equal(read().queue[0].operation.reasonCode, 'too_tired');
  assert.equal(read().today?.instances[1].record?.status, 'completed');
  assert.equal(visibleDay(read())!.instances[0].record, null);
  store.resolve(store.getState().queue[0], true);
  await idle(store);
  assert.notEqual(sent[2].operationId, sent[0].operationId);
  assert.equal(sent[2].baseRevision, 2);
  assert.equal(read().queue.length, 0);
});

test('changed generation drops pending operations before replay and rejects late writes after clear', async () => {
  const paths: string[] = [];
  const { restart, read } = setup(path => {
    paths.push(path);
    if (path === '/preferences') return { preferences: null };
    return { ...day, dataGeneration: 1, plan: null, instances: [] };
  });
  const offline = restart();
  offline.setOnline(false);
  offline.record(first, skip);
  await restart().sync(true);
  assert.deepEqual(paths, ['/today', '/preferences']);
  assert.equal(read().queue.length, 0);
  assert.equal(read().today?.dataGeneration, 1);
  const pending = Promise.withResolvers<unknown>();
  const late = setup(() => pending.promise);
  const store = late.restart();
  store.record(first, complete);
  store.clearData();
  pending.resolve(result({ ...complete, recordedAt: at('09:00'), operationId: 'old', instanceId: first.id, baseRevision: 0, dataGeneration: 0 }));
  await idle(store);
  assert.equal(late.read().today, undefined);
  assert.deepEqual(late.read().queue, []);
});

test('postpone choices stay later, avoid other actions and fit the available slot', () => {
  const options = postponeOptions(day, first, prefs, Date.parse(at('08:00')));
  assert.equal(options[0], at('09:30'));
  assert.deepEqual(postponeOptions(day, first, prefs, Date.parse(at('11:50'))), []);
});

test('notification rules include midnight quiet hours, prior budget, version, pause and final status', () => {
  const now = Date.parse(at('00:00'));
  const schedule = { ...day, instances: [
    item('night', '23:00'), second, first, item('early', '06:59'),
    { ...item('old', '08:30'), planVersion: 0 },
    { ...item('done', '08:45'), record: { ...complete, recordedAt: at('08:00') } },
  ] };
  const { alarms, skipped } = remindersFor(schedule, prefs, 1, now);
  assert.deepEqual(alarms.map(alarm => alarm.id), ['walk']);
  assert.deepEqual(skipped, { early: '免打扰时段', old: '安排已变更', done: '已记录', stand: '达到每日上限', night: '免打扰时段' });
  assert.deepEqual(remindersFor({ ...day, plan: { ...day.plan!, status: 'paused' } }, prefs, 0, now).alarms, []);
  assert.deepEqual(remindersFor(day, { ...prefs, reminderLimit: 0 }, 0, now).alarms, []);
});
