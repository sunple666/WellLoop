import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { FeedbackPresentation, FeedbackResponse } from '@wellloop/contracts/types';
import { createApp } from '../src/app.ts';
import { createAuthService } from '../src/modules/auth/service.ts';
import { createFeedbackStatsService } from '../src/modules/stats/feedback.ts';
import type { FeedbackDependencies } from '../src/modules/stats/feedback.ts';
import { planFixture, recordInput, TEST_NOW } from './fixtures/plans.ts';

function presentation(id: string, responses: FeedbackResponse[] = [], followUps: FeedbackPresentation['followUps'] = []): FeedbackPresentation {
  return { id, ownerUserId: 'a', dataGeneration: 0, shownAt: '2026-12-07T07:00:00.000Z', responses, followUps };
}
function response(id: string, kind: FeedbackResponse['kind'], occurredAt = '2026-12-07T07:10:00.000Z', relatedAcceptanceId: string | null = null): FeedbackResponse {
  return { id, kind, occurredAt, relatedAcceptanceId };
}
function fixture(timezone = 'UTC') {
  const f = planFixture(undefined, timezone);
  f.db.exec(`CREATE TABLE test_d_presentations (user_id TEXT, payload TEXT);
    CREATE TABLE test_d_feedback_revision (user_id TEXT PRIMARY KEY, revision INTEGER);
    INSERT INTO test_d_feedback_revision VALUES ('a', 0), ('b', 0);`);
  const dependencies: FeedbackDependencies = { readFeedback(tx, userId) {
    assert.equal(tx, f.db); assert.equal(tx.isTransaction, true);
    return { feedbackRevision: Number(tx.prepare('SELECT revision FROM test_d_feedback_revision WHERE user_id = ?').get(userId)?.revision ?? 0),
      presentations: tx.prepare('SELECT payload FROM test_d_presentations WHERE user_id = ?').all(userId).map(row => JSON.parse(String(row.payload))) };
  } };
  const add = (p: FeedbackPresentation) => {
    f.db.prepare('INSERT INTO test_d_presentations VALUES (?, ?)').run(p.ownerUserId, JSON.stringify(p));
    f.db.prepare('UPDATE test_d_feedback_revision SET revision = revision + 1 WHERE user_id = ?').run(p.ownerUserId);
  };
  return { ...f, add, feedbackDependencies: dependencies,
    feedback: createFeedbackStatsService(f.db, dependencies, f.dependencies, f.now) };
}

test('feedback empty cohort has explicit null rates and missing D data never becomes fake zero', () => {
  const f = fixture();
  try {
    const stats = f.feedback.getFeedback('a');
    assert.equal(stats.from, '2026-12-07'); assert.equal(stats.to, '2026-12-14');
    for (const key of ['shownCount', 'acceptedCount', 'undoneCount', 'followUpDueCount', 'followUpCompletedCount'] as const) assert.equal(stats[key], 0);
    for (const key of ['deferRate', 'dismissRate', 'acceptRate', 'undoRate', 'remindersDisabledRate', 'followUpCompletionRate'] as const) assert.equal(stats[key], null);
    assert.equal(stats.asOf, new Date(TEST_NOW).toISOString()); assert.equal(stats.feedbackRevision, 0);
    assert.throws(() => createFeedbackStatsService(f.db).getFeedback('a'), { code: 'FEEDBACK_DEPENDENCY_UNAVAILABLE' });
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM evidence_revisions').get()!.n, 0);
    f.db.prepare('DELETE FROM preferences WHERE user_id = ?').run('b');
    assert.throws(() => f.feedback.getFeedback('b'), { code: 'SETTINGS_REQUIRED' });
  } finally { f.db.close(); }
});

