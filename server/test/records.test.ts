import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createApp } from '../src/app.ts';
import { openDatabase, serverDirectory, withTransaction } from '../src/db/database.ts';
import { createAuthService } from '../src/modules/auth/service.ts';
import { createRecordService } from '../src/modules/records/service.ts';
import { readEvidenceRevision, bumpEvidenceRevision } from '../src/modules/stats/evidence.ts';
import { planFixture, recordInput, TEST_NOW } from './fixtures/plans.ts';

test('today returns only formal stable instances with current records, seven local days and real empty states', () => {
  const f = planFixture();
  try {
    const first = f.seedInstance('today', '2026-12-07T08:00:00.000Z');
    f.seedInstance('retired', '2026-12-07T09:00:00.000Z', { retired: true });
    f.seedInstance('old-generation', '2026-12-07T10:00:00.000Z', { generation: 1 });
    f.seedInstance('other-user', '2026-12-07T08:00:00.000Z', { userId: 'b' });
    f.seedInstance('tomorrow', '2026-12-08T08:00:00.000Z');
    const empty = f.records.getToday('a');
    assert.equal(empty.date, '2026-12-07');
    assert.equal(empty.timezone, 'UTC');
    assert.equal(empty.dataGeneration, 0);
    assert.equal(empty.serverTime, new Date(TEST_NOW).toISOString());
    assert.equal(empty.plan!.id, 'plan-a');
    assert.deepEqual(empty.instances, [{ ...first, recordRevision: 0, record: null }]);
    const result = f.records.sync('a', recordInput('today'));
    assert.deepEqual(f.records.getToday('a').instances, [result.instance]);
    assert.deepEqual(f.records.getToday('a'), f.records.getToday('a'));
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM test_d_instances').get()!.n, 5);
    assert.equal(f.records.getToday('a', '2026-12-13').date, '2026-12-13');
    for (const date of ['2026-12-06', '2026-12-14']) assert.throws(() => f.records.getToday('a', date), { code: 'DATE_OUT_OF_RANGE' });
    for (const date of ['2026-02-30', '2026-12-7', [], null]) assert.throws(() => f.records.getToday('a', date), { code: 'VALIDATION_ERROR' });
    f.db.prepare('DELETE FROM test_d_plans WHERE user_id = ?').run('b');
    assert.deepEqual(f.records.getToday('b').instances, []);
    assert.equal(f.records.getToday('b').plan, null);
    f.db.prepare('DELETE FROM preferences WHERE user_id = ?').run('b');
    assert.throws(() => f.records.getToday('b'), { code: 'SETTINGS_REQUIRED' });
  } finally { f.db.close(); }
});

test('record idempotency compares normalized fields, returns the original result and never recounts', () => {
  const f = planFixture();
  try {
    f.seedInstance('one', '2026-12-07T08:00:00.000Z');
    f.seedInstance('two', '2026-12-07T09:00:00.000Z');
    const input = recordInput('one', { status: 'skipped', reasonCode: 'forgot' });
    const result = f.records.sync('a', input);
    assert.equal(result.instance.recordRevision, 1);
    assert.equal(result.evidenceRevision, 1);
    const reordered = Object.fromEntries(Object.entries(input).reverse());
    assert.deepEqual(f.records.sync('a', { ...reordered, operationId: input.operationId.toUpperCase(), recordedAt: '2026-12-07T12:00:00Z' }), result);
    const second = f.records.sync('a', recordInput('two'));
    assert.equal(second.evidenceRevision, 2);
    assert.deepEqual(f.records.getOperation('a', input.operationId), result);
    assert.deepEqual(f.records.sync('a', input), result);
    assert.throws(() => f.records.sync('a', { ...input, reasonCode: 'too_tired' }), { code: 'IDEMPOTENCY_CONFLICT' });
    assert.equal(readEvidenceRevision(f.db, 'a'), 2);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM record_operations').get()!.n, 2);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM records').get()!.n, 2);
    assert.throws(() => f.records.getOperation('b', input.operationId), { code: 'OPERATION_NOT_FOUND' });
  } finally { f.db.close(); }
});

