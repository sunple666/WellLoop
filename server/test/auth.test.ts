import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import express from 'express';
import { createApp } from '../src/app.ts';
import { openDatabase } from '../src/db/database.ts';
import { createAuthService, parseCredentials } from '../src/modules/auth/service.ts';
import { assertOwnedBy, createAuthRouter, getAuthContext, requireAuth } from '../src/modules/auth/http.ts';
import { onError } from '../src/lib/errors.ts';

const credentials = { email: 'student@example.test', password: '  Local-test-password-9!  ' };
async function serve(app: ReturnType<typeof express>) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) };
}
async function post(url: string, body?: unknown, token?: string) {
  const response = await fetch(url, { method: 'POST', headers: {
    'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json(), headers: response.headers };
}

test('HTTP registration, validation, credential errors and revoked sessions', async () => {
  const db = openDatabase(':memory:');
  const http = await serve(createApp(db));
  try {
    for (const body of [null, [], {}, { ...credentials, userId: 'forged' },
      { email: 'invalid', password: '12345678' }, { ...credentials, password: 'short' },
      { ...credentials, password: 'x'.repeat(129) }]) {
      assert.equal((await post(http.url + '/auth/register', body)).status, 400);
    }
    const first = await post(http.url + '/auth/register', { ...credentials, email: ' STUDENT@EXAMPLE.TEST ' });
    assert.equal(first.status, 201);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(first.body.data).sort(), ['dataGeneration', 'expiresAt', 'sessionToken', 'user']);
    assert.equal(first.body.data.user.email, credentials.email);
    assert.equal(first.body.data.dataGeneration, 0);
    const token = first.body.data.sessionToken;
    const row = db.prepare('SELECT password_hash FROM users').get()!;
    assert.match(String(row.password_hash), /^scrypt\$32768\$8\$3\$/);
    assert.ok(!String(row.password_hash).includes(credentials.password));
    assert.notEqual(db.prepare('SELECT token_hash FROM sessions').get()!.token_hash, token);
    assert.equal((await post(http.url + '/auth/register', credentials)).body.error.code, 'EMAIL_IN_USE');
    const wrong = await post(http.url + '/auth/login', { ...credentials, password: 'wrong-password' });
    const absent = await post(http.url + '/auth/login', { ...credentials, email: 'missing@example.test' });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, absent.body);
    // Password whitespace must not be trimmed.
    assert.equal((await post(http.url + '/auth/login', { ...credentials, password: credentials.password.trim() })).status, 401);
    const login = await post(http.url + '/auth/login', credentials);
    assert.equal(login.status, 200);
    assert.equal((await post(http.url + '/auth/logout', undefined, token)).body.error.code, 'UNAUTHENTICATED');
    const logout = await post(http.url + '/auth/logout', undefined, login.body.data.sessionToken);
    assert.equal(logout.status, 200);
    assert.deepEqual(logout.body.data, { loggedOut: true });
    assert.equal((await post(http.url + '/auth/logout', undefined, login.body.data.sessionToken)).status, 401);
    assert.equal((await post(http.url + '/auth/logout')).status, 401);
    assert.equal((await post(http.url + '/auth/reauth', {})).status, 404);
    const large = await post(http.url + '/auth/register', { ...credentials, password: 'x'.repeat(110000) });
    assert.equal(large.status, 413);
  } finally { await http.close(); db.close(); }
});

test('concurrent registration/login cannot duplicate accounts or active sessions', async () => {
  const db = openDatabase(':memory:');
  try {
    const auth = createAuthService(db);
    const results = await Promise.allSettled([auth.register(credentials, 'local'), auth.register(credentials, 'local')]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const rejected = results.find(r => r.status === 'rejected');
    assert.ok(rejected?.status === 'rejected');
    assert.equal(rejected.reason.code, 'EMAIL_IN_USE');
    const sessions = await Promise.all([auth.login(credentials, 'local'), auth.login(credentials, 'local')]);
    assert.equal(db.prepare('SELECT count(*) AS n FROM users').get()!.n, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get()!.n, 1);
    let accepted = 0;
    for (const session of sessions) {
      try { auth.authenticate(session.sessionToken); accepted++; } catch { /* other login revoked it */ }
    }
    assert.equal(accepted, 1);
  } finally { db.close(); }
});

test('seven-day expiry uses server time with an exact boundary', async () => {
  const db = openDatabase(':memory:');
  let time = Date.UTC(2026, 11, 10);
  try {
    const auth = createAuthService(db, () => time);
    const session = await auth.register(credentials, 'local');
    const expiry = time + 7 * 24 * 60 * 60 * 1000;
    assert.equal(Date.parse(session.expiresAt), expiry);
    time = expiry - 1;
    assert.equal(auth.authenticate(session.sessionToken).user.id, session.user.id);
    time = expiry;
    assert.throws(() => auth.authenticate(session.sessionToken), { code: 'UNAUTHENTICATED' });
  } finally { db.close(); }
});

test('shared authentication/ownership guard protects reads and writes against forged identities', async () => {
  const db = openDatabase(':memory:');
  const auth = createAuthService(db);
  const a = await auth.register(credentials, 'local');
  const b = await auth.register({ ...credentials, email: 'another@example.test' }, 'local');
  db.exec('CREATE TABLE test_notes (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, value TEXT NOT NULL)');
  db.prepare('INSERT INTO test_notes VALUES (?, ?, ?)').run('note-a', a.user.id, 'original');
  const app = express();
  app.use(express.json());
  app.use('/auth', createAuthRouter(auth));
  app.all('/private/:id', requireAuth(auth), (req, res) => {
    const row = db.prepare('SELECT * FROM test_notes WHERE id = ?').get(String(req.params.id));
    assertOwnedBy(row ? String(row.user_id) : undefined, getAuthContext(res));
    if (req.method === 'POST') db.prepare('UPDATE test_notes SET value = ? WHERE id = ?').run('updated', String(req.params.id));
    res.json({ ok: true, data: { value: row!.value } });
  });
  app.use(onError);
  const http = await serve(app);
  try {
    const headers = { Authorization: `Bearer ${b.sessionToken}` };
    const foreign = await fetch(http.url + '/private/note-a', { headers });
    const missing = await fetch(http.url + '/private/missing', { headers });
    assert.equal(foreign.status, 404);
    assert.deepEqual(await foreign.json(), await missing.json());
    const write = await post(http.url + '/private/note-a', { userId: a.user.id }, b.sessionToken);
    assert.equal(write.status, 404);
    assert.equal(db.prepare('SELECT value FROM test_notes').get()!.value, 'original');
    assert.equal((await fetch(http.url + '/private/note-a?sessionToken=' + a.sessionToken)).status, 401);
    assert.equal((await fetch(http.url + '/private/note-a', { headers: { Authorization: 'Bearer forged' } })).status, 401);
    assert.equal((await fetch(http.url + '/private/note-a', { headers: { Authorization: `Bearer ${a.sessionToken}` } })).status, 200);
    assert.equal((await post(http.url + '/private/note-a', {}, a.sessionToken)).status, 200);
    assert.equal(db.prepare('SELECT value FROM test_notes').get()!.value, 'updated');
  } finally { await http.close(); db.close(); }
});

test('HTTP throttling returns 429/Retry-After, ignores forged forwarding headers and resets', async () => {
  const db = openDatabase(':memory:');
  let time = Date.UTC(2026, 11, 10);
  const http = await serve(createApp(db, () => time));
  try {
    const key = createHash('sha256').update('account:' + credentials.email).digest('hex');
    db.prepare('INSERT INTO auth_rate_limits VALUES (?, ?, ?)').run(key, 10, time + 900000);
    const result = await post(http.url + '/auth/login', credentials);
    assert.equal(result.status, 429);
    assert.equal(result.body.error.code, 'RATE_LIMITED');
    assert.equal(result.headers.get('retry-after'), '900');
    time += 900000;
    assert.equal((await post(http.url + '/auth/login', credentials)).status, 401);
    const ipKey = createHash('sha256').update('ip:127.0.0.1').digest('hex');
    db.prepare('UPDATE auth_rate_limits SET attempts = 30 WHERE key_hash = ?').run(ipKey);
    const blocked = await fetch(http.url + '/auth/login', { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Forwarded-For': 'different-address',
    }, body: JSON.stringify({ ...credentials, email: 'different@example.test' }) });
    assert.equal(blocked.status, 429);
  } finally { await http.close(); db.close(); }
});

test('strict credential parsing preserves passwords and rejects malformed values', () => {
  assert.deepEqual(parseCredentials({ ...credentials, email: ' STUDENT@EXAMPLE.TEST ' }), credentials);
  for (const input of [undefined, 'text', { email: 1, password: 2 }, { ...credentials, token: 'extra' }]) {
    assert.throws(() => parseCredentials(input), { code: 'VALIDATION_ERROR' });
  }
});
