import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createBackend } from '../src/app.ts';
import { openDatabase } from '../src/db/database.ts';
import type { CleanupDependencies } from '../src/modules/data-delete/service.ts';
import { createSettingsService } from '../src/modules/settings/service.ts';
import { captureEvidenceStamp, assertEvidenceCurrent } from '../src/modules/stats/evidence.ts';
import { createRecordService } from '../src/modules/records/service.ts';
import { missingPlanDependencies } from '../src/modules/records/dependencies.ts';
import type { CleanupScope } from '@wellloop/contracts/types';

const initial = Date.parse('2026-12-21T07:00:00Z');
const goal = { goalCode: 'test-goal', baseRevision: 0 };
const prefs = {
  timezone: 'UTC', baseRevision: 0, quietHours: null, reminderLimit: 1,
  availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '08:00', end: '11:00' }]
};
const credentials = () => ({ email: randomUUID() + '@example.test', password: randomUUID() });

const settingsDependencies = { hasCurrentPlan: () => false, isApprovedGoalCode: () => true };
const cleanupDependencies: CleanupDependencies = {
  read: () => ({ plan: null, autonomy: null }),
  pause: () => {},
  cancel: () => {},
  purge: () => {},
};

async function setup(t: test.TestContext, options: Parameters<typeof createBackend>[2] = {}) {
  if (Object.keys(options).length === 0) {
    options = { settingsDependencies, cleanupDependencies };
  }
  const db = openDatabase(':memory:');
  let time = initial;
  const now = () => time;
  const { app, cleanup } = createBackend(db, now, options);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => { await new Promise<void>(r => server.close(() => r())); db.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port;
  let auth = '';
  async function call(path: string, body?: unknown, status = 200, header = auth) {
    const r = await fetch(url + path, {
      method: path === '/account' ? 'DELETE' : body === undefined ? 'GET' :
        ['/goal', '/preferences'].includes(path) ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(header ? { Authorization: header } : {}) },
      body: JSON.stringify(body)
    });
    const data = await r.json();
    assert.equal(r.status, status, path + ' ' + data.error?.code);
    assert.equal(data.ok, status < 400);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    return data.ok ? data.data : data.error;
  }
  const cred = credentials();
  const session = await call('/auth/register', cred, 201);
  auth = 'Bearer ' + session.sessionToken;
  async function proof(scope: CleanupScope, dataGeneration = 0) {
    const { requestId, cleanupToken } = await call('/auth/reauth', { password: cred.password, scope, dataGeneration });
    return { requestId, cleanupToken, scope, dataGeneration, confirm: true };
  }
  const read = (p: { requestId: string; cleanupToken: string }, status = 200) => call('/data/clear/' + p.requestId, undefined, status, 'Cleanup ' + p.cleanupToken);
  function seed() {
    const id = session.user.id;
    const settings = createSettingsService(db, settingsDependencies);
    settings.putGoal(id, goal);
    settings.putPreferences(id, prefs);
    const operation = {
      operationId: randomUUID(), instanceId: 'test-instance', baseRevision: 0, dataGeneration: 0,
      status: 'skipped', reasonCode: 'forgot', postponedTo: null, recordedAt: new Date(time).toISOString(),
    };
    const records = createRecordService(db, {
      ...missingPlanDependencies,
      getInstance(_tx, userId, instanceId) {
        return { ownerUserId: userId, dataGeneration: 0, retired: false, instance: {
          id: instanceId, planId: 'fixture', planVersion: 1, scheduledAt: operation.recordedAt,
          dueAt: new Date(time + 60000).toISOString(),
          action: { actionId: 'fixture', actionVersion: 1, title: 'Test', durationMinutes: 1,
            reviewedAt: operation.recordedAt, source: { title: 'Test', url: 'https://example.invalid' } },
        } };
      }
    }, now);
    records.sync(id, operation);
    return operation;
  }
  return { db, now, cleanup, call, session, cred, proof, read, seed, advance(ms: number) { time += ms; } };
}

test('C05: validate password, scope, ownership, active session, expiry and explicit confirmation', async t => {
  const { call, proof, read, cred, advance, db } = await setup(t);
  const other = await call('/auth/register', credentials(), 201, '');
  await call('/data', undefined, 401, '');
  await call('/data?userId=another', undefined, 400);
  await call('/auth/reauth', { password: randomUUID(), scope: 'goal', dataGeneration: 0 }, 401);
  await call('/auth/reauth', { password: cred.password, scope: 'bad', dataGeneration: 0 }, 400);
  const p = await proof('goal');
  const stored = db.prepare('SELECT * FROM cleanup_proofs').get();
  assert.ok(!JSON.stringify(stored).includes(p.cleanupToken));
  await read(p, 404);
  await call('/data/clear', p, 403, 'Bearer ' + other.sessionToken);
  await call('/data/clear', { ...p, confirm: false }, 400);
  await call('/data/clear', { ...p, userId: 'other' }, 400);
  await call('/account', { ...p, scope: 'account' }, 403);
  advance(300000);
  await call('/data/clear', p, 403);
  const next = await proof('all');
  const fresh = await call('/auth/login', cred, 200, '');
  await call('/data/clear', next, 403, 'Bearer ' + fresh.sessionToken);
  await call('/data', undefined, 401);
  assert.equal(db.prepare('SELECT count(*) n FROM cleanup_jobs').get()!.n, 0);
});

