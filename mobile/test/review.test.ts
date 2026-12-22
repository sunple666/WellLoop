import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReview, checkedEvents, comparable, eventReceipt } from '../src/features/b/review.ts';

const stats = {
  weekStart: '2026-12-14', timezone: 'Asia/Shanghai', dueCount: 3, completedCount: 0,
  completionRate: 0, validRecordCount: 3, reasonCounts: [], evidenceRevision: 5,
};
const failed = async () => { throw new Error('unavailable'); };
const review = {
  stats, analysisId: 'analysis', confirmedSummary: null,
  narrative: [{ id: 'h', source: 'agent' as const, kind: 'barrier_hypothesis' as const, text: '时间冲突' }],
  questions: ['a', 'b', 'c'],
};

test('样本不足不调用模型接口', async () => {
  let calls = 0;
  for (const validRecordCount of [0, 1, 2, NaN]) {
    const view = await buildReview({ ...stats, validRecordCount }, async () => { calls++; return review; });
    assert.deepEqual(view.narrative, []);
  }
  assert.equal(calls, 0);
});

test('周复盘失败保留统计，成功时使用服务端分析编号且至多两问', async () => {
  const fallback = await buildReview(stats, failed);
  assert.deepEqual(fallback.stats, stats);
  assert.equal(fallback.narrative[0].source, 'raw_stats');
  const view = await buildReview(stats, async () => review);
  assert.equal(view.analysisId, 'analysis');
  assert.deepEqual(view.questions, ['a', 'b']);
});

test('统计版本不匹配、假设缺分析编号时不开放纠正', async () => {
  for (const data of [{ ...review, stats: { ...stats, evidenceRevision: 4 } }, { ...review, analysisId: null }]) {
    const view = await buildReview(stats, async () => data);
    assert.equal(view.narrative[0].source, 'raw_stats');
    assert.deepEqual(view.questions, []);
  }
});

const option = {
  id: 'one', title: 'A', summary: '调整时间', rationale: '时间冲突', risks: [],
  changes: [{ field: '时间', before: '09:00', after: '10:00' }],
  valid: true, requiresExplicitConfirm: true,
};
const other = { ...option, id: 'two', changes: [{ ...option.changes[0], after: '11:00' }] };

test('候选必须有两个不同编号、不同差异且均通过校验', () => {
  assert.equal(comparable([option, other]).length, 2);
  assert.deepEqual(comparable([option, { ...other, valid: false }]), []);
  assert.deepEqual(comparable([option, { ...other, id: option.id }]), []);
  assert.deepEqual(comparable([option, { ...option, id: other.id }]), []);
});

test('待办重复或回执错位不得更新事件，稍后不能视为正式决定', () => {
  const event = { id: 'e', kind: 'skip', title: '回顾', detail: '跳过', status: 'deferred' as const,
    prompted: true, mergedWithWeeklyReview: false, createdAt: '2026-12-14T01:00:00Z' };
  assert.throws(() => checkedEvents([event, event]));
  assert.equal(eventReceipt(event, 'e', 'deferred'), event);
  assert.throws(() => eventReceipt(event, 'other', 'deferred'));
  assert.throws(() => eventReceipt(event, 'e', 'resolved'));
});
