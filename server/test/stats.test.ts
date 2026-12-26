import test from 'node:test';
import assert from 'node:assert/strict';
import { dateStartUtc, localDate } from '../src/lib/local-time.ts';
import { planFixture, recordInput, TEST_NOW } from './fixtures/plans.ts';

test('empty weekly stats have a null denominator rate and no inferred reasons or evidence writes', () => {
  const f = planFixture();
  try {
    assert.deepEqual(f.stats.getWeek('a'), { weekStart: '2026-12-07', timezone: 'UTC', dueCount: 0,
      completedCount: 0, completionRate: null, validRecordCount: 0, reasonCounts: [], evidenceRevision: 0 });
    assert.deepEqual(f.stats.getWeek('a'), f.stats.getWeek('a'));
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM evidence_revisions').get()!.n, 0);
    for (const date of ['2026-12-08', '2026-02-30', '2026-12-7', [], null]) {
      assert.throws(() => f.stats.getWeek('a', date), { code: 'VALIDATION_ERROR' });
    }
    f.db.prepare('DELETE FROM preferences WHERE user_id = ?').run('a');
    assert.throws(() => f.stats.getWeek('a'), { code: 'SETTINGS_REQUIRED' });
  } finally { f.db.close(); }
});

test('week counts only due non-retired instances; early completion and retries do not inflate the denominator or samples', () => {
  const f = planFixture();
  try {
    f.seedInstance('completed', '2026-12-07T08:00:00.000Z');
    f.seedInstance('skipped', '2026-12-07T09:00:00.000Z');
    f.seedInstance('no-record', '2026-12-07T10:00:00.000Z');
    f.seedInstance('exact-due', '2026-12-07T11:50:00.000Z');
    f.seedInstance('due-plus-one', '2026-12-07T11:50:00.001Z');
    f.seedInstance('future', '2026-12-07T13:00:00.000Z');
    f.seedInstance('retired', '2026-12-07T08:00:00.000Z', { retired: true });
    f.seedInstance('wrong-generation', '2026-12-07T08:00:00.000Z', { generation: 1 });
    f.seedInstance('previous-week', '2026-12-06T23:55:00.000Z');
    f.records.sync('a', recordInput('completed'));
    const skipped = recordInput('skipped', { status: 'skipped', reasonCode: 'forgot' });
    f.records.sync('a', skipped); f.records.sync('a', skipped);
    f.records.sync('a', recordInput('exact-due'));
    // Client clock cannot move the instance to another week or postpone its server receipt.
    f.records.sync('a', recordInput('future', { recordedAt: '2030-01-01T00:00:00.000Z' }));
    assert.deepEqual(f.stats.getWeek('a'), { weekStart: '2026-12-07', timezone: 'UTC', dueCount: 4,
      completedCount: 2, completionRate: 0.5, validRecordCount: 4,
      reasonCounts: [{ reasonCode: 'forgot', count: 1 }], evidenceRevision: 4 });
    const report = f.stats.getWeek('a', undefined, true).breakdown!;
    assert.deepEqual(report.daily[0], { date: '2026-12-07', due: 4, completed: 2, skipped: 1 });
    assert.equal(report.daily.length, 7);
    assert.equal(report.longestStreak, 1);
    assert.equal(report.periods[0]?.due, 4);
    assert.equal(report.actions.reduce((n, a) => n + a.completed, 0), 2);
    f.setTime(TEST_NOW + 1);
    assert.equal(f.stats.getWeek('a').dueCount, 5);
    f.setTime(Date.parse('2026-12-07T13:10:00.000Z'));
    const later = f.stats.getWeek('a');
    assert.equal(later.dueCount, 6);
    assert.equal(later.completedCount, 3);
    assert.equal(later.validRecordCount, 4);
  } finally { f.db.close(); }
});

test('week membership uses the user local Monday and a half-open range, regardless of recordedAt', () => {
  const f = planFixture(undefined, 'Asia/Shanghai');
  try {
    f.setTime(Date.parse('2026-12-14T12:00:00.000Z'));
    f.seedInstance('before', '2026-12-06T15:59:59.999Z');
    f.seedInstance('start', '2026-12-06T16:00:00.000Z');
    f.seedInstance('last', '2026-12-13T15:49:59.999Z');
    f.seedInstance('end', '2026-12-13T16:00:00.000Z');
    f.records.sync('a', recordInput('start', { recordedAt: '2026-12-01T00:00:00.000Z' }));
    f.records.sync('a', recordInput('last', { status: 'skipped', reasonCode: null }));
    assert.deepEqual(f.stats.getWeek('a', '2026-12-07'), { weekStart: '2026-12-07', timezone: 'Asia/Shanghai',
      dueCount: 2, completedCount: 1, completionRate: 0.5, validRecordCount: 2, reasonCounts: [], evidenceRevision: 2 });
    assert.equal(f.stats.getWeek('a').weekStart, '2026-12-14');
    assert.equal(f.stats.getWeek('a').dueCount, 1);
  } finally { f.db.close(); }
});

test('date boundaries honor DST short/long days and a non-hour timezone offset', () => {
  const iso = (date: string, zone: string) => new Date(dateStartUtc(date, zone)).toISOString();
  assert.equal(iso('2026-03-08', 'America/New_York'), '2026-03-08T05:00:00.000Z');
  assert.equal(iso('2026-03-09', 'America/New_York'), '2026-03-09T04:00:00.000Z');
  assert.equal(iso('2026-11-01', 'America/New_York'), '2026-11-01T04:00:00.000Z');
  assert.equal(iso('2026-11-02', 'America/New_York'), '2026-11-02T05:00:00.000Z');
  assert.equal(iso('2026-12-07', 'Asia/Kathmandu'), '2026-12-06T18:15:00.000Z');
  assert.equal((dateStartUtc('2026-03-09', 'America/New_York') - dateStartUtc('2026-03-02', 'America/New_York')) / 3600000, 167);
  assert.equal((dateStartUtc('2026-11-02', 'America/New_York') - dateStartUtc('2026-10-26', 'America/New_York')) / 3600000, 169);
});

test('DST weekly stats retain both repeated local-hour instances by stable ID', () => {
  const f = planFixture(undefined, 'America/New_York');
  try {
    f.setTime(Date.parse('2026-11-02T12:00:00.000Z'));
    f.seedInstance('first-0130', '2026-11-01T05:30:00.000Z');
    f.seedInstance('second-0130', '2026-11-01T06:30:00.000Z');
    f.seedInstance('outside', '2026-11-02T05:00:00.000Z');
    f.records.sync('a', recordInput('first-0130'));
    f.records.sync('a', recordInput('second-0130'));
    const stats = f.stats.getWeek('a', '2026-10-26');
    assert.equal(stats.dueCount, 2);
    assert.equal(stats.completedCount, 2);
    assert.equal(stats.completionRate, 1);
    assert.equal(stats.validRecordCount, 2);
    assert.equal(localDate(Date.parse('2026-11-02T04:59:59.999Z'), 'America/New_York'), '2026-11-01');
  } finally { f.db.close(); }
});