test('revision conflicts and finalized records return current state; failed operations can be corrected without consuming revisions', () => {
  const f = planFixture();
  try {
    f.seedInstance('one', '2026-12-07T13:00:00.000Z');
    const first = f.records.sync('a', recordInput('one', { status: 'postponed', postponedTo: '2026-12-07T14:00:00.000Z' }));
    const pending = recordInput('one');
    assert.throws(() => f.records.sync('a', pending), error => {
      assert.equal((error as { code: string }).code, 'REVISION_CONFLICT');
      assert.deepEqual((error as { details: unknown }).details, { currentInstance: first.instance });
      return true;
    });
    assert.throws(() => f.records.getOperation('a', pending.operationId), { code: 'OPERATION_NOT_FOUND' });
    const completed = f.records.sync('a', { ...pending, baseRevision: 1 });
    assert.equal(completed.instance.recordRevision, 2);
    assert.throws(() => f.records.sync('a', recordInput('one', { baseRevision: 2, status: 'skipped', reasonCode: null })), error => {
      assert.equal((error as { code: string }).code, 'RECORD_FINALIZED');
      assert.deepEqual((error as { details: unknown }).details, { currentInstance: completed.instance });
      return true;
    });
    assert.equal(readEvidenceRevision(f.db, 'a'), 2);
  } finally { f.db.close(); }
});

test('ownership, instance retirement and generation checks prevent old operations and results from restoring data', () => {
  const f = planFixture();
  try {
    f.seedInstance('foreign', '2026-12-07T08:00:00.000Z', { userId: 'b' });
    f.seedInstance('retired', '2026-12-07T08:00:00.000Z', { retired: true });
    f.seedInstance('old-instance', '2026-12-07T08:00:00.000Z', { generation: 1 });
    f.seedInstance('valid', '2026-12-07T08:00:00.000Z');
    for (const id of ['missing', 'foreign']) assert.throws(() => f.records.sync('a', recordInput(id)), { code: 'NOT_FOUND' });
    for (const id of ['retired', 'old-instance']) assert.throws(() => f.records.sync('a', recordInput(id)), { code: 'INSTANCE_RETIRED' });
    const input = recordInput('valid');
    f.records.sync('a', input);
    f.db.prepare('UPDATE users SET data_generation = 1 WHERE id = ?').run('a');
    assert.throws(() => f.records.sync('a', input), error => {
      assert.equal((error as { code: string }).code, 'DATA_GENERATION_MISMATCH');
      assert.deepEqual((error as { details: unknown }).details, { dataGeneration: 1 });
      return true;
    });
    assert.throws(() => f.records.getOperation('a', input.operationId), { code: 'OPERATION_NOT_FOUND' });
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    assert.throws(() => f.records.sync('a', { ...input, dataGeneration: 1 }), { code: 'INSTANCE_RETIRED' });
    const b = f.records.sync('b', { ...recordInput('foreign'), operationId: input.operationId });
    assert.equal(b.dataGeneration, 0);
    assert.equal(b.evidenceRevision, 1);
    const badDependency = createRecordService(f.db, { ...f.dependencies,
      getInstance() { return { ownerUserId: 'b', dataGeneration: 1, retired: false, instance: f.seedInstance('bad', '2026-12-07T08:00:00.000Z', { userId: 'b' }) }; } }, f.now);
    assert.throws(() => badDependency.sync('a', recordInput('any', { dataGeneration: 1 })), { code: 'NOT_FOUND' });
  } finally { f.db.close(); }
});

