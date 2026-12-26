import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createBackend } from '../src/app.ts';
import { openDatabase } from '../src/db/database.ts';
import { createDIntegration } from '../src/modules/d/sqlite/integration.ts';
import { createRecordEventDispatcher } from '../src/modules/records/outbox.ts';

test('D M2 flow: autonomy, review, barrier correction, adjustments, decisions, undo, pause and events', async t => {
  const db = openDatabase(':memory:');
  let time = Date.parse('2026-12-08T08:00:00.000Z'); // 16:00 Asia/Shanghai
  const now = () => time;
  const inputs = new Map<string, import('../src/modules/d/agent/input.ts').ModelInput>();
  const d = createDIntegration(db, { now, model: { async run({task,input}) {
    inputs.set(task,structuredClone(input));
    return null;
  } } });
  const { app } = createBackend(db, now, {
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
  async function call(
    path: string,
    options: { method?: string; body?: unknown; expect?: number } = {},
  ) {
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
  const initialPlan = (
    await call('/plans/confirm', {
      method: 'POST',
      body: { draftId: draft.id, requestId: randomUUID(), dataGeneration: 0 },
    })
  ).plan;
  const today = await call('/today?date=2026-12-08');
  const reasons = ['time_conflict', 'time_conflict', 'other'];
  for (let index = 0; index < 3; index += 1) {
    await call('/records/sync', {
      method: 'POST',
      body: {
        operationId: randomUUID(),
        instanceId: today.instances[index].id,
        baseRevision: 0,
        dataGeneration: 0,
        status: 'skipped',
        reasonCode: reasons[index],
        ...(index === 2 ? {note:'下雨了-私密原文'} : {}),
        postponedTo: null,
        recordedAt: new Date(time).toISOString(),
      },
    });
    assert.equal(dispatcher.drain().delivered, 1);
  }

  // Autonomy defaults conservative and only narrows/switches within the level ceiling.
  assert.deepEqual(await call('/autonomy'), {
    level: 'conservative',
    allowTimeShift: false,
    allowReminderFix: false,
    allowEquivalentSwap: false,
    revision: 0,
  });
  const balanced = await call('/autonomy', {
    method: 'PUT',
    body: {
      level: 'balanced',
      allowTimeShift: true,
      allowReminderFix: true,
      allowEquivalentSwap: false,
      baseRevision: 0,
    },
  });
  assert.equal(balanced.revision, 1);
  const overCeiling = await call('/autonomy', {
    method: 'PUT',
    body: {
      level: 'balanced',
      allowTimeShift: true,
      allowReminderFix: true,
      allowEquivalentSwap: true,
      baseRevision: 1,
    },
    expect: 400,
  });
  assert.equal(overCeiling.code, 'VALIDATION_ERROR');
  const staleAutonomy = await call('/autonomy', {
    method: 'PUT',
    body: {
      level: 'conservative',
      allowTimeShift: false,
      allowReminderFix: false,
      allowEquivalentSwap: false,
      baseRevision: 0,
    },
    expect: 409,
  });
  assert.equal(staleAutonomy.code, 'REVISION_CONFLICT');
  assert.equal(staleAutonomy.details.currentAutonomy.revision, 1);

  const review = await call('/agent/weekly-review', { method: 'POST', body: {} });
  assert.equal(review.stats.validRecordCount, 3);
  const hypothesis = review.narrative.find(
    (segment: { kind: string }) => segment.kind === 'barrier_hypothesis',
  );
  assert.ok(hypothesis);
  assert.equal(hypothesis.source, 'rule_template');
  assert.equal(hypothesis.id, review.analysisId);
  assert.ok(review.questions.length <= 2);
  assert.equal(review.confirmedSummary, null);

  const firstOptions = await call('/agent/adjustments', { method: 'POST', body: {} });
  assert.ok(firstOptions.options.length >= 2);
  const oldOption = firstOptions.options[0];
  assert.ok(oldOption.changes.length > 0);
  assert.ok(oldOption.risks.length > 0);
  assert.equal(oldOption.valid, true);

  const evidenceBefore = (await call('/stats/week')).evidenceRevision;
  const confirmed = await call('/barriers/confirm', {
    method: 'POST',
    body: {
      analysisId: review.analysisId,
      reasonCode: 'time_conflict',
      isCorrection: true,
      note: '时间冲突',
    },
  });
  assert.equal(confirmed.confirmedSummary, '时间冲突');
  assert.equal(confirmed.stats.evidenceRevision, evidenceBefore + 1);

  const staleOption = await call('/plans/decisions', {
    method: 'POST',
    body: {
      requestId: randomUUID(),
      optionId: oldOption.id,
      decision: 'accept',
      reasonCode: null,
    },
    expect: 409,
  });
  assert.equal(staleOption.code, 'EVIDENCE_STALE');

  const refreshed = await call('/agent/adjustments', { method: 'POST', body: {} });
  assert.ok(refreshed.options.length >= 2);
  const acceptedOption = refreshed.options[0];
  for (const [decision, reasonCode, expect] of [
    ['keep', 'keep_frequency', 400],
    ['reject', 'keep_frequency', 200],
    ['keep', 'temporary_issue', 200],
  ] as const) {
    await call('/plans/decisions', {
      method: 'POST', body: { requestId: randomUUID(), optionId: acceptedOption.id, decision, reasonCode }, expect,
    });
  }
  const custom = {requestId:randomUUID(),optionId:acceptedOption.id,decision:'reject',reasonCode:'other',note:'最近加班-私密原文'};
  await call('/plans/decisions',{body:{...custom,note:'  '},expect:400});
  await call('/plans/decisions',{body:custom});
  await call('/plans/decisions',{body:custom});
  await call('/agent/weekly-review',{body:{}});
  await call('/agent/adjustments',{body:{}});
  for(const task of ['weekly_review','barriers','adjustments']){
    const input=inputs.get(task)!;
    const signals=input.recentFeedback!;
    assert.equal(signals.find(item=>item.source==='skip' && item.category==='环境限制')?.count,1);
    assert.equal(signals.find(item=>item.source==='reject' && item.category==='时间冲突')?.count,1);
    assert.ok(signals.some(item=>item.source==='correction'));
    assert.ok(signals.some(item=>item.source==='keep'));
    assert.ok(signals.some(item=>item.reason==='keep_frequency'));
    assert.ok(!JSON.stringify(input).includes('私密原文'));
  }
  const preview = await call('/plans/adjustment-preview', {
    method: 'POST', body: { optionId: acceptedOption.id, revised: acceptedOption.templates },
  });
  assert.deepEqual(preview.changes, acceptedOption.changes);
  await call('/plans/decisions', {
    method: 'POST', body: { requestId: randomUUID(), optionId: acceptedOption.id, decision: 'modify' }, expect: 400,
  });
  assert.equal((await call('/plans/current')).plan.version, 1);
  const requestId = randomUUID();
  const decisionBody = {
    requestId,
    optionId: acceptedOption.id,
    decision: 'accept',
    reasonCode: 'time_conflict',
  };
  const decided = await call('/plans/decisions', { method: 'POST', body: decisionBody });
  assert.equal(decided.plan.version, 2);
  assert.equal(decided.requestId, requestId);
  const replay = await call('/plans/decisions', { method: 'POST', body: decisionBody });
  assert.equal(replay.plan.version, 2);
  assert.ok(Number(db.prepare('SELECT count(*) AS n FROM d_feedback_followup WHERE user_id = ?').get(session.user.id)!.n) > 0);

  const current = await call('/changes/current');
  assert.ok(current.change);
  assert.equal(current.change.undoable, true);
  assert.equal((await call('/review/insights')).impact.availableBefore,0);
  assert.equal(current.change.nextPlanVersion, 2);
  assert.ok(current.change.changes.length > 0);
  assert.equal(current.change.source, 'rule_template');

  const undoRequestId = randomUUID();
  const undone = await call(`/changes/${current.change.id}/undo`, {
    method: 'POST',
    body: { requestId: undoRequestId },
  });
  assert.equal(undone.plan.version, 3);
  assert.deepEqual(undone.plan.templates, initialPlan.templates);
  assert.equal((await call('/review/insights')).impact,null);
  assert.equal((await call('/changes/current')).change, null);

  const paused = await call('/plans/pause', { method: 'POST', body: {} });
  assert.equal(paused.plan.status, 'paused');
  assert.equal(paused.plan.version, 4);
  const resumed = await call('/plans/resume', { method: 'POST', body: {} });
  assert.equal(resumed.plan.status, 'active');
  assert.equal(resumed.plan.version, 5);

  // Eight days after the last record the scheduler creates one merged event.
  time = Date.parse('2026-12-08T08:00:00.000Z') + 8 * 24 * 60 * 60 * 1000;
  const relogin = await call('/auth/login', { method: 'POST', body: credentials });
  auth = 'Bearer ' + relogin.sessionToken;
  assert.deepEqual(d.m2.checkAccountability(time), { checked: 1 });
  d.m2.checkAccountability(time);
  const listed = await call('/events');
  assert.equal(listed.events.length, 1);
  const event = listed.events[0];
  assert.ok(event.kind.includes('skip_threshold'));
  assert.ok(event.kind.includes('no_record_7d'));
  assert.equal(event.prompted, false);

  const shownOnly = await call(`/events/${event.id}/feedback`, {
    method: 'POST',
    body: { displayed: true },
  });
  assert.equal(shownOnly.feedbackId, null);
  const listedAfter = await call('/events');
  assert.equal(listedAfter.events[0].prompted, true);
  const feedback = await call(`/events/${event.id}/feedback`, {
    method: 'POST',
    body: { displayed: true, response: 'closed' },
  });
  assert.ok(feedback.feedbackId);
  const feedbackStats = await call('/stats/feedback');
  assert.equal(feedbackStats.shownCount, 1);
  assert.equal(feedbackStats.dismissedCount, 1);
  assert.ok(feedbackStats.feedbackRevision >= 2);

  const deferred = await call(`/events/${event.id}/defer`, { method: 'POST', body: {} });
  assert.equal(deferred.event.status, 'deferred');
  const deadline = db.prepare('SELECT deferred_until FROM d_accountability_event WHERE user_id = ?').get(session.user.id)!.deferred_until;
  time += 60_000;
  const deferredAgain = await call(`/events/${event.id}/defer`, { method: 'POST', body: {} });
  assert.equal(deferredAgain.event.status, 'deferred');
  assert.equal(db.prepare('SELECT deferred_until FROM d_accountability_event WHERE user_id = ?').get(session.user.id)!.deferred_until, deadline);
  time -= 60_000;
  const resolved = await call(`/events/${event.id}/resolve`, {
    method: 'POST',
    body: { decision: 'keep', reasonCode: 'forgot' },
  });
  assert.equal(resolved.event.status, 'resolved');
  await call('/agent/weekly-review',{body:{}});
  assert.ok(inputs.get('weekly_review')?.recentFeedback?.some(item=>item.source==='followup'));

  // Autonomy was balanced: low-risk maintenance may run automatically and is undoable.
  const auto = await d.m2.runAutomaticMaintenance(session.user.id);
  assert.equal(auto.applied, true);
  assert.equal(auto.plan.version, 6);
  const autoChange = (await call('/changes/current')).change;
  assert.ok(autoChange);
  assert.equal(autoChange.undoable, true);
  const autoUndo = await call(`/changes/${autoChange.id}/undo`, {
    method: 'POST',
    body: { requestId: randomUUID() },
  });
  assert.equal(autoUndo.plan.version, 7);

  // Conservative autonomy must not auto-adjust.
  const conservative = await call('/autonomy', {
    method: 'PUT',
    body: {
      level: 'conservative',
      allowTimeShift: false,
      allowReminderFix: false,
      allowEquivalentSwap: false,
      baseRevision: 1,
    },
  });
  assert.equal(conservative.level, 'conservative');
  const blocked = await d.m2.runAutomaticMaintenance(session.user.id);
  assert.equal(blocked.applied, false);
  assert.equal(blocked.plan.version, 7);
});