test('feedback metrics use unique actual presentations, linked undos and due attributed instances', () => {
  const f = fixture();
  try {
    f.seedInstance('due', '2026-12-07T08:00:00.000Z'); f.records.sync('a', recordInput('due'));
    f.seedInstance('future', '2026-12-07T13:00:00.000Z'); f.records.sync('a', recordInput('future'));
    f.seedInstance('before-acceptance', '2026-12-07T06:00:00.000Z');
    f.seedInstance('retired', '2026-12-07T08:00:00.000Z', { retired: true });
    f.seedInstance('old-gen', '2026-12-07T08:00:00.000Z', { generation: 1 });
    const p1 = presentation('p1', [response('defer', 'deferred'), response('defer', 'deferred'),
      response('accept-1', 'accepted'), response('disable', 'reminders_disabled'), response('not-yet', 'dismissed', '2026-12-07T13:00:00.000Z')],
    ['due', 'due', 'future', 'before-acceptance', 'retired', 'old-gen', 'missing'].map(instanceId => ({ acceptanceId: 'accept-1', instanceId })));
    f.add(p1); f.add(p1);
    f.add(presentation('p2', [response('accept-2', 'accepted'), response('undo-2', 'undone', '2026-12-07T07:20:00.000Z', 'accept-2')],
      [{ acceptanceId: 'accept-2', instanceId: 'due' }]));
    f.add(presentation('p3', [response('close-1', 'dismissed'), response('close-2', 'dismissed')])); f.add(presentation('p4'));
    f.add({ ...presentation('outside'), shownAt: '2026-12-06T23:59:59.999Z' });
    f.add({ ...presentation('not-shown-yet'), shownAt: '2026-12-08T07:00:00.000Z' });
    f.add({ ...presentation('old-generation'), dataGeneration: 1 });
    const stats = f.feedback.getFeedback('a');
    assert.equal(stats.shownCount, 4); assert.equal(stats.deferredCount, 1); assert.equal(stats.dismissedCount, 1);
    assert.equal(stats.remindersDisabledCount, 1); assert.equal(stats.acceptedCount, 2); assert.equal(stats.undoneCount, 1);
    assert.equal(stats.deferRate, 0.25); assert.equal(stats.dismissRate, 0.25); assert.equal(stats.remindersDisabledRate, 0.25);
    assert.equal(stats.acceptRate, 0.5); assert.equal(stats.undoRate, 0.5);
    assert.equal(stats.followUpDueCount, 1); assert.equal(stats.followUpCompletedCount, 1); assert.equal(stats.followUpCompletionRate, 1);
    assert.equal(stats.feedbackRevision, 8); assert.equal(stats.evidenceRevision, 2);
    assert.deepEqual(f.feedback.getFeedback('a'), stats);
    assert.equal(f.feedback.getFeedback('b').shownCount, 0);
  } finally { f.db.close(); }
});

test('follow-up instances are deduplicated across presentations and completion before acceptance is not credited', () => {
  const f = fixture();
  try {
    f.seedInstance('shared', '2026-12-07T08:00:00.000Z');
    f.setTime(Date.parse('2026-12-07T06:00:00.000Z')); f.records.sync('a', recordInput('shared')); f.setTime(TEST_NOW);
    f.add(presentation('p1', [response('accept-1', 'accepted')], [{ acceptanceId: 'accept-1', instanceId: 'shared' }]));
    f.add(presentation('p2', [response('accept-2', 'accepted')], [{ acceptanceId: 'accept-2', instanceId: 'shared' }]));
    const stats = f.feedback.getFeedback('a');
    assert.equal(stats.acceptedCount, 2); assert.equal(stats.followUpDueCount, 1);
    assert.equal(stats.followUpCompletedCount, 0); assert.equal(stats.followUpCompletionRate, 0);
    assert.throws(() => createFeedbackStatsService(f.db, f.feedbackDependencies, undefined, f.now).getFeedback('a'), { code: 'PLAN_DEPENDENCY_UNAVAILABLE' });
  } finally { f.db.close(); }
});

test('contradictory IDs, broken undo/attribution links and malformed/foreign feedback fail closed', () => {
  const f = fixture();
  try {
    const p = presentation('p', [response('accepted', 'accepted')]);
    const invalid = [
      [null], [{ ...p, ownerUserId: 'b' }], [{ ...p, dataGeneration: undefined }], [{ ...p, shownAt: '2026-02-30T00:00:00Z' }],
      [{ ...p, responses: null }], [{ ...p, responses: [response('x', 'invented' as never)] }],
      [{ ...p, responses: [response('x', 'undone', '2026-12-07T07:20:00.000Z', 'missing')] }],
      [{ ...p, followUps: [{ acceptanceId: 'missing', instanceId: 'one' }] }],
      [{ ...p, responses: [response('same', 'accepted'), response('same', 'dismissed')] }],
      [p, { ...p, shownAt: '2026-12-07T06:00:00.000Z' }],
      [p, { ...p, id: 'other-presentation' }],
      [{ ...p, responses: [response('x', 'accepted', '2026-12-07T06:00:00.000Z')] }],
    ];
    for (const presentations of invalid) {
      const stats = createFeedbackStatsService(f.db, { readFeedback: () => ({ feedbackRevision: 1, presentations: presentations as never }) }, f.dependencies, f.now);
      assert.throws(() => stats.getFeedback('a'), { code: 'FEEDBACK_DATA_INVALID' });
    }
    assert.throws(() => createFeedbackStatsService(f.db, { readFeedback: () => ({ feedbackRevision: -1, presentations: [] }) }, f.dependencies, f.now).getFeedback('a'),
      { code: 'FEEDBACK_DATA_INVALID' });
  } finally { f.db.close(); }
});