for (const scope of ['goal', 'preferences', 'records', 'all'] as const) {
  test('C05: ' + scope + ' cleanup preserves unrelated data, rejects old writes and supports reconfiguration', async t => {
    const { call, proof, read, seed, db, session } = await setup(t);
    const operation = seed();
    const stamp = captureEvidenceStamp(db, session.user.id);
    assert.equal((await call('/data')).recordCount, 1);
    const p = await proof(scope);
    const result = await call('/data/clear', p);
    assert.equal(result.state, 'completed');
    assert.deepEqual(result, await read(p));
    assert.deepEqual(await call('/data/clear', p), result);
    await call('/data/clear', { ...p, scope: scope === 'goal' ? 'all' : 'goal' }, 409);
    await call('/data/clear/' + p.requestId, undefined, 404);
    await read({ ...p, cleanupToken: 'a'.repeat(43) }, 404);
    const data = await call('/data');
    assert.equal(data.dataGeneration, 1);
    assert.equal(data.goal === null, scope === 'goal' || scope === 'all');
    assert.equal(data.preferences === null, scope === 'preferences' || scope === 'all');
    assert.equal(data.recordCount, scope === 'goal' || scope === 'preferences' ? 1 : 0);
    assert.equal(data.plan, null);
    assert.equal(data.autonomy, null);
    assert.throws(() => assertEvidenceCurrent(db, session.user.id, stamp), { code: 'DATA_GENERATION_MISMATCH' });
    assert.equal((await call('/records/sync', operation, 409)).code, 'DATA_GENERATION_MISMATCH');
    await call('/operations/' + operation.operationId, undefined, 404);
    assert.equal(db.prepare('SELECT count(*) n FROM record_outbox').get()!.n, 0);
    const settings = createSettingsService(db, settingsDependencies);
    assert.equal((await call('/goal', goal, 409)).code, 'DATA_GENERATION_MISMATCH');
    assert.equal((await call('/preferences', prefs, 409)).code, 'DATA_GENERATION_MISMATCH');
    if (!data.goal) settings.putGoal(session.user.id, { ...goal, dataGeneration: 1 });
    if (!data.preferences) settings.putPreferences(session.user.id, { ...prefs, dataGeneration: 1 });
    const restored = await call('/data');
    assert.ok(restored.goal && restored.preferences);
    assert.equal(restored.recordCount, data.recordCount);
  });
}

test('C05: deletion removes all user-owned C rows and keeps only an expiring receipt', async t => {
  const { db, call, proof, read, seed, cred, session, advance, cleanup } = await setup(t);
  const other = await call('/auth/register', credentials(), 201, '');
  seed();
  const p = await proof('account');
  await call('/data/clear', p, 400);
  const deleted = await call('/account', p);
  assert.equal(deleted.state, 'completed');
  assert.deepEqual(await read(p), deleted);
  assert.deepEqual(await call('/account', p), deleted);
  await call('/data', undefined, 401);
  await call('/auth/login', cred, 401, '');
  assert.equal((await call('/data', undefined, 200, 'Bearer ' + other.sessionToken)).user.id, other.user.id);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name='user_id'").get(name)) continue;
    assert.equal(db.prepare(`SELECT count(*) n FROM "${name}" WHERE user_id=?`).get(session.user.id)!.n, 0, String(name));
  }
  const row = JSON.stringify(db.prepare('SELECT * FROM cleanup_jobs').get());
  for (const sensitive of [cred.email, session.user.id, p.cleanupToken, session.sessionToken]) assert.ok(!row.includes(sensitive));
  const replacement = await call('/auth/register', cred, 201, '');
  assert.notEqual(replacement.user.id, session.user.id);
  advance(7 * 86400000);
  await read(p, 404);
  cleanup.maintain();
  assert.equal(db.prepare('SELECT count(*) n FROM cleanup_jobs').get()!.n, 0);
});

