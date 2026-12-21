/// <reference types="node" />

import assert from 'node:assert/strict';
import test from 'node:test';
import type { Session } from '../src/lib/session.ts';

process.env.EXPO_PUBLIC_API_URL = 'https://api.example.invalid';
const { createSessionStore } = await import('../src/lib/session.ts');

function sessionFor(id: string): Session {
  return {
    sessionToken: `fixture-${id}`,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    user: { id, email: `${id}@example.invalid` },
    dataGeneration: 0,
  };
}

function setup(initial: Session | null) {
  let persisted = initial;
  const store = createSessionStore({
    async read() { return persisted; },
    async write(session) { persisted = session; },
    async remove() { persisted = null; },
  });
  return { store, persisted: () => persisted };
}

const unauthorized = () => Response.json({
  ok: false, error: { code: 'UNAUTHENTICATED', message: 'Unauthorized' },
}, { status: 401 });

test('protected 401 clears the restored session and account data', async t => {
  const old = sessionFor('old');
  const { store, persisted } = setup(old);
  const cleaned: string[] = [];
  store.registerAccountCleanup(async userId => { cleaned.push(userId); });
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://api.example.invalid/today');
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer fixture-old');
    return unauthorized();
  });
  await store.restore();
  assert.equal(store.getState().status, 'signedIn');
  await assert.rejects(store.request('/today'), { code: 'UNAUTHENTICATED' });
  assert.equal(persisted(), null);
  assert.deepEqual(cleaned, ['old']);
  assert.deepEqual(store.getState(), { status: 'signedOut', reason: 'expired' });
});

test('a delayed 401 from the previous session cannot sign out the new account', async t => {
  const { store, persisted } = setup(sessionFor('old'));
  const delayed = Promise.withResolvers<Response>();
  t.mock.method(globalThis, 'fetch', () => delayed.promise);
  await store.restore();
  const oldRequest = store.request('/today');
  await store.clearSession();
  await store.setSession(sessionFor('new'));
  delayed.resolve(unauthorized());
  await assert.rejects(oldRequest, { code: 'SESSION_CHANGED' });
  assert.equal(persisted()?.user.id, 'new');
  assert.equal(store.getState().status, 'signedIn');
});

test('a failed cleanup can be retried without restoring the old session', async () => {
  const { store, persisted } = setup(sessionFor('old'));
  let attempts = 0;
  store.registerAccountCleanup(async () => {
    if (++attempts === 1) throw new Error('Temporary storage failure');
  });
  await store.restore();
  await assert.rejects(store.clearSession(), { code: 'SESSION_CLEANUP_FAILED' });
  assert.equal(store.getState().status, 'error');
  assert.equal(persisted(), null);
  await store.restore();
  assert.equal(attempts, 2);
  assert.equal(store.getState().status, 'signedOut');
});

test('wrong reauthentication password preserves the signed in account', async t => {
  const { store } = setup(sessionFor('current'));
  await store.restore();
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Wrong password' },
  }, { status: 401 }));
  await assert.rejects(store.request('/auth/reauth', { method: 'POST' }), { code: 'INVALID_CREDENTIALS' });
  assert.equal(store.getState().status, 'signedIn');
});