test('feedback cohort dates are distinct from the current response observation horizon', () => {
  const f = fixture();
  try {
    f.add(presentation('p'));
    const first = f.feedback.getFeedback('a', '2026-12-07', '2026-12-08'); assert.equal(first.acceptedCount, 0);
    f.db.prepare('UPDATE test_d_presentations SET payload = ?').run(JSON.stringify(presentation('p', [response('later', 'accepted', '2026-12-08T08:00:00.000Z')])));
    f.db.exec("UPDATE test_d_feedback_revision SET revision = 2 WHERE user_id = 'a'");
    f.setTime(Date.parse('2026-12-09T12:00:00.000Z'));
    const later = f.feedback.getFeedback('a', '2026-12-07', '2026-12-08');
    assert.equal(later.shownCount, 1); assert.equal(later.acceptedCount, 1); assert.equal(later.feedbackRevision, 2);
    assert.equal(later.endAt, '2026-12-08T00:00:00.000Z'); assert.equal(later.asOf, '2026-12-09T12:00:00.000Z');
  } finally { f.db.close(); }
});

test('feedback range uses local midnight, requires paired dates and limits the cohort to 90 days', () => {
  const f = fixture('Asia/Shanghai');
  try {
    const stats = f.feedback.getFeedback('a');
    assert.equal(stats.startAt, '2026-12-06T16:00:00.000Z'); assert.equal(stats.endAt, '2026-12-13T16:00:00.000Z');
    assert.equal(f.feedback.getFeedback('a', '2026-12-01', '2027-03-01').from, '2026-12-01');
    for (const [from, to] of [['2026-12-01', undefined], [undefined, '2026-12-08'], ['2026-12-01', '2026-12-01'],
      ['2026-12-08', '2026-12-07'], ['2026-12-01', '2027-03-02'], ['2026-02-30', '2026-03-01'], [[], '2026-12-08']]) {
      assert.throws(() => f.feedback.getFeedback('a', from, to), { code: 'VALIDATION_ERROR' });
    }
  } finally { f.db.close(); }
});

test('feedback HTTP authenticates, rejects repeated/unknown query fields and exposes missing dependencies', async () => {
  const f = fixture();
  const session = await createAuthService(f.db, f.now).register({ email: 'feedback-http@example.test', password: 'Local-test-password-9!' }, 'local');
  f.addUser(session.user.id);
  async function start(wired: boolean) {
    const server = createApp(f.db, f.now, undefined, f.dependencies, wired ? f.feedbackDependencies : undefined).listen(0, '127.0.0.1');
    await once(server, 'listening'); const address = server.address(); assert.ok(address && typeof address !== 'string');
    return { server, base: `http://127.0.0.1:${address.port}` };
  }
  const http = await start(true);
  try {
    assert.equal((await fetch(http.base + '/stats/feedback')).status, 401);
    const headers = { Authorization: `Bearer ${session.sessionToken}` };
    const result = await fetch(http.base + '/stats/feedback', { headers });
    assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal((await result.json()).data.shownCount, 0);
    for (const query of ['?from=2026-12-07', '?from=2026-12-07&to=2026-12-08&to=2026-12-09', '?other=x', '?from[]=2026-12-07&to=2026-12-08']) {
      assert.equal((await fetch(http.base + '/stats/feedback' + query, { headers })).status, 400);
    }
  } finally { await new Promise<void>(resolve => http.server.close(() => resolve())); }
  const missing = await start(false);
  try {
    const result = await fetch(missing.base + '/stats/feedback', { headers: { Authorization: `Bearer ${session.sessionToken}` } });
    assert.equal(result.status, 503); assert.equal((await result.json()).error.code, 'FEEDBACK_DEPENDENCY_UNAVAILABLE');
  } finally { await new Promise<void>(resolve => missing.server.close(() => resolve())); f.db.close(); }
});