test('strict record validation rejects malformed UUIDs, timestamps, status fields and incompatible reasons without writing', () => {
  const f = planFixture();
  try {
    f.seedInstance('valid', '2026-12-07T08:00:00.000Z');
    const valid = recordInput('valid');
    const invalid = [undefined, null, [], {},
      ...Object.keys(valid).map(key => Object.fromEntries(Object.entries(valid).filter(([name]) => name !== key))),
      { ...valid, userId: 'b' }, { ...valid, revision: 1 }, { ...valid, instanceId: '' },
      { ...valid, operationId: 'not-a-uuid' }, { ...valid, status: ['completed'] }, { ...valid, status: 'unknown' },
      { ...valid, reasonCode: 'forgot' }, { ...valid, status: 'skipped', reasonCode: 'invented' },
      { ...valid, postponedTo: '2026-12-07T13:00:00.000Z' }, { ...valid, status: 'postponed', postponedTo: null },
      ...[-1, 0.5, '0', Number.MAX_SAFE_INTEGER + 1].flatMap(value => [{ ...valid, baseRevision: value }, { ...valid, dataGeneration: value }]),
      ...['2026-02-30T12:00:00Z', '2026-12-07T24:00:00Z', '2026-12-07', '2026-12-07T12:00:00+00:00', 'text'].map(recordedAt => ({ ...valid, recordedAt })),
    ];
    for (const input of invalid) assert.throws(() => f.records.sync('a', input), { code: 'VALIDATION_ERROR' }, JSON.stringify(input));
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM records').get()!.n, 0);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM record_operations').get()!.n, 0);
  } finally { f.db.close(); }
});

test('postpone validates local date, future availability and D overlap; advances dueAt without changing plan templates', () => {
  const f = planFixture(undefined, 'Asia/Shanghai');
  try {
    const original = f.seedInstance('one', '2026-12-07T12:10:00.000Z'); // local 20:10
    f.seedInstance('overlap', '2026-12-07T13:00:00.000Z');
    const plan = f.db.prepare('SELECT plan_json FROM test_d_plans WHERE user_id = ?').get('a')!.plan_json;
    const pref = f.settings.getPreferences('a')!;
    const { revision, ...fields } = pref;
    f.settings.putPreferences('a', { ...fields, baseRevision: revision,
      availableSlots: [{ weekdays: [1], start: '20:00', end: '22:00' }] });
    for (const postponedTo of ['2026-12-07T12:00:00.000Z', '2026-12-07T11:59:59.000Z',
      '2026-12-08T12:30:00.000Z', '2026-12-07T14:00:00.000Z', '2026-12-07T13:55:00.000Z',
      '2026-12-07T13:05:00.000Z']) {
      assert.throws(() => f.records.sync('a', recordInput('one', { status: 'postponed', postponedTo })), { code: 'VALIDATION_ERROR' });
    }
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    const input = recordInput('one', { status: 'postponed', postponedTo: '2026-12-07T12:30:00.000Z' });
    const result = f.records.sync('a', input);
    assert.equal(result.instance.id, original.id);
    assert.equal(result.instance.scheduledAt, input.postponedTo);
    assert.equal(result.instance.dueAt, '2026-12-07T12:40:00.000Z');
    assert.deepEqual(f.records.sync('a', input), result);
    assert.equal(f.db.prepare('SELECT plan_json FROM test_d_plans WHERE user_id = ?').get('a')!.plan_json, plan);
    const second = f.records.sync('a', recordInput('one', { baseRevision: 1, status: 'postponed', postponedTo: '2026-12-07T12:40:00.000Z' }));
    assert.equal(second.instance.recordRevision, 2);
    assert.equal(f.stats.getWeek('a').validRecordCount, 1);
  } finally { f.db.close(); }
});

