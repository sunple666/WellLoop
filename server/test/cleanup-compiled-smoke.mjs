// Use a disposable active DB, a pre-erasure SQLite snapshot, and a separate
// live recovery journal. No writes to the developer's database or guard.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve, dirname, basename } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { openDatabase, serverDirectory } from '../dist/db/database.js';
import { createBackend } from '../dist/app.js';
import { createSettingsService } from '../dist/modules/settings/service.js';

const root = resolve(serverDirectory, 'data');
const dir = mkdtempSync(join(root, '.cleanup-http-'));
const live = join(dir, 'live.sqlite'), snapshot = join(dir, 'snapshot.sqlite'), journal = join(dir, 'independent.sqlite');
const oldGuard = join(dir, 'old-guard.sqlite'), wrongGuard = join(dir, 'unrelated-guard.sqlite');
let child, url;
async function start(database) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  url = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['dist/index.js'], {
    cwd: serverDirectory, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, DATABASE_PATH: database, CLEANUP_GUARD_PATH: journal, HOST: '127.0.0.1', PORT: String(port) },
  });
  const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  assert.match(String(line), /WellLoop server listening/);
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
  child.kill('SIGTERM');
  await done;
  child = undefined;
}
async function call(auth, path, body, status = 200) {
  const r = await fetch(url + path, {
    method: path === '/account' ? 'DELETE' : body === undefined ? 'GET' : ['/goal', '/preferences'].includes(path) ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const result = await r.json();
  assert.equal(r.status, status, path + ' ' + (result.error?.code ?? r.status));
  return result.data ?? result.error;
}
async function setup(scope) {
  const cred = { email: randomUUID() + '@example.test', password: randomUUID() };
  const session = await call(null, '/auth/register', cred, 201);
  const auth = 'Bearer ' + session.sessionToken;
  // Seed pre-existing settings/records directly; the integrated server supplies D.
  const op = {
    instanceId: 'test-instance', operationId: randomUUID(), recordedAt: new Date().toISOString(),
    baseRevision: 0, dataGeneration: 0, status: 'completed', reasonCode: null, postponedTo: null
  };
  const seed = new DatabaseSync(live);
  try {
    const settings = createSettingsService(seed, { hasCurrentPlan: () => false, isApprovedGoalCode: () => true });
    settings.putGoal(session.user.id, { goalCode: 'test-goal', baseRevision: 0 });
    settings.putPreferences(session.user.id, {
      timezone: 'UTC', baseRevision: 0, reminderLimit: 2, quietHours: null,
      availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '08:00', end: '13:00' }]
    });
    seed.prepare("INSERT INTO records VALUES (?,0,?,1,'completed',NULL,NULL,?,?)")
      .run(session.user.id, op.instanceId, op.recordedAt, Date.now());
  } finally { seed.close(); }
  const data = await call(auth, '/data');
  assert.equal(data.recordCount, 1);
  assert.equal(data.goal.goalCode, 'test-goal');
  assert.deepEqual(data.autonomy, {
    level: 'conservative', allowTimeShift: false,
    allowReminderConflictFix: false, allowEquivalentSubstitution: false,
  });
  const { requestId, cleanupToken } = await call(auth, '/auth/reauth', { password: cred.password, scope, dataGeneration: 0 });
  const input = { scope, dataGeneration: 0, requestId, cleanupToken, confirm: true };
  return { auth, cred, input, op, id: session.user.id, receipt: () => call('Cleanup ' + cleanupToken, '/data/clear/' + requestId) };
}
try {
  await start(live);
  const a = await setup('account'), b = await setup('goal');
  const handle = new DatabaseSync(live);
  try {
    await backup(handle, snapshot);
    const protectedDb = new DatabaseSync(journal, { readOnly: true });
    try { await backup(protectedDb, oldGuard); } finally { protectedDb.close(); }
    handle.exec("CREATE TRIGGER hold_account BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'retry'); END");
  } finally { handle.close(); }
  await call(a.auth, '/account', a.input, 202);
  await call(a.auth, '/data', undefined, 401);
  await call(b.auth, '/data/clear', b.input);
  assert.equal((await a.receipt()).state, 'retrying');
  await stop();

  const failed = new DatabaseSync(live);
  try { failed.exec('DROP TRIGGER hold_account'); } finally { failed.close(); }
  await start(live);
  for (let i = 0; i < 60 && (await a.receipt()).state !== 'completed'; i++) await delay(100);
  assert.equal((await a.receipt()).state, 'completed');
  assert.equal((await b.receipt()).state, 'completed');
  assert.equal((await call(b.auth, '/data')).goal, null);
  await stop();

  const original = openDatabase(live);
  try {
    assert.throws(() => createBackend(original, Date.now, { guardPath: oldGuard }), /protection/);
  } finally { original.close(); }
  const unrelated = openDatabase(join(dir, 'unrelated.sqlite'));
  try { createBackend(unrelated, Date.now, { guardPath: wrongGuard }); } finally { unrelated.close(); }
  const before = openDatabase(snapshot);
  try {
    assert.equal(before.prepare('SELECT count(*) n FROM users').get().n, 2);
    assert.throws(() => createBackend(before, Date.now, { guardPath: join(dir, 'missing.sqlite') }), /protection/);
    assert.throws(() => createBackend(before, Date.now, { guardPath: wrongGuard }), /protection/);
  } finally { before.close(); }
  await start(snapshot);
  await call(a.auth, '/data', undefined, 401);
  await call(null, '/auth/login', a.cred, 401);
  await call(b.auth, '/data', undefined, 401);
  const session = await call(null, '/auth/login', b.cred);
  const auth = 'Bearer ' + session.sessionToken;
  const data = await call(auth, '/data');
  assert.equal(data.goal, null);
  assert.equal(data.plan, null);
  assert.equal(data.recordCount, 1);
  assert.equal(data.preferences.timezone, 'UTC');
  assert.equal(data.dataGeneration, 1);
  assert.equal((await call(auth, '/records/sync', b.op, 409)).code, 'DATA_GENERATION_MISMATCH');
  await stop();
  await start(snapshot);
  assert.equal((await call(auth, '/data')).dataGeneration, 1);
  await stop();
  const restored = new DatabaseSync(snapshot);
  try {
    assert.equal(restored.prepare('SELECT count(*) n FROM users WHERE id=?').get(a.id).n, 0);
    assert.equal(restored.prepare('SELECT count(*) n FROM records WHERE user_id=?').get(a.id).n, 0);
    assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { restored.close(); }
  console.log('C05 compiled HTTP: retry after restart, receipt, missing, stale or unrelated guard rejection, restored account/goal protection and repeated startup passed');
} finally {
  await stop();
  assert.equal(dirname(resolve(dir)), root);
  assert.ok(basename(dir).startsWith('.cleanup-http-'));
  rmSync(dir, { recursive: true, force: true });
}
