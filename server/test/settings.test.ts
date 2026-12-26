import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { PutPreferencesRequest } from '@wellloop/contracts/types';
import { createApp } from '../src/app.ts';
import { migrationsDirectory, openDatabase, serverDirectory, withTransaction } from '../src/db/database.ts';
import { ApiError } from '../src/lib/errors.ts';
import { createAuthService } from '../src/modules/auth/service.ts';
import { createSettingsService, readSettingsContext } from '../src/modules/settings/service.ts';
import type { SettingsDependencies } from '../src/modules/settings/service.ts';

const preferenceInput: PutPreferencesRequest = {
  baseRevision: 0, timezone: 'Asia/Shanghai', reminderLimit: 3,
  availableSlots: [{ weekdays: [1, 2, 3, 4, 5], start: '18:00', end: '20:00' }],
  quietHours: { start: '22:00', end: '07:00' },
};
// These goal codes/plan states are test doubles, never production content or plans.
function fixture(db = openDatabase(':memory:')) {
  db.prepare('INSERT INTO users VALUES (?, ?, ?, 0, 0)').run('a', 'a@example.test', 'test-only');
  db.prepare('INSERT INTO users VALUES (?, ?, ?, 0, 0)').run('b', 'b@example.test', 'test-only');
  const plans = new Map<string, 'active' | 'paused'>();
  const approved = new Set(['test-move', 'test-rest']);
  const dependencies: SettingsDependencies = {
    hasCurrentPlan(connection, userId) {
      assert.equal(connection, db);
      assert.equal(connection.isTransaction, true);
      return plans.has(userId);
    },
    isApprovedGoalCode(connection, goalCode) {
      assert.equal(connection, db);
      assert.equal(connection.isTransaction, true);
      return approved.has(goalCode);
    },
  };
  return { db, plans, approved, dependencies, settings: createSettingsService(db, dependencies) };
}
async function serve(db: ReturnType<typeof openDatabase>, dependencies?: SettingsDependencies) {
  const server = createApp(db, Date.now, dependencies).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  return {
    async request(path: string, method = 'GET', body?: unknown, token?: string) {
      const response = await fetch(url + path, { method, headers: {
        'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
      }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, body: await response.json(), headers: response.headers };
    },
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}

test('settings HTTP: authenticated empty states, save/read, conflicts, concurrent writers and account isolation', async () => {
  const f = fixture();
  const auth = createAuthService(f.db);
  const a = await auth.register({ email: 'http-a@example.test', password: 'Local-test-password-9!' }, 'local');
  const b = await auth.register({ email: 'http-b@example.test', password: 'Local-test-password-9!' }, 'local');
  const http = await serve(f.db, f.dependencies);
  try {
    for (const path of ['/goal', '/preferences']) {
      for (const method of ['GET', 'PUT']) {
        const missing = await http.request(path, method, method === 'PUT' ? {} : undefined);
        assert.equal(missing.status, 401);
        assert.equal(missing.body.error.code, 'UNAUTHENTICATED');
      }
      const empty = await http.request(path, 'GET', undefined, a.sessionToken);
      assert.equal(empty.status, 200);
      assert.deepEqual(empty.body.data, path === '/goal' ? { goal: null } : { preferences: null });
      assert.equal(empty.headers.get('cache-control'), 'no-store');
    }
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM goals').get()!.n, 0);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM preferences').get()!.n, 0);
    const initial = await http.request('/goal', 'PUT', { goalCode: 'test-move', baseRevision: 0 }, a.sessionToken);
    assert.equal(initial.status, 200);
    const goal = initial.body.data.goal;
    assert.equal(goal.status, 'active');
    assert.equal(goal.revision, 1);
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    const writes = await Promise.all(['test-move', 'test-rest'].map(goalCode =>
      http.request('/goal', 'PUT', { goalCode, baseRevision: 1 }, a.sessionToken)));
    assert.deepEqual(writes.map(result => result.status).sort(), [200, 409]);
    const winner = writes.find(result => result.status === 200)!.body.data.goal;
    const loser = writes.find(result => result.status === 409)!;
    assert.equal(winner.id, goal.id);
    assert.equal(winner.revision, 2);
    assert.equal(loser.body.error.code, 'REVISION_CONFLICT');
    assert.deepEqual(loser.body.error.details, { currentGoal: winner });
    assert.deepEqual((await http.request('/goal', 'GET', undefined, a.sessionToken)).body.data, { goal: winner });

    const prefs = await http.request('/preferences', 'PUT', preferenceInput, a.sessionToken);
    assert.equal(prefs.status, 200);
    assert.equal(prefs.body.data.preferences.revision, 1);
    const preferenceWrites = await Promise.all([0, 10].map(reminderLimit =>
      http.request('/preferences', 'PUT', { ...preferenceInput, baseRevision: 1, reminderLimit }, a.sessionToken)));
    assert.deepEqual(preferenceWrites.map(result => result.status).sort(), [200, 409]);
    const currentPreferences = preferenceWrites.find(result => result.status === 200)!.body.data.preferences;
    assert.equal(currentPreferences.revision, 2);
    assert.deepEqual(preferenceWrites.find(result => result.status === 409)!.body.error.details, { currentPreferences });

    assert.deepEqual((await http.request('/goal', 'GET', undefined, b.sessionToken)).body.data, { goal: null });
    assert.deepEqual((await http.request('/preferences', 'GET', undefined, b.sessionToken)).body.data, { preferences: null });
    const bConflict = await http.request('/goal', 'PUT', { goalCode: 'test-move', baseRevision: 2 }, b.sessionToken);
    assert.equal(bConflict.status, 409);
    assert.deepEqual(bConflict.body.error.details, { currentGoal: null });
    for (const [path, body] of [
      ['/goal', { goalCode: 'test-rest', baseRevision: 2, userId: a.user.id }],
      ['/preferences', { ...preferenceInput, userId: a.user.id }],
    ] as const) {
      assert.equal((await http.request(path, 'PUT', body, b.sessionToken)).status, 400);
    }
    const bGoal = await http.request('/goal', 'PUT', { goalCode: 'test-rest', baseRevision: 0 }, b.sessionToken);
    assert.equal(bGoal.status, 200);
    assert.notEqual(bGoal.body.data.goal.id, goal.id);
    assert.deepEqual(readSettingsContext(f.db, a.user.id), { goal: winner, preferences: currentPreferences, dataGeneration: 0 });
    const unknownCode = await http.request('/goal', 'PUT', { goalCode: 'unknown', baseRevision: 2 }, a.sessionToken);
    assert.equal(unknownCode.status, 400);
    assert.equal(unknownCode.body.error.code, 'VALIDATION_ERROR');
    assert.equal((await http.request('/preferences', 'PUT', { ...preferenceInput, timezone: '+08:00' }, b.sessionToken)).status, 400);
    f.plans.set(a.user.id, 'active');
    for (const [path, body] of [
      ['/goal', { goalCode: 'test-rest', baseRevision: 2 }],
      ['/preferences', { ...preferenceInput, baseRevision: 2 }],
    ] as const) {
      const blocked = await http.request(path, 'PUT', body, a.sessionToken);
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.error.code, 'PLAN_CHANGE_REQUIRED');
    }
    auth.logout(a.sessionToken);
    assert.equal((await http.request('/goal', 'GET', undefined, a.sessionToken)).status, 401);
  } finally { await http.close(); f.db.close(); }
});