test('C05: failed purge stays locked, rolls back effects, retries after restart and never double-increments', async t => {
  const { db, call, proof, read, seed, now, advance, cleanup } = await setup(t);
  seed();
  db.exec("CREATE TRIGGER fail_clear BEFORE UPDATE ON records BEGIN SELECT RAISE(ABORT,'retry'); END");
  const input = await proof('preferences');
  const pending = await call('/data/clear', input, 202);
  assert.equal(pending.state, 'retrying');
  assert.equal((await call('/data', undefined, 409)).code, 'CLEANUP_PENDING');
  assert.equal(db.prepare('SELECT count(*) n FROM records').get()!.n, 1);
  cleanup.maintain();
  assert.equal((await read(input)).attempts, 1);
  advance(1000);
  cleanup.maintain();
  assert.equal((await read(input)).attempts, 2);
  advance(15 * 60000);
  assert.equal((await read(input)).overdue, true);
  db.exec('DROP TRIGGER fail_clear');
  const restarted = createBackend(db, now, { settingsDependencies, cleanupDependencies });
  restarted.cleanup.maintain();
  assert.equal((await read(input)).state, 'completed');
  assert.equal((await call('/data')).dataGeneration, 1);
  assert.equal((await call('/data')).preferences, null);
});

test('C05: deletion immediately revokes login during failure and completes through the worker', async t => {
  const { db, call, proof, read, seed, advance, cleanup, cred } = await setup(t);
  seed();
  db.exec("CREATE TRIGGER hold_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'retry'); END");
  const p = await proof('account');
  const task = await call('/account', p, 202);
  await call('/data', undefined, 401);
  await call('/auth/login', cred, 409, '');
  assert.deepEqual(await read(p), task);
  db.exec('DROP TRIGGER hold_delete');
  advance(1000);
  const stop = cleanup.start();
  try { assert.equal((await read(p)).state, 'completed'); } finally { stop(); }
  await call('/auth/login', cred, 401, '');
});

test('C05: external cleanup joins the same transaction and failure cannot report success', async t => {
  const calls: string[] = [];
  const events = new AbortController();
  let fail = true;
  const cleanupDependencies: CleanupDependencies = {
    read(tx) {
      assert.ok(tx.isTransaction);
      return { plan: null, autonomy: {
        level: 'conservative', allowTimeShift: false, allowReminderConflictFix: false, allowEquivalentSubstitution: false
      } };
    },
    pause(tx, userId, scope) {
      assert.ok(tx.isTransaction);
      calls.push('pause:' + scope);
      tx.prepare('UPDATE related SET paused=1 WHERE user_id=?').run(userId);
    },
    cancel(userId) { calls.push('cancel:' + userId); events.abort(); },
    purge(tx, userId, scope, generation) {
      assert.ok(tx.isTransaction);
      calls.push('purge:' + scope + ':' + generation);
      tx.prepare('DELETE FROM related WHERE user_id=?').run(userId);
      if (fail) throw new Error('Transient failure');
    },
  };
  const { call, db, session, proof, read, advance, cleanup } = await setup(t, { settingsDependencies, cleanupDependencies });
  db.exec('CREATE TABLE related(user_id TEXT PRIMARY KEY, paused INTEGER)');
  db.prepare('INSERT INTO related VALUES(?,0)').run(session.user.id);
  await call('/goal', goal);
  assert.equal((await call('/data')).autonomy.level, 'conservative');
  const p = await proof('goal');
  const task = await call('/data/clear', p, 202);
  assert.equal(task.state, 'retrying');
  assert.equal(events.signal.aborted, true);
  assert.deepEqual(calls, ['pause:goal', 'cancel:' + session.user.id, 'purge:goal:1']);
  assert.equal(db.prepare('SELECT paused FROM related').get()!.paused, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM goals').get()!.n, 1);
  fail = false;
  advance(1000);
  cleanup.maintain();
  assert.equal((await read(p)).state, 'completed');
  assert.equal(db.prepare('SELECT count(*) n FROM related').get()!.n, 0);
  assert.equal((await call('/data')).goal, null);
  assert.equal(calls.filter(event => event.startsWith('pause:')).length, 1);
});

test('C05: a partially wired service refuses cleanup without changing the account', async t => {
  const { call, cred, db, session } = await setup(t, { settingsDependencies });
  assert.equal((await call('/data', undefined, 503)).code, 'CLEANUP_UNAVAILABLE');
  const response = await call('/auth/reauth', { password: cred.password, scope: 'account', dataGeneration: 0 }, 503);
  assert.equal(response.code, 'CLEANUP_UNAVAILABLE');
  assert.equal(db.prepare('SELECT data_generation FROM users WHERE id=?').get(session.user.id)!.data_generation, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM cleanup_jobs').get()!.n, 0);
});

test('C05: missing cleanup hooks cannot complete a pending job after a restart in a mixed schema', async t => {
  const { db, call, proof, read, now, advance } = await setup(t);
  db.exec("CREATE TRIGGER hold_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'retry'); END");
  const p = await proof('account');
  await call('/account', p, 202);
  db.exec("DROP TRIGGER hold_delete; INSERT INTO schema_migrations VALUES ('202612010000_D_fixture.sql','test','test')");
  const restarted = createBackend(db, now);
  advance(1000);
  restarted.cleanup.maintain();
  assert.equal((await read(p)).state, 'retrying');
  assert.equal(db.prepare('SELECT count(*) n FROM users').get()!.n, 1);
});
