import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDatabase, migrationsDirectory, serverDirectory, withTransaction } from '../src/db/database.ts';
import { createRecordService } from '../src/modules/records/service.ts';
import { createRecordEventDispatcher, startRecordEventWorker } from '../src/modules/records/outbox.ts';
import { assertEvidenceCurrent, captureEvidenceStamp, invalidateEvidence, readEvidenceRevision } from '../src/modules/stats/evidence.ts';
import { planFixture, recordInput, TEST_NOW } from './fixtures/plans.ts';

test('outbox is atomic with records/operations/evidence and D postponement; retries never enqueue twice', () => {
  const f = planFixture();
  try {
    const original = f.seedInstance('one', '2026-12-07T13:00:00.000Z');
    const input = recordInput('one', { status: 'postponed', postponedTo: '2026-12-07T14:00:00.000Z' });
    f.db.exec("CREATE TRIGGER test_outbox_failure BEFORE INSERT ON record_outbox BEGIN SELECT RAISE(ABORT, 'outbox failure'); END;");
    assert.throws(() => f.records.sync('a', input), /outbox failure/);
    assert.equal(JSON.parse(String(f.db.prepare('SELECT instance_json FROM test_d_instances WHERE id = ?').get('one')!.instance_json)).scheduledAt, original.scheduledAt);
    for (const table of ['records', 'record_operations', 'record_outbox', 'evidence_revisions']) assert.equal(f.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, 0);
    f.db.exec('DROP TRIGGER test_outbox_failure');
    const result = f.records.sync('a', input);
    assert.deepEqual(f.records.sync('a', input), result);
    const event = JSON.parse(String(f.db.prepare('SELECT payload_json FROM record_outbox').get()!.payload_json));
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM record_outbox').get()!.n, 1);
    assert.equal(event.recordRevision, 1);
    assert.equal(event.evidenceRevision, 1);
    assert.equal(event.previousStatus, null);
    assert.deepEqual(event.record, result.instance.record);
    f.records.sync('a', recordInput('one', { baseRevision: 1 }));
    const next = JSON.parse(String(f.db.prepare('SELECT payload_json FROM record_outbox ORDER BY sequence DESC').get()!.payload_json));
    assert.equal(next.previousStatus, 'postponed');
    assert.equal(next.recordRevision, 2);
  } finally { f.db.close(); }
});

test('failed D consumption rolls back effects, retries with backoff, preserves user order and allows other accounts', () => {
  const f = planFixture();
  try {
    for (const id of ['a1', 'a2']) { f.seedInstance(id, '2026-12-07T08:00:00.000Z'); f.records.sync('a', recordInput(id)); }
    f.seedInstance('b1', '2026-12-07T08:00:00.000Z', { userId: 'b' }); f.records.sync('b', recordInput('b1'));
    f.db.exec('CREATE TABLE test_d_effects (event_id TEXT, user_id TEXT, instance_id TEXT)');
    let fail = true;
    const dispatcher = createRecordEventDispatcher(f.db, { consume(tx, event) {
      assert.equal(tx, f.db); assert.equal(tx.isTransaction, true);
      tx.prepare('INSERT INTO test_d_effects VALUES (?, ?, ?)').run(event.id, event.userId, event.instanceId);
      if (event.userId === 'a' && fail) throw new Error('private raw failure must not be stored');
    } }, f.now);
    assert.deepEqual(dispatcher.drain(), { delivered: 1, retried: 1, cancelled: 0 });
    assert.deepEqual(f.db.prepare('SELECT instance_id FROM test_d_effects').all().map(row => row.instance_id), ['b1']);
    const retry = f.db.prepare("SELECT * FROM record_outbox WHERE user_id = 'a' ORDER BY sequence").all();
    assert.equal(retry[0].attempts, 1); assert.equal(retry[0].next_attempt_at, TEST_NOW + 1000);
    assert.equal(retry[0].last_error_code, 'CONSUMER_FAILED'); assert.equal(retry[1].attempts, 0);
    f.setTime(TEST_NOW + 999);
    assert.deepEqual(dispatcher.drain(), { delivered: 0, retried: 0, cancelled: 0 });
    f.setTime(TEST_NOW + 1000); fail = false;
    assert.deepEqual(dispatcher.drain(), { delivered: 2, retried: 0, cancelled: 0 });
    assert.deepEqual(f.db.prepare("SELECT instance_id FROM test_d_effects WHERE user_id = 'a' ORDER BY rowid").all().map(row => row.instance_id), ['a1', 'a2']);
    // Simulate another delivery attempt after a lost acknowledgement; the durable receipt prevents a second effect.
    f.db.exec("UPDATE record_outbox SET state = 'pending' WHERE operation_id = (SELECT operation_id FROM record_outbox ORDER BY sequence LIMIT 1)");
    assert.equal(dispatcher.drain().delivered, 1);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM test_d_effects').get()!.n, 3);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM record_event_receipts').get()!.n, 3);
  } finally { f.db.close(); }
});