test('goal input and current approval are validated without changing revisions or duplicating a goal', () => {
  const f = fixture();
  try {
    for (const input of [undefined, null, [], {}, 'text',
      { goalCode: '', baseRevision: 0 }, { goalCode: ' test-move', baseRevision: 0 },
      { goalCode: 1, baseRevision: 0 }, { goalCode: 'test-move', baseRevision: '0' },
      ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1].map(baseRevision => ({ goalCode: 'test-move', baseRevision })),
      ...['id', 'revision', 'status', 'userId', 'autonomy'].map(key => ({ goalCode: 'test-move', baseRevision: 0, [key]: 'forged' })),
      { goalCode: 'unknown', baseRevision: 0 }]) {
      assert.throws(() => f.settings.putGoal('a', input), { code: 'VALIDATION_ERROR' });
    }
    assert.equal(f.settings.getGoal('a'), null);
    const first = f.settings.putGoal('a', { goalCode: 'test-move', baseRevision: 0 });
    f.approved.delete('test-rest');
    assert.throws(() => f.settings.putGoal('a', { goalCode: 'test-rest', baseRevision: 1 }), { code: 'VALIDATION_ERROR' });
    assert.deepEqual(f.settings.getGoal('a'), first);
    const second = f.settings.putGoal('a', { goalCode: 'test-move', baseRevision: 1 });
    assert.equal(second.id, first.id);
    assert.equal(second.revision, 2);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM goals').get()!.n, 1);
    assert.equal(readSettingsContext(f.db, 'a').dataGeneration, 0);
  } finally { f.db.close(); }
});

