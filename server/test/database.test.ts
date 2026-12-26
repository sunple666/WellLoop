import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDatabase, migrationsDirectory, serverDirectory, runMigrations, withTransaction } from '../src/db/database.ts';
import { createAuthService } from '../src/modules/auth/service.ts';

function temporaryDirectory() {
  const root = resolve(serverDirectory, 'data');
  const path = mkdtempSync(join(root, '.c01-test-'));
  return { path, remove() {
    assert.equal(resolve(dirname(path)), root);
    assert.ok(basename(path).startsWith('.c01-test-'));
    rmSync(path, { recursive: true, force: true });
  } };
}
const credentials = { email: 'persistent@example.test', password: 'Local-persistence-9!' };

test('database, hashed credentials, session and throttling survive reopening and process restart', async () => {
  const temp = temporaryDirectory();
  const path = join(temp.path, 'test.sqlite');
  let db = openDatabase(path);
  try {
    const now = () => Date.UTC(2026, 11, 10);
    const auth = createAuthService(db, now);
    const session = await auth.register(credentials, 'local');
    // Nine failures plus registration exhaust the shared account budget.
    for (let i = 0; i < 9; i++) {
      await assert.rejects(auth.login({ ...credentials, password: 'wrong-password' }, 'local'), { code: 'INVALID_CREDENTIALS' });
    }
    db.close();
    db = openDatabase(path);
    const reopened = createAuthService(db, now);
    assert.equal(reopened.authenticate(session.sessionToken).user.id, session.user.id);
    await assert.rejects(reopened.login(credentials, 'new-ip'), { code: 'RATE_LIMITED' });
    db.close();
    const moduleUrl = new URL('../src/db/database.ts', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
      `import {openDatabase} from ${JSON.stringify(moduleUrl)};
       const db=openDatabase(process.env.C01_TEST_DATABASE);
       if(db.prepare('SELECT count(*) AS n FROM users').get().n!==1) process.exitCode=1;
       if(db.prepare('SELECT count(*) AS n FROM sessions').get().n!==1) process.exitCode=1;
       db.close();`], { env: { ...process.env, C01_TEST_DATABASE: path }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    db = openDatabase(path);
    const later = createAuthService(db, () => now() + 900000);
    const login = await later.login(credentials, 'local');
    assert.throws(() => later.authenticate(session.sessionToken), { code: 'UNAUTHENTICATED' });
    later.logout(login.sessionToken);
    db.close();
    db = openDatabase(path);
    assert.throws(() => createAuthService(db, now).authenticate(login.sessionToken), { code: 'UNAUTHENTICATED' });
  } finally { if (db.isOpen) db.close(); temp.remove(); }
});

test('migrations are repeatable; transactions roll back and forbid nested/async work', () => {
  const db = openDatabase(':memory:');
  try {
    runMigrations(db);
    assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get()!.n, 10);
    assert.equal(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys, 1);
    assert.throws(() => withTransaction(db, tx => {
      tx.exec("INSERT INTO users VALUES ('rollback', 'r@example.test', 'test-only', 0, 0)");
      throw new Error('rollback');
    }), /rollback/);
    assert.equal(db.prepare('SELECT count(*) AS n FROM users').get()!.n, 0);
    assert.throws(() => withTransaction(db, () => withTransaction(db, () => 1)), /Nested/);
    assert.throws(() => withTransaction(db, async () => 1), /synchronous/);
    assert.throws(() => withTransaction(db, () => Promise.resolve(1)), /synchronous/);
    assert.equal(db.isTransaction, false);
    withTransaction(db, tx => {
      tx.exec("INSERT INTO users VALUES ('kept', 'k@example.test', 'test-only', 0, 0)");
      tx.exec("INSERT INTO sessions VALUES ('test-digest', 'kept', 100, 0)");
    });
    db.prepare('DELETE FROM users WHERE id = ?').run('kept');
    assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get()!.n, 0);
  } finally { db.close(); }
});

test('migration failures roll back D tables and tracking; edited/missing migrations are refused', () => {
  const temp = temporaryDirectory();
  const base = '202612100001_C_auth.sql';
  copyFileSync(join(migrationsDirectory, base), join(temp.path, base));
  const db = openDatabase(':memory:', temp.path);
  try {
    const next = join(temp.path, '202612100002_D_example.sql');
    writeFileSync(next, 'CREATE TABLE d_example (id TEXT); INVALID SQL;');
    assert.throws(() => runMigrations(db, temp.path));
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='d_example'").get(), undefined);
    assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get()!.n, 1);
    writeFileSync(next, 'CREATE TABLE d_example (id TEXT);');
    runMigrations(db, temp.path);
    runMigrations(db, temp.path);
    assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get()!.n, 2);
    writeFileSync(next, 'CREATE TABLE changed (id TEXT);');
    assert.throws(() => runMigrations(db, temp.path), /modified/);
    rmSync(next);
    assert.throws(() => runMigrations(db, temp.path), /missing/);
  } finally { db.close(); temp.remove(); }
});
