import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createBackend } from '../src/app.ts';
import { openDatabase } from '../src/db/database.ts';
import { createDIntegration } from '../src/modules/d/sqlite/integration.ts';

test('WellLoop: multi-user review, preferences and matched follow-up windows', async (t) => {
  const db = openDatabase(':memory:');
  let time = 0;
  const now = () => time;
  const d = createDIntegration(db, { now, model: null });
  const { app } = createBackend(db, now, {
    settingsDependencies: d.settingsDependencies,
    planDependencies: d.planDependencies,
    feedbackDependencies: d.feedbackDependencies,
    cleanupDependencies: d.cleanupDependencies,
    dRouter: d.router,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    db.close();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = 'http://127.0.0.1:' + addr.port;
  let auth = '';
  async function call(path: string, body?: unknown, method = body ? 'POST' : 'GET', status?: number) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(auth ? { Authorization: auth } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    assert.equal(
      status ? response.status === status : response.ok,
      true,
      path + JSON.stringify(result).slice(0, 250),
    );
    return result.data;
  }
  const day = (n: number, hour = 9) => Date.UTC(2026, 11, n, hour - 8);
  let foreignId = '';
  for (const persona of ['time_conflict', 'too_tired', 'keep_frequency']) {
    time = day(6);
    auth = '';
    const credentials = { email: randomUUID() + '@example.test', password: randomUUID() + 'Aa9!' };
    async function login() {
      auth = 'Bearer ' + (await call('/auth/login', credentials)).sessionToken;
    }
    auth = 'Bearer ' + (await call('/auth/register', credentials)).sessionToken;
    await call('/goal', { goalCode: 'reduce_sedentary', baseRevision: 0 }, 'PUT');
    await call(
      '/preferences',
      {
        baseRevision: 0,
        timezone: 'Asia/Shanghai',
        reminderLimit: 3,
        quietHours: null,
        availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '18:00', end: '20:00' }],
      },
      'PUT',
    );
    const { draft } = await call('/agent/initial-plan', {});
    await call('/plans/confirm', { draftId: draft.id, requestId: randomUUID(), dataGeneration: 0 });
    const reason = persona === 'keep_frequency' ? 'forgot' : persona;
    async function recordDay(n: number, limit: number) {
      time = day(n, 21);
      if (n === 12 || n === 18) await login();
      const { instances } = await call('/today');
      for (const [index, item] of instances.entries()) {
        const done = index < limit;
        await call('/records/sync', {
          operationId: randomUUID(),
          instanceId: item.id,
          baseRevision: 0,
          dataGeneration: 0,
          status: done ? 'completed' : 'skipped',
          reasonCode: done ? null : reason,
          postponedTo: null,
          recordedAt: new Date(time).toISOString(),
        });
      }
    }
    for (let n = 7; n <= 13; n++) await recordDay(n, persona === 'too_tired' ? 1 : 2);
    const review = await call('/agent/weekly-review', {});
    assert.ok(review.stats.validRecordCount >= 3);
    await call('/barriers/confirm', {
      analysisId: review.analysisId,
      reasonCode: reason,
      isCorrection: true,
    });
    const insights = await call('/review/insights');
    assert.equal(insights.impact, null);
    assert.ok(insights.feedback.every((entry: any) => entry.reason === reason));
    if (foreignId) await call('/review/feedback/' + foreignId, { action: 'remove' }, 'POST', 404);
    foreignId = insights.feedback.at(-1).id;
    time = day(14);
    let { options } = await call('/agent/adjustments', {});
    if (persona === 'keep_frequency') {
      const reduce = options.find((option: any) => option.title.includes('少安排'));
      await call('/plans/decisions', {
        requestId: randomUUID(),
        optionId: reduce.id,
        decision: 'reject',
        reasonCode: persona,
      });
      options = (await call('/agent/adjustments', {})).options;
      assert.ok(options.every((o: any) => !o.title.includes('少安排')));
    }
    const selected = options[0];
    assert.match(selected.title, persona === 'too_tired' ? /少安排/ : /后移|提前/);
    await call('/plans/decisions', {
      requestId: randomUUID(),
      optionId: selected.id,
      decision: 'accept',
      reasonCode: null,
    });
    const initial = (await call('/review/insights')).impact;
    assert.equal(initial.days, 0);
    assert.equal(initial.after, null);
    for (let n = 15; n <= 21; n++)
      await recordDay(n, persona === 'time_conflict' ? 4 : persona === 'too_tired' ? 2 : 1);
    time = day(22);
    const { impact, feedback } = await call('/review/insights');
    if (process.env.WELLLOOP_POC_SNAPSHOT === '1') {
      console.log('SNAPSHOT ' + JSON.stringify({ persona, impact, feedback, options }));
    }
    assert.equal(impact.days, 7);
    assert.equal(impact.before.due, 28);
    assert.equal(impact.after.due, persona === 'too_tired' ? 27 : 28);
    assert.equal(impact.before.completed, persona === 'too_tired' ? 7 : 14);
    assert.equal(impact.after.completed, persona === 'time_conflict' ? 28 : persona === 'too_tired' ? 14 : 7);
    assert.equal(impact.after.skipped, impact.after.due - impact.after.completed);
    assert.equal(impact.after.activeDays, 7);
    console.log(
      JSON.stringify({
        persona,
        choice: selected.title,
        why: selected.rationale,
        before: impact.before,
        after: impact.after,
      }),
    );
    assert.equal(selected.source, 'rule_template');
    const id = feedback[0].id;
    const edited = await call('/review/feedback/' + id, { action: 'correct', reasonCode: 'unsuitable' });
    assert.equal(edited.feedback[0].reason, 'unsuitable');
    const removed = await call('/review/feedback/' + id, { action: 'remove' });
    assert.equal(removed.feedback.length, feedback.length - 1);
    assert.deepEqual(removed.impact, impact);
    assert.ok(!removed.feedback.some((item: any) => item.id === id));
    if (persona === 'time_conflict') {
      const next = (await call('/agent/adjustments', {})).options[0];
      await call('/plans/decisions', {
        requestId: randomUUID(),
        optionId: next.id,
        decision: 'reject',
        reasonCode: 'too_many_changes',
      });
      const small = (await call('/agent/adjustments', {})).options[0];
      assert.equal(small.changes.length, 1);
      assert.match(small.rationale, /一次改动太多/);
      assert.ok(small.valid);
    }
    if (persona === 'keep_frequency') {
      const preference = removed.feedback.find((item: any) => item.reason === 'keep_frequency');
      assert.ok(preference);
      await call('/review/feedback/' + preference.id, { action: 'remove' });
      const regenerated = await call('/agent/adjustments', {});
      assert.ok(regenerated.options.some((item: any) => item.title.includes('少安排')));
    }
  }
});
