import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createBackend } from '../src/app.ts';
import { openDatabase } from '../src/db/database.ts';
import { createDIntegration } from '../src/modules/d/sqlite/integration.ts';
import { createRecordEventDispatcher } from '../src/modules/records/outbox.ts';
import { readEvidenceRevision } from '../src/modules/stats/evidence.ts';

test('C/D joint flow: content, settings gate, plan, today, records, events, postpone, feedback, clear', async t => {
  const db = openDatabase(':memory:');
  let time = Date.parse('2026-12-08T08:00:00.000Z'); // 16:00 Asia/Shanghai
  const now = () => time;
  const d = createDIntegration(db, { now });
  const { app, cleanup } = createBackend(db, now, {
    settingsDependencies: d.settingsDependencies,
    planDependencies: d.planDependencies,
    feedbackDependencies: d.feedbackDependencies,
    cleanupDependencies: d.cleanupDependencies,
    dRouter: d.router,
  });
  const dispatcher = createRecordEventDispatcher(db, d.recordConsumer, now);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  let auth = '';
  async function call(path: string, options: { method?: string; body?: unknown; expect?: number; header?: string } = {}) {
    const response = await fetch(base + path, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(options.header ?? auth ? { Authorization: options.header ?? auth } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const body = await response.json();
    assert.equal(response.status, options.expect ?? 200, `${path} ${JSON.stringify(body)}`);
    return body.ok ? body.data : body.error;
  }

  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() + 'Aa9!' };
  const session = await call('/auth/register', { method: 'POST', body: credentials, expect: 201 });
  auth = 'Bearer ' + session.sessionToken;

  assert.deepEqual(await call('/events'), { events: [] });
  const topics = await call('/content/topics');
  assert.ok(topics.items.some((item: { code: string }) => item.code === 'reduce_sedentary'));
  const items = await call('/content/items?topic=reduce_sedentary');
  assert.equal(items.items.length, 4);

  const goal = await call('/goal', {
    method: 'PUT',
    body: { goalCode: 'reduce_sedentary', baseRevision: 0 },
  });
  assert.equal(goal.goal.revision, 1);
  const preferences = await call('/preferences', {
    method: 'PUT',
    body: {
      baseRevision: 0,
      timezone: 'Asia/Shanghai',
      reminderLimit: 3,
      quietHours: null,
      availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '18:00', end: '20:00' }],
    },
  });
  assert.equal(preferences.preferences.revision, 1);

  const beforePlan = await call('/today');
  assert.equal(beforePlan.plan, null);
  assert.deepEqual(beforePlan.instances, []);

  const generated = await call('/agent/initial-plan', { method: 'POST', body: {} });
  const draft = generated.draft;
  assert.equal(draft.source, 'rule_template');
  assert.ok(draft.templates.length >= 3 && draft.templates.length <= 7);
  const fetchedDraft = await call('/drafts/' + draft.id);
  assert.equal(fetchedDraft.draft.status, 'ready');

  const confirmRequestId = randomUUID();
  const confirmed = await call('/plans/confirm', {
    method: 'POST',
    body: { draftId: draft.id, requestId: confirmRequestId, dataGeneration: 0 },
  });
  assert.equal(confirmed.plan.version, 1);
  const planId = confirmed.plan.id;
  assert.equal((await call('/plans/current')).plan.id, planId);
  assert.equal(readEvidenceRevision(db, session.user.id), 1);

  const gate = await call('/goal', {
    method: 'PUT',
    body: { goalCode: 'reduce_sedentary', baseRevision: 1 },
    expect: 409,
  });
  assert.equal(gate.code, 'PLAN_CHANGE_REQUIRED');

  const today = await call('/today?date=2026-12-08');
  assert.equal(today.plan.id, planId);
  assert.equal(today.instances.length, 4);
  const first = today.instances[0];

  const completed = await call('/records/sync', {
    method: 'POST',
    body: {
      operationId: randomUUID(),
      instanceId: first.id,
      baseRevision: 0,
      dataGeneration: 0,
      status: 'completed',
      reasonCode: null,
      postponedTo: null,
      recordedAt: new Date(time).toISOString(),
    },
  });
  assert.equal(completed.instance.record.status, 'completed');
  assert.equal(completed.evidenceRevision, 2);
  assert.equal((await call('/today?date=2026-12-08')).instances[0].record.status, 'completed');
  assert.deepEqual(dispatcher.drain(), { delivered: 1, retried: 0, cancelled: 0 });
  assert.equal(
    db.prepare('SELECT count(*) AS n FROM d_accountability_counters WHERE user_id = ?').get(session.user.id)!.n,
    1,
  );

  for (const instance of today.instances.slice(1)) {
    await call('/records/sync', {
      method: 'POST',
      body: {
        operationId: randomUUID(),
        instanceId: instance.id,
        baseRevision: 0,
        dataGeneration: 0,
        status: 'skipped',
        reasonCode: 'forgot',
        postponedTo: null,
        recordedAt: new Date(time).toISOString(),
      },
    });
    assert.equal(dispatcher.drain().delivered, 1);
  }
  const events = db
    .prepare('SELECT triggers_json FROM d_accountability_event WHERE user_id = ?')
    .all(session.user.id);
  assert.equal(events.length, 1);
  assert.ok(String(events[0].triggers_json).includes('skip_threshold'));

  const tomorrow = await call('/today?date=2026-12-09');
  const future = tomorrow.instances[0];
  const postponedTo = '2026-12-09T11:00:00.000Z'; // 19:00 Asia/Shanghai
  const postponed = await call('/records/sync', {
    method: 'POST',
    body: {
      operationId: randomUUID(),
      instanceId: future.id,
      baseRevision: 0,
      dataGeneration: 0,
      status: 'postponed',
      reasonCode: null,
      postponedTo,
      recordedAt: new Date(time).toISOString(),
    },
  });
  assert.equal(postponed.instance.scheduledAt, postponedTo);
  assert.equal(postponed.instance.dueAt, new Date(Date.parse(postponedTo) + future.action.durationMinutes * 60000).toISOString());
  const afterTomorrow = await call('/today?date=2026-12-09');
  const moved = afterTomorrow.instances.find((item: { id: string }) => item.id === future.id);
  assert.equal(moved.scheduledAt, postponedTo);
  assert.equal(moved.record.status, 'postponed');
  assert.equal(
    db.prepare('SELECT count(*) AS n FROM d_instance_override WHERE user_id = ? AND instance_id = ?').get(session.user.id, future.id)!.n,
    1,
  );

  time = Date.parse('2026-12-08T11:00:00.000Z'); // 19:00 local
  const week = await call('/stats/week?weekStart=2026-12-07');
  assert.equal(week.dueCount, 4);
  assert.equal(week.completedCount, 1);
  assert.equal(week.completionRate, 0.25);

  const feedback = await call('/stats/feedback');
  assert.equal(feedback.shownCount, 0);
  assert.equal(feedback.deferRate, null);
  assert.equal(feedback.acceptRate, null);

  const pending = (await call('/events')).events;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].prompted, false);
  assert.equal(pending[0].status, 'pending');
  const path = '/events/' + pending[0].id;
  await call(path + '/resolve', { body: { decision: 'keep', reasonCode: null }, expect: 400 });
  assert.equal((await call(path + '/defer', { body: {} })).event.status, 'deferred');
  const report = { displayed: true, response: 'deferred' };
  await call(path + '/feedback', { body: report });
  await call(path + '/feedback', { body: report });
  assert.equal((await call('/stats/feedback')).shownCount, 1);
  await call(path + '/resolve', { body: { decision: 'keep', reasonCode: 'other' }, expect: 400 });
  const keep = { decision: 'keep', reasonCode: 'other', note: '近期临时出差' };
  assert.equal((await call(path + '/resolve', { body: keep })).event.status, 'resolved');
  assert.equal((await call('/events')).events[0].status, 'resolved');
  await call(path + '/resolve', { body: { decision: 'pause', reasonCode: null }, expect: 400 });

  for (const decision of ['adjust', 'pause']) {
    for (let i = 0; i < 3; i++) d.events.onRecord({
      userId: session.user.id, goalId: goal.goal.id, operationId: randomUUID(), status: 'skipped', at: new Date(time),
    });
    const next = d.events.listEvents(session.user.id).find(item => item.status === 'pending');
    assert.ok(next);
    const url = '/events/' + next.id;
    await call(url + '/feedback', { body: { displayed: true, response: 'closed' } });
    assert.equal(d.events.listEvents(session.user.id).find(item => item.id === next.id)?.status, 'pending');
    await call(url + '/resolve', { body: { decision, reasonCode: null } });
    assert.equal(d.plans.getCurrentPlan(session.user.id)?.status, decision === 'pause' ? 'paused' : 'active');
  }

  const proof = await call('/auth/reauth', {
    method: 'POST',
    body: { password: credentials.password, scope: 'goal', dataGeneration: 0 },
  });
  const cleared = await call('/data/clear', {
    method: 'POST',
    body: {
      requestId: proof.requestId,
      cleanupToken: proof.cleanupToken,
      scope: 'goal',
      dataGeneration: 0,
      confirm: true,
    },
  });
  assert.equal(cleared.state, 'completed');
  for (const table of ['d_plan', 'd_plan_draft', 'd_plan_audit', 'd_accountability_event', 'd_instance_override']) {
    assert.equal(
      db.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id = ?`).get(session.user.id)!.n,
      0,
      table,
    );
  }
  const afterClear = await call('/data');
  assert.equal(afterClear.dataGeneration, 1);
  assert.equal(afterClear.goal, null);
  assert.equal(afterClear.plan, null);
  const reconfigured = await call('/goal', {
    method: 'PUT',
    body: { goalCode: 'regular_breaks', baseRevision: 0, dataGeneration: 1 },
  });
  assert.equal(reconfigured.goal.goalCode, 'regular_breaks');
});
