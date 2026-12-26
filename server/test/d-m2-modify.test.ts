import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createBackend } from '../src/app.ts';
import { openDatabase } from '../src/db/database.ts';
import { createDIntegration } from '../src/modules/d/sqlite/integration.ts';

test('adjustment preview validates edits and modify decision applies the revised plan', async t => {
  const db = openDatabase(':memory:');
  let time = Date.parse('2026-12-08T08:00:00.000Z');
  const now = () => time;
  const d = createDIntegration(db, { now });
  const { app } = createBackend(db, now, {
    settingsDependencies: d.settingsDependencies,
    planDependencies: d.planDependencies,
    feedbackDependencies: d.feedbackDependencies,
    cleanupDependencies: d.cleanupDependencies,
    dRouter: d.router,
  });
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
  async function call(path: string, options: { method?: string; body?: unknown; expect?: number } = {}) {
    const response = await fetch(base + path, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(auth ? { Authorization: auth } : {}),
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
  await call('/goal', { method: 'PUT', body: { goalCode: 'reduce_sedentary', baseRevision: 0 } });
  await call('/preferences', {
    method: 'PUT',
    body: {
      baseRevision: 0,
      timezone: 'Asia/Shanghai',
      reminderLimit: 3,
      quietHours: null,
      availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '18:00', end: '20:00' }],
    },
  });
  const draft = (await call('/agent/initial-plan', { method: 'POST', body: {} })).draft;
  const plan = (
    await call('/plans/confirm', {
      method: 'POST',
      body: { draftId: draft.id, requestId: randomUUID(), dataGeneration: 0 },
    })
  ).plan;
  const options = await call('/agent/adjustments', { method: 'POST', body: {} });
  const option = options.options[0];
  assert.ok(Array.isArray(option.templates) && option.templates.length >= 3);

  const validPreview = await call('/agent/adjustments/preview', {
    method: 'POST',
    body: { templates: option.templates },
  });
  assert.equal(validPreview.valid, true);
  assert.ok(validPreview.changes.length > 0);
  assert.ok(validPreview.risks.length > 0);

  const invalidTemplates = option.templates.map((template: { actionId: string }, index: number) =>
    index === 0 ? { ...template, startTime: '17:00' } : template,
  );
  const invalidPreview = await call('/agent/adjustments/preview', {
    method: 'POST',
    body: { templates: invalidTemplates },
  });
  assert.equal(invalidPreview.valid, false);
  assert.ok(typeof invalidPreview.invalidReason === 'string');

  const revised = option.templates.map((template: { startTime: string }) => {
    const [hours, minutes] = template.startTime.split(':').map(Number);
    const total = hours * 60 + minutes + 1;
    return { ...template, startTime: `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` };
  });
  const requestId = randomUUID();
  const modified = await call('/plans/decisions', {
    method: 'POST',
    body: { requestId, optionId: option.id, decision: 'modify', reasonCode: null, revised },
  });
  assert.equal(modified.plan.version, plan.version + 1);
  assert.equal(modified.plan.templates[0].startTime, revised[0].startTime);
  assert.equal(modified.requestId, requestId);

  const today = await call('/today?date=2026-12-08');
  assert.equal(today.plan.version, plan.version + 1);
  assert.ok(today.instances.length >= 1);
  time = Date.parse('2026-12-08T11:00:00.000Z'); // 19:00 Asia/Shanghai, all today's instances due
  const completed = await call('/records/sync', {
    method: 'POST',
    body: {
      operationId: randomUUID(),
      instanceId: today.instances[0].id,
      baseRevision: 0,
      dataGeneration: 0,
      status: 'completed',
      reasonCode: null,
      postponedTo: null,
      recordedAt: new Date(time).toISOString(),
    },
  });
  assert.equal(completed.instance.record.status, 'completed');
  const feedback = await call('/stats/feedback?from=2026-12-07&to=2026-12-14');
  assert.equal(feedback.acceptedCount, 1);
  assert.ok(feedback.followUpDueCount >= 1);
  assert.equal(feedback.followUpCompletedCount, 1);
  assert.equal(feedback.followUpCompletionRate, 1 / feedback.followUpDueCount);
});