test('failure after D postponement rolls back the instance, record, evidence and success result together', () => {
  const f = planFixture();
  try {
    const original = f.seedInstance('one', '2026-12-07T13:00:00.000Z');
    const input = recordInput('one', { status: 'postponed', postponedTo: '2026-12-07T14:00:00.000Z' });
    f.db.exec("CREATE TRIGGER test_operation_failure BEFORE INSERT ON record_operations BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
    assert.throws(() => f.records.sync('a', input), /test failure/);
    assert.equal(f.db.isTransaction, false);
    assert.deepEqual(JSON.parse(String(f.db.prepare('SELECT instance_json FROM test_d_instances WHERE id = ?').get('one')!.instance_json)), original);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM records').get()!.n, 0);
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    assert.throws(() => f.records.getOperation('a', input.operationId), { code: 'OPERATION_NOT_FOUND' });
    f.db.exec('DROP TRIGGER test_operation_failure');
    const result = f.records.sync('a', input);
    assert.equal(result.instance.recordRevision, 1);
    assert.equal(result.evidenceRevision, 1);
    assert.equal(result.instance.scheduledAt, input.postponedTo);
    assert.equal(result.instance.dueAt, '2026-12-07T14:10:00.000Z');
    const cached = withTransaction(f.db, tx => f.dependencies.getInstance(tx, 'a', 'one')!);
    const bad = createRecordService(f.db, { ...f.dependencies, getInstance() { return cached; },
      validateAndPostpone(connection, userId, request) {
        const changed = f.dependencies.validateAndPostpone(connection, userId, request);
        Object.assign(cached.instance, changed.instance, { planId: 'incorrect-plan' });
        return cached;
      } }, f.now);
    assert.throws(() => bad.sync('a', recordInput('one', { baseRevision: 1,
      status: 'postponed', postponedTo: '2026-12-07T15:00:00.000Z' })), { code: 'PLAN_DEPENDENCY_UNAVAILABLE' });
    assert.equal(JSON.parse(String(f.db.prepare('SELECT instance_json FROM test_d_instances WHERE id = ?').get('one')!.instance_json)).scheduledAt,
      '2026-12-07T14:00:00.000Z');
    assert.equal(readEvidenceRevision(f.db, 'a'), 1);
  } finally { f.db.close(); }
});

test('postpone across a DST fallback checks the covered repeated local minutes', () => {
  const f = planFixture(undefined, 'America/New_York');
  try {
    f.setTime(Date.parse('2026-11-01T05:00:00.000Z'));
    f.seedInstance('one', '2026-11-01T05:10:00.000Z');
    const input = recordInput('one', { status: 'postponed', postponedTo: '2026-11-01T05:55:00.000Z', recordedAt: new Date(f.now()).toISOString() });
    const result = f.records.sync('a', input);
    assert.equal(result.instance.dueAt, '2026-11-01T06:05:00.000Z');
    const { revision, ...fields } = f.settings.getPreferences('a')!;
    f.settings.putPreferences('a', { ...fields, baseRevision: revision,
      availableSlots: [{ weekdays: [7], start: '01:30', end: '02:30' }] });
    assert.throws(() => f.records.sync('a', { ...input, operationId: recordInput('one').operationId, baseRevision: 1 }), { code: 'VALIDATION_ERROR' });
  } finally { f.db.close(); }
});

test('record and original operation responses survive database reopening and an independent process', () => {
  const root = resolve(serverDirectory, 'data');
  const directory = mkdtempSync(join(root, '.c03-records-'));
  const path = join(directory, 'test.sqlite');
  const f = planFixture(openDatabase(path));
  let db = f.db;
  try {
    f.seedInstance('one', '2026-12-07T08:00:00.000Z');
    const input = recordInput('one');
    const expected = f.records.sync('a', input);
    db.close();
    db = openDatabase(path);
    assert.deepEqual(createRecordService(db).getOperation('a', input.operationId), expected);
    const database = new URL('../src/db/database.ts', import.meta.url).href;
    const service = new URL('../src/modules/records/service.ts', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
      `import assert from 'node:assert/strict';
       import {openDatabase} from ${JSON.stringify(database)};
       import {createRecordService} from ${JSON.stringify(service)};
       const db = openDatabase(process.env.C03_DB);
       assert.deepEqual(createRecordService(db).getOperation('a', process.env.C03_OP), JSON.parse(process.env.C03_EXPECTED));
       db.close();`], { env: { ...process.env, C03_DB: path, C03_OP: input.operationId, C03_EXPECTED: JSON.stringify(expected) }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(readEvidenceRevision(db, 'a'), 1);
    db.prepare('DELETE FROM users WHERE id = ?').run('a');
    for (const table of ['records', 'record_operations', 'evidence_revisions']) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, 0);
  } finally {
    if (db.isOpen) db.close();
    assert.equal(resolve(dirname(directory)), root);
    assert.ok(basename(directory).startsWith('.c03-records-'));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('C03 HTTP authentication, empty states, conflicts, query validation and missing-dependency failures', async () => {
  const f = planFixture();
  const auth = createAuthService(f.db, f.now);
  const session = await auth.register({ email: 'http-c03@example.test', password: 'Local-test-password-9!' }, 'local');
  f.addUser(session.user.id);
  f.seedInstance('http-one', '2026-12-07T08:00:00.000Z', { userId: session.user.id });
  f.seedInstance('http-two', '2026-12-07T09:00:00.000Z', { userId: session.user.id });
  const server = createApp(f.db, f.now, undefined, f.dependencies).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function request(path: string, body?: unknown, token: string | null = session.sessionToken) {
    const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: {
      'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  try {
    const input = recordInput('http-one');
    for (const path of ['/today', '/stats/week', `/operations/${input.operationId}`, '/records/sync']) {
      const result = await request(path, path === '/records/sync' ? input : undefined, null);
      assert.equal(result.status, 401);
    }
    for (const path of ['/today?date=2026-12-07&date=2026-12-08', '/today?other=x', '/stats/week?weekStart=2026-12-08', '/stats/week?weekStart[]=2026-12-07']) {
      assert.equal((await request(path)).status, 400);
    }
    assert.equal((await request('/today?date=2026-12-14')).body.error.code, 'DATE_OUT_OF_RANGE');
    const concurrent = await Promise.all([request('/records/sync', input), request('/records/sync', input)]);
    assert.deepEqual(concurrent.map(result => result.status), [200, 200]);
    assert.deepEqual(concurrent[0].body, concurrent[1].body);
    assert.equal(concurrent[0].headers.get('cache-control'), 'no-store');
    assert.deepEqual((await request(`/operations/${input.operationId}`)).body, concurrent[0].body);
    assert.equal((await request('/records/sync', { ...input, recordedAt: '2026-12-07T11:00:00.000Z' })).body.error.code, 'IDEMPOTENCY_CONFLICT');
    const conflict = await request('/records/sync', recordInput('http-one'));
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, 'REVISION_CONFLICT');
    assert.equal((await request('/today')).body.data.instances[0].recordRevision, 1);
    assert.equal((await request('/stats/week')).body.data.completedCount, 1);
    const competing = await Promise.all([request('/records/sync', recordInput('http-two')), request('/records/sync', recordInput('http-two'))]);
    assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
    assert.equal(competing.find(result => result.status === 409)!.body.error.code, 'REVISION_CONFLICT');
    assert.equal((await request('/operations/not-a-uuid')).status, 400);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  const unwired = createApp(f.db, f.now).listen(0, '127.0.0.1');
  await once(unwired, 'listening');
  const next = unwired.address();
  assert.ok(next && typeof next !== 'string');
  try {
    for (const path of ['/today', '/stats/week']) {
      const response = await fetch(`http://127.0.0.1:${next.port}${path}`, { headers: { Authorization: `Bearer ${session.sessionToken}` } });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error.code, 'PLAN_DEPENDENCY_UNAVAILABLE');
    }
  } finally { await new Promise<void>(resolve => unwired.close(() => resolve())); f.db.close(); }
});

test('evidence revision hook requires the caller transaction and rolls back with D changes', () => {
  const f = planFixture();
  try {
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    assert.throws(() => bumpEvidenceRevision(f.db, 'a'), /caller transaction/);
    assert.throws(() => withTransaction(f.db, tx => {
      tx.prepare('UPDATE test_d_plans SET generation = 1 WHERE user_id = ?').run('a');
      assert.equal(bumpEvidenceRevision(tx, 'a'), 1);
      throw new Error('D rollback');
    }), /D rollback/);
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    assert.equal(f.db.prepare('SELECT generation FROM test_d_plans WHERE user_id = ?').get('a')!.generation, 0);
    assert.equal(withTransaction(f.db, tx => bumpEvidenceRevision(tx, 'a')), 1);
    assert.equal(readEvidenceRevision(f.db, 'b'), 0);
  } finally { f.db.close(); }
});