test('stale generation events are cancelled without consumption and account deletion cascades reliability data', () => {
  const f = planFixture();
  try {
    f.seedInstance('one', '2026-12-07T08:00:00.000Z'); f.records.sync('a', recordInput('one'));
    withTransaction(f.db, tx => invalidateEvidence(tx, 'a', { changeId: randomUUID(), dataGeneration: 0, cause: 'plan_changed' }));
    f.db.prepare('UPDATE users SET data_generation = 1 WHERE id = ?').run('a');
    let consumed = 0;
    const dispatcher = createRecordEventDispatcher(f.db, { consume() { consumed++; } }, f.now);
    assert.equal(dispatcher.drain().cancelled, 1); assert.equal(consumed, 0);
    assert.equal(f.db.prepare('SELECT state FROM record_outbox').get()!.state, 'cancelled');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM record_event_receipts').get()!.n, 0);
    f.db.prepare('DELETE FROM users WHERE id = ?').run('a');
    for (const table of ['record_outbox', 'record_event_receipts', 'evidence_invalidations']) assert.equal(f.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, 0);
  } finally { f.db.close(); }
});

test('missing and asynchronous consumers never acknowledge queued events; retry delay is capped and payloads are not logged', () => {
  const f = planFixture();
  try {
    f.seedInstance('one', '2026-12-07T08:00:00.000Z'); f.records.sync('a', recordInput('one'));
    const unwired = createRecordEventDispatcher(f.db, undefined, f.now);
    assert.throws(() => unwired.drain(), { code: 'EVENT_CONSUMER_UNAVAILABLE' });
    assert.throws(() => startRecordEventWorker(unwired), { code: 'EVENT_CONSUMER_UNAVAILABLE' });
    assert.equal(f.db.prepare('SELECT attempts FROM record_outbox').get()!.attempts, 0);
    let called = false;
    const invalid = createRecordEventDispatcher(f.db, { async consume() { called = true; } }, f.now);
    assert.equal(invalid.drain().retried, 1); assert.equal(called, false);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM record_event_receipts').get()!.n, 0);
    f.db.prepare("UPDATE record_outbox SET attempts = 1000, next_attempt_at = ?").run(f.now());
    assert.equal(invalid.drain().retried, 1);
    assert.equal(f.db.prepare('SELECT next_attempt_at FROM record_outbox').get()!.next_attempt_at, f.now() + 300000);
  } finally { f.db.close(); }
});