test('preferences reject malformed, overlapping and cross-day slots; permit adjacency and overnight quiet hours', () => {
  const f = fixture();
  try {
    const invalid = [undefined, null, [], {}, 'text',
      ...Object.keys(preferenceInput).map(key => Object.fromEntries(Object.entries(preferenceInput).filter(([name]) => name !== key))),
      ...['revision', 'userId', 'autonomyLevel'].map(key => ({ ...preferenceInput, [key]: 'forged' })),
      ...[-1, 11, 0.5, '3', null].map(reminderLimit => ({ ...preferenceInput, reminderLimit })),
      ...[-1, 0.5, '0', Number.MAX_SAFE_INTEGER + 1].map(baseRevision => ({ ...preferenceInput, baseRevision })),
      ...['', 'Mars/Olympus', '+08:00', 'Asia/Shanghai ', 8, null].map(timezone => ({ ...preferenceInput, timezone })),
      ...[[], null, {}, [{ weekdays: [], start: '18:00', end: '20:00' }],
        ...[[1, 1], [0], [8], [1.5], ['1']].map(weekdays => [{ weekdays, start: '18:00', end: '20:00' }]),
        ...['8:00', '24:00', '18:60', 1800].map(start => [{ weekdays: [1], start, end: '20:00' }]),
        [{ weekdays: [1], start: '20:00', end: '20:00' }],
        [{ weekdays: [1], start: '22:00', end: '07:00' }],
        [{ weekdays: [1], start: '18:00', end: '20:00', extra: true }],
        [{ weekdays: [1], start: '18:00', end: '20:00' }, { weekdays: [1, 2], start: '19:00', end: '21:00' }],
      ].map(availableSlots => ({ ...preferenceInput, availableSlots })),
      ...[{}, [], { start: '22:00', end: '22:00' }, { start: '22:00', end: '07:00', extra: true },
        { start: '22:00', end: '24:00' }].map(quietHours => ({ ...preferenceInput, quietHours })),
    ];
    for (const input of invalid) {
      assert.throws(() => f.settings.putPreferences('a', input), { code: 'VALIDATION_ERROR' }, JSON.stringify(input));
    }
    assert.equal(f.settings.getPreferences('a'), null);
    const first = f.settings.putPreferences('a', preferenceInput);
    assert.deepEqual(first.quietHours, { start: '22:00', end: '07:00' });
    const adjacent = [
      { weekdays: [1], start: '19:00', end: '20:00' },
      { weekdays: [2, 1], start: '18:00', end: '19:00' },
    ];
    const next = f.settings.putPreferences('a', { ...preferenceInput, baseRevision: 1,
      timezone: 'UTC', availableSlots: adjacent, quietHours: null, reminderLimit: 0 });
    assert.equal(next.revision, 2);
    assert.equal(next.quietHours, null);
    assert.equal(next.reminderLimit, 0);
    assert.deepEqual(f.settings.getPreferences('a'), next);
    assert.equal(f.settings.putPreferences('a', { ...preferenceInput, baseRevision: 2, reminderLimit: 10 }).reminderLimit, 10);
  } finally { f.db.close(); }
});

test('active and paused formal plans block both settings writes in the same transaction, including first save', () => {
  const f = fixture();
  try {
    const goal = f.settings.putGoal('a', { goalCode: 'test-move', baseRevision: 0 });
    const preferences = f.settings.putPreferences('a', preferenceInput);
    for (const status of ['active', 'paused'] as const) {
      f.plans.set('a', status);
      f.plans.set('b', status);
      assert.throws(() => f.settings.putGoal('a', { goalCode: 'test-rest', baseRevision: 1 }), { code: 'PLAN_CHANGE_REQUIRED' });
      assert.throws(() => f.settings.putPreferences('a', { ...preferenceInput, baseRevision: 1 }), { code: 'PLAN_CHANGE_REQUIRED' });
      assert.throws(() => f.settings.putGoal('b', { goalCode: 'test-rest', baseRevision: 0 }), { code: 'PLAN_CHANGE_REQUIRED' });
      assert.throws(() => f.settings.putPreferences('b', preferenceInput), { code: 'PLAN_CHANGE_REQUIRED' });
      assert.throws(() => f.settings.putGoal('a', { goalCode: 'test-rest', baseRevision: 0 }), { code: 'REVISION_CONFLICT' });
      assert.deepEqual(readSettingsContext(f.db, 'a'), { goal, preferences, dataGeneration: 0 });
      assert.deepEqual(readSettingsContext(f.db, 'b'), { goal: null, preferences: null, dataGeneration: 0 });
    }
  } finally { f.db.close(); }
});

