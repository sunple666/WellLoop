import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import test from 'node:test';
import express from 'express';
import { createDModule } from '../src/modules/d/module.ts';
import { createDRouter } from '../src/modules/d/router.ts';
import { context, mutableClock, stats, statsProvider } from './d-helpers.ts';

interface Harness {
  base: string;
  server: Server;
  close(): Promise<void>;
}

async function harness(): Promise<Harness> {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(
    createDRouter({
      content: module.content,
      plans: module.plans,
      agent: module.agent,
      resolveUserId: (req) => (req.header('authorization') === 'Bearer test' ? 'u1' : null),
      loadContext: (userId) => (userId === 'u1' ? context() : null),
    }),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return {
    base: `http://127.0.0.1:${address.port}`,
    server,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function call(
  base: string,
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
) {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.auth === false ? {} : { authorization: 'Bearer test' }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

test('M1 D routes require auth and return content only through the gate', async () => {
  const h = await harness();
  try {
    const unauthorized = await call(h.base, '/content/topics', { auth: false });
    assert.equal(unauthorized.status, 401);
    const topics = await call(h.base, '/content/topics');
    assert.equal(topics.status, 200);
    const topicItems = (topics.body.data as { items: Array<{ code: string }> }).items;
    assert.ok(topicItems.some((topic) => topic.code === 'reduce_sedentary'));

    const items = await call(h.base, '/content/items?topic=reduce_sedentary');
    assert.equal(items.status, 200);
    const badTopic = await call(h.base, '/content/items?topic=DROP%20TABLE');
    assert.equal(badTopic.status, 400);
    assert.equal((badTopic.body.error as { code: string }).code, 'VALIDATION_ERROR');
  } finally {
    await h.close();
  }
});

test('initial plan, confirm, current plan and request lookup round-trip', async () => {
  const h = await harness();
  try {
    const created = await call(h.base, '/agent/initial-plan', { method: 'POST', body: {} });
    assert.equal(created.status, 200);
    const draft = (created.body.data as { draft: { id: string; source: string; templates: unknown[] } })
      .draft;
    assert.equal(draft.source, 'rule_template');
    assert.ok(draft.templates.length >= 3);

    const fetched = await call(h.base, `/drafts/${draft.id}`);
    assert.equal(fetched.status, 200);

    const confirmed = await call(h.base, '/plans/confirm', {
      method: 'POST',
      body: { draftId: draft.id, requestId: 'req-http-1', dataGeneration: 0 },
    });
    assert.equal(confirmed.status, 200);
    const plan = (confirmed.body.data as { plan: { id: string; version: number } }).plan;
    assert.equal(plan.version, 1);

    const current = await call(h.base, '/plans/current');
    assert.deepEqual((current.body.data as { plan: unknown }).plan, plan);
    const request = await call(h.base, '/requests/req-http-1');
    assert.equal(request.status, 200);
    assert.deepEqual((request.body.data as { plan: unknown }).plan, plan);

    const missing = await call(h.base, '/requests/missing');
    assert.equal(missing.status, 404);
    assert.equal((missing.body.error as { code: string }).code, 'REQUEST_NOT_FOUND');

    const badConfirm = await call(h.base, '/plans/confirm', {
      method: 'POST',
      body: { draftId: draft.id, requestId: '', dataGeneration: 0 },
    });
    assert.equal(badConfirm.status, 400);
  } finally {
    await h.close();
  }
});

test('settings are required before generating a plan', async () => {
  const clock = mutableClock();
  const module = createDModule({ stats: statsProvider(stats()), clock: clock.clock });
  const app = express();
  app.use(express.json());
  app.use(
    createDRouter({
      content: module.content,
      plans: module.plans,
      agent: module.agent,
      resolveUserId: () => 'u1',
      loadContext: () => null,
    }),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  try {
    const response = await call(`http://127.0.0.1:${address.port}`, '/agent/initial-plan', {
      method: 'POST',
      body: {},
    });
    assert.equal(response.status, 409);
    assert.equal((response.body.error as { code: string }).code, 'SETTINGS_REQUIRED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