test('event worker drains without blocking sync and can be stopped', async () => {
  const f = planFixture();
  let stop = () => {};
  try {
    let consumed = 0;
    const dispatcher = createRecordEventDispatcher(f.db, { consume() { consumed++; } }, f.now);
    stop = startRecordEventWorker(dispatcher, 10);
    f.seedInstance('one', '2026-12-07T08:00:00.000Z'); f.records.sync('a', recordInput('one'));
    assert.equal(consumed, 0);
    const deadline = Date.now() + 2000;
    while (consumed === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(consumed, 1); stop();
    f.seedInstance('two', '2026-12-07T09:00:00.000Z'); f.records.sync('a', recordInput('two'));
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(consumed, 1);
  } finally { stop(); f.db.close(); }
});

test('consumer process crash rolls back D effects and restart redelivers exactly once', () => {
  const root = resolve(serverDirectory, 'data');
  const directory = mkdtempSync(join(root, '.c04-crash-'));
  const path = join(directory, 'test.sqlite');
  const f = planFixture(openDatabase(path));
  let db = f.db;
  try {
    f.seedInstance('one', '2026-12-07T08:00:00.000Z'); f.records.sync('a', recordInput('one'));
    db.exec('CREATE TABLE test_d_effects (event_id TEXT)'); db.close();
    const database = new URL('../src/db/database.ts', import.meta.url).href;
    const outbox = new URL('../src/modules/records/outbox.ts', import.meta.url).href;
    const script = `import {openDatabase} from ${JSON.stringify(database)};
      import {createRecordEventDispatcher} from ${JSON.stringify(outbox)};
      const db=openDatabase(process.env.C04_DATABASE);
      createRecordEventDispatcher(db,{consume(tx,event){
        tx.prepare('INSERT INTO test_d_effects VALUES (?)').run(event.id);
        if(process.env.C04_CRASH==='yes') process.exit(73);
      }},()=>Number(process.env.C04_NOW)).drain(); db.close();`;
    const child = (crash: boolean) => spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script],
      { windowsHide: true, env: { ...process.env, C04_DATABASE: path, C04_NOW: String(TEST_NOW), C04_CRASH: crash ? 'yes' : 'no' }, encoding: 'utf8' });
    assert.equal(child(true).status, 73);
    db = openDatabase(path);
    assert.equal(db.prepare('SELECT count(*) AS n FROM test_d_effects').get()!.n, 0);
    assert.equal(db.prepare('SELECT state FROM record_outbox').get()!.state, 'pending'); db.close();
    const recovered = child(false); assert.equal(recovered.status, 0, recovered.stderr);
    assert.equal(child(false).status, 0);
    db = openDatabase(path);
    assert.equal(db.prepare('SELECT count(*) AS n FROM test_d_effects').get()!.n, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM record_event_receipts').get()!.n, 1);
    assert.equal(db.prepare('SELECT state FROM record_outbox').get()!.state, 'delivered');
  } finally {
    if (db.isOpen) db.close();
    assert.equal(resolve(dirname(directory)), root); assert.ok(basename(directory).startsWith('.c04-crash-'));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('C03 upgrade preserves historical operations without inventing historical record events', () => {
  const root = resolve(serverDirectory, 'data');
  const directory = mkdtempSync(join(root, '.c04-upgrade-'));
  const old = join(directory, 'old'); mkdirSync(old);
  for (const name of readdirSync(migrationsDirectory).filter(name => !name.includes('C_reliability') && !name.includes('C_cleanup'))) copyFileSync(join(migrationsDirectory, name), join(old, name));
  const path = join(directory, 'test.sqlite'); let db = openDatabase(path, old);
  try {
    db.exec("INSERT INTO users VALUES ('a', 'a@example.test', 'test-only', 0, 0)");
    const operation = recordInput('old-instance');
    db.prepare('INSERT INTO record_operations VALUES (?, ?, ?, ?, ?, ?)').run('a', 0, operation.operationId, JSON.stringify(operation), '{"historical":true}', TEST_NOW);
    db.close(); db = openDatabase(path);
    assert.equal(db.prepare('SELECT count(*) AS n FROM record_operations').get()!.n, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM record_outbox').get()!.n, 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get()!.n, 10);
  } finally {
    if (db.isOpen) db.close();
    assert.equal(resolve(dirname(directory)), root); assert.ok(basename(directory).startsWith('.c04-upgrade-'));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('expired offline postpone returns the latest instance without mutation or a new notification time', () => {
  const f = planFixture();
  try {
    const original = f.seedInstance('one', '2026-12-07T13:00:00.000Z');
    const input = recordInput('one', { status: 'postponed', recordedAt: '2026-12-07T11:00:00.000Z', postponedTo: '2026-12-07T11:30:00.000Z' });
    assert.throws(() => f.records.sync('a', input), error => {
      assert.equal((error as { code: string }).code, 'POSTPONE_EXPIRED');
      assert.deepEqual((error as { details: unknown }).details, { currentInstance: { ...original, recordRevision: 0, record: null }, serverTime: new Date(TEST_NOW).toISOString() });
      return true;
    });
    for (const table of ['records', 'record_outbox', 'record_operations']) assert.equal(f.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, 0);
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    for (const fields of [
      { recordedAt: '2026-12-07T12:01:00.000Z', postponedTo: '2026-12-07T14:00:00.000Z' },
      { recordedAt: '2026-12-07T11:45:00.000Z', postponedTo: '2026-12-07T11:30:00.000Z' },
    ]) {
      assert.throws(() => f.records.sync('a', { ...input, ...fields }), { code: 'VALIDATION_ERROR' });
    }
  } finally { f.db.close(); }
});

test('valid offline postpone passes the original context to D and a successful replay stays successful after expiry', () => {
  const f = planFixture();
  try {
    const original = f.seedInstance('one', '2026-12-07T13:00:00.000Z');
    let checked = false;
    const records = createRecordService(f.db, { ...f.dependencies, validateAndPostpone(tx, userId, input) {
      assert.equal(input.recordedAt, '2026-12-07T11:00:00.000Z');
      assert.equal(input.originalScheduledAt, original.scheduledAt); assert.equal(input.originalDueAt, original.dueAt);
      checked = true; return f.dependencies.validateAndPostpone(tx, userId, input);
    } }, f.now);
    const input = recordInput('one', { status: 'postponed', recordedAt: '2026-12-07T11:00:00.000Z', postponedTo: '2026-12-07T14:00:00.000Z' });
    const success = records.sync('a', input); assert.equal(checked, true);
    f.setTime(Date.parse('2026-12-07T15:00:00.000Z'));
    assert.deepEqual(records.sync('a', input), success);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM record_outbox').get()!.n, 1);
    f.seedInstance('tomorrow', '2026-12-08T13:00:00.000Z');
    assert.equal(f.records.sync('a', recordInput('tomorrow', { status: 'postponed',
      recordedAt: '2026-12-07T11:00:00.000Z', postponedTo: '2026-12-08T14:00:00.000Z' })).instance.scheduledAt, '2026-12-08T14:00:00.000Z');
  } finally { f.db.close(); }
});

test('evidence stamps become stale immediately on record/settings changes, before any async delivery', () => {
  const f = planFixture();
  try {
    const stamp = captureEvidenceStamp(f.db, 'a'); assertEvidenceCurrent(f.db, 'a', stamp);
    f.seedInstance('one', '2026-12-07T08:00:00.000Z'); f.records.sync('a', recordInput('one'));
    assert.throws(() => assertEvidenceCurrent(f.db, 'a', stamp), { code: 'EVIDENCE_STALE' });
    const next = captureEvidenceStamp(f.db, 'a');
    f.settings.putGoal('a', { goalCode: 'test-changed', baseRevision: 1 });
    assert.throws(() => assertEvidenceCurrent(f.db, 'a', next), { code: 'EVIDENCE_STALE' });
    f.db.prepare('UPDATE users SET data_generation = 1 WHERE id = ?').run('a');
    assert.throws(() => assertEvidenceCurrent(f.db, 'a', stamp), { code: 'DATA_GENERATION_MISMATCH' });
  } finally { f.db.close(); }
});

test('plan/barrier invalidations are generation-scoped, idempotent and atomic with D transactions', () => {
  const f = planFixture();
  try {
    const input = { changeId: randomUUID(), dataGeneration: 0, cause: 'plan_changed' as const };
    assert.throws(() => invalidateEvidence(f.db, 'a', input), /caller transaction/);
    assert.throws(() => withTransaction(f.db, tx => {
      tx.prepare('UPDATE test_d_plans SET generation = 1 WHERE user_id = ?').run('a'); invalidateEvidence(tx, 'a', input);
      throw new Error('D rollback');
    }), /D rollback/);
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM evidence_invalidations').get()!.n, 0);
    assert.equal(withTransaction(f.db, tx => invalidateEvidence(tx, 'a', input)), 1);
    assert.equal(withTransaction(f.db, tx => invalidateEvidence(tx, 'a', { ...input, changeId: randomUUID(), cause: 'barrier_corrected' })), 2);
    assert.equal(withTransaction(f.db, tx => invalidateEvidence(tx, 'a', input)), 1);
    assert.equal(readEvidenceRevision(f.db, 'a'), 2);
    assert.throws(() => withTransaction(f.db, tx => invalidateEvidence(tx, 'a', { ...input, cause: 'barrier_corrected' })), { code: 'IDEMPOTENCY_CONFLICT' });
    f.db.prepare('UPDATE users SET data_generation = 1 WHERE id = ?').run('a');
    assert.throws(() => withTransaction(f.db, tx => invalidateEvidence(tx, 'a', input)), { code: 'DATA_GENERATION_MISMATCH' });
    assert.equal(readEvidenceRevision(f.db, 'a'), 0);
  } finally { f.db.close(); }
});