test('unwired and malformed dependency adapters fail closed; HTTP exposes 503 and leaves settings empty', async () => {
  const f = fixture();
  const session = await createAuthService(f.db).register({ email: 'dependency@example.test', password: 'Local-test-password-9!' }, 'local');
  const http = await serve(f.db);
  try {
    for (const [path, input] of [['/goal', { goalCode: 'test-move', baseRevision: 0 }], ['/preferences', preferenceInput]] as const) {
      const result = await http.request(path, 'PUT', input, session.sessionToken);
      assert.equal(result.status, 503);
      assert.equal(result.body.error.code, 'SETTINGS_DEPENDENCY_UNAVAILABLE');
      assert.deepEqual(result.body.error.details, { dependency: 'hasCurrentPlan' });
    }
    const bad = createSettingsService(f.db, { ...f.dependencies, hasCurrentPlan: (() => Promise.resolve(false)) as never });
    assert.throws(() => bad.putPreferences('a', preferenceInput), { code: 'SETTINGS_DEPENDENCY_UNAVAILABLE' });
    const missingContent = createSettingsService(f.db, { ...f.dependencies, isApprovedGoalCode: (() => undefined) as never });
    assert.throws(() => missingContent.putGoal('a', { goalCode: 'test-move', baseRevision: 0 }), { code: 'SETTINGS_DEPENDENCY_UNAVAILABLE' });
    const failed = createSettingsService(f.db, { ...f.dependencies,
      isApprovedGoalCode() { throw new ApiError(503, 'SETTINGS_DEPENDENCY_UNAVAILABLE', '测试依赖失败'); } });
    assert.throws(() => failed.putGoal('a', { goalCode: 'test-move', baseRevision: 0 }), { code: 'SETTINGS_DEPENDENCY_UNAVAILABLE' });
    assert.equal(f.db.isTransaction, false);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM goals').get()!.n, 0);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM preferences').get()!.n, 0);
    assert.deepEqual((await http.request('/goal', 'GET', undefined, session.sessionToken)).body.data, { goal: null });
  } finally { await http.close(); f.db.close(); }
});

test('context reads latest generation within the caller transaction, returns detached data and cascades with account deletion', () => {
  const f = fixture();
  try {
    const goal = f.settings.putGoal('a', { goalCode: 'test-move', baseRevision: 0 });
    const preferences = f.settings.putPreferences('a', preferenceInput);
    assert.throws(() => withTransaction(f.db, tx => {
      tx.prepare('UPDATE users SET data_generation = 4 WHERE id = ?').run('a');
      assert.deepEqual(readSettingsContext(tx, 'a'), { goal, preferences, dataGeneration: 4 });
      throw new Error('rollback test');
    }), /rollback test/);
    assert.equal(readSettingsContext(f.db, 'a').dataGeneration, 0);
    f.db.prepare('UPDATE users SET data_generation = 2 WHERE id = ?').run('a');
    const snapshot = readSettingsContext(f.db, 'a');
    assert.equal(snapshot.dataGeneration, 2);
    snapshot.preferences!.availableSlots[0].weekdays.push(7);
    assert.deepEqual(readSettingsContext(f.db, 'a').preferences, preferences);
    assert.deepEqual(Object.keys(snapshot).sort(), ['dataGeneration', 'goal', 'preferences']);
    f.db.prepare('DELETE FROM users WHERE id = ?').run('a');
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM goals').get()!.n, 0);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM preferences').get()!.n, 0);
    assert.throws(() => readSettingsContext(f.db, 'a'), { code: 'UNAUTHENTICATED' });
    assert.throws(() => f.settings.putGoal('a', { goalCode: 'test-move', baseRevision: 0 }), { code: 'UNAUTHENTICATED' });
  } finally { f.db.close(); }
});

test('database failure rolls back a settings write and its revision', () => {
  const f = fixture();
  try {
    const preferences = f.settings.putPreferences('a', preferenceInput);
    f.db.exec("CREATE TRIGGER test_failure AFTER UPDATE ON preferences BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
    assert.throws(() => f.settings.putPreferences('a', { ...preferenceInput, baseRevision: 1, reminderLimit: 0 }), /test failure/);
    assert.deepEqual(f.settings.getPreferences('a'), preferences);
    assert.equal(f.db.isTransaction, false);
  } finally { f.db.close(); }
});

test('settings persist across reopening and an independent Node process, and a stale writer cannot overwrite', () => {
  const dataDirectory = resolve(serverDirectory, 'data');
  const directory = mkdtempSync(join(dataDirectory, '.c02-test-'));
  const path = join(directory, 'settings.sqlite');
  const f = fixture(openDatabase(path));
  let db = f.db;
  try {
    const goal = f.settings.putGoal('a', { goalCode: 'test-move', baseRevision: 0 });
    const preferences = f.settings.putPreferences('a', preferenceInput);
    db.prepare('UPDATE users SET data_generation = 3 WHERE id = ?').run('a');
    const expected = { goal, preferences, dataGeneration: 3 };
    db.close();
    db = openDatabase(path);
    assert.deepEqual(readSettingsContext(db, 'a'), expected);
    const source = new URL('../src/modules/settings/service.ts', import.meta.url).href;
    const database = new URL('../src/db/database.ts', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
      `import assert from 'node:assert/strict';
       import {openDatabase} from ${JSON.stringify(database)};
       import {readSettingsContext} from ${JSON.stringify(source)};
       const db = openDatabase(process.env.C02_TEST_DATABASE);
       assert.deepEqual(readSettingsContext(db, 'a'), JSON.parse(process.env.C02_EXPECTED));
       db.close();`], { env: { ...process.env, C02_TEST_DATABASE: path, C02_EXPECTED: JSON.stringify(expected) }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    const dependencies: SettingsDependencies = { hasCurrentPlan: () => false, isApprovedGoalCode: () => true };
    const firstConnection = createSettingsService(db, dependencies);
    const otherDb = openDatabase(path);
    try {
      const otherConnection = createSettingsService(otherDb, dependencies);
      const updated = firstConnection.putGoal('a', { goalCode: 'test-rest', baseRevision: 1, dataGeneration: 3 });
      assert.throws(() => otherConnection.putGoal('a', { goalCode: 'test-move', baseRevision: 1, dataGeneration: 3 }), { code: 'REVISION_CONFLICT' });
      assert.deepEqual(otherConnection.getGoal('a'), updated);
    } finally { otherDb.close(); }
  } finally {
    if (db.isOpen) db.close();
    assert.equal(resolve(dirname(directory)), dataDirectory);
    assert.ok(basename(directory).startsWith('.c02-test-'));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('C02 migration upgrades an existing C01 database without changing accounts or sessions', () => {
  const dataDirectory = resolve(serverDirectory, 'data');
  const directory = mkdtempSync(join(dataDirectory, '.c02-upgrade-'));
  const oldMigrations = join(directory, 'old-migrations');
  mkdirSync(oldMigrations);
  const base = '202612100001_C_auth.sql';
  copyFileSync(join(migrationsDirectory, base), join(oldMigrations, base));
  const path = join(directory, 'upgrade.sqlite');
  let db = openDatabase(path, oldMigrations);
  try {
    db.prepare('INSERT INTO users VALUES (?, ?, ?, 2, 0)').run('existing', 'existing@example.test', 'test-hash');
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run('test-digest', 'existing', 999, 0);
    const previous = db.prepare('SELECT * FROM schema_migrations').get();
    db.close();
    db = openDatabase(path);
    assert.deepEqual(db.prepare('SELECT * FROM schema_migrations WHERE name = ?').get(base), previous);
    assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get()!.n, 10);
    assert.equal(db.prepare('SELECT password_hash FROM users WHERE id = ?').get('existing')!.password_hash, 'test-hash');
    assert.equal(db.prepare('SELECT token_hash FROM sessions WHERE user_id = ?').get('existing')!.token_hash, 'test-digest');
    assert.deepEqual(readSettingsContext(db, 'existing'), { goal: null, preferences: null, dataGeneration: 2 });
    const service = createSettingsService(db, { hasCurrentPlan: () => false, isApprovedGoalCode: () => true });
    assert.equal(service.putGoal('existing', { goalCode: 'test-move', baseRevision: 0, dataGeneration: 2 }).revision, 1);
    assert.equal(service.putPreferences('existing', { ...preferenceInput, dataGeneration: 2 }).revision, 1);
  } finally {
    if (db.isOpen) db.close();
    assert.equal(resolve(dirname(directory)), dataDirectory);
    assert.ok(basename(directory).startsWith('.c02-upgrade-'));
    rmSync(directory, { recursive: true, force: true });
  }
});
