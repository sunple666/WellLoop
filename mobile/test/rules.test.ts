import test from 'node:test';
import assert from 'node:assert/strict';
import type { AutonomyView, ReviewView } from '../src/features/b/viewmodels.ts';
import {
  draftBlock, hasChoices, previewSchedule,
  applyAutonomyLevel,
  canEnableAutonomySwitch,
  draftTemplateWarning,
  formatCompletionRate,
  formatUndoDeadline,
  hasCorrectableHypothesis,
  sampleTier,
  validatePreferencesDraft,
  validateSlots,
} from '../src/features/b/rules.ts';

test('B1 偏好校验：时段非空、格式、星期、跨日与重叠', () => {
  assert.match(validateSlots([]) ?? '', /至少添加一个/);
  assert.match(validateSlots([{ weekdays: [1], start: '20:00', end: '18:00' }]) ?? '', /晚于/);
  assert.match(validateSlots([{ weekdays: [1], start: '25:00', end: '26:00' }]) ?? '', /HH:mm/);
  assert.match(validateSlots([{ weekdays: [8], start: '18:00', end: '19:00' }]) ?? '', /1（周一）/);
  assert.match(
    validateSlots([
      { weekdays: [1], start: '18:00', end: '20:00' },
      { weekdays: [1], start: '19:00', end: '21:00' },
    ]) ?? '',
    /不能重叠/,
  );
  assert.equal(validateSlots([{ weekdays: [1], start: '18:00', end: '20:00' }]), null);
});

test('B1 偏好校验失败返回字段错误（页面据此保留输入）', () => {
  const errors = validatePreferencesDraft({
    timezone: 'Not/AZone',
    availableSlots: [],
    reminderLimit: 99,
    quietHours: { start: '22:00', end: '22:00' },
  });
  assert.ok(errors.timezone);
  assert.ok(errors.availableSlots);
  assert.ok(errors.reminderLimit);
  assert.ok(errors.quietHours);
});

test('B3 样本门槛：0 无数据、1–2 仅观察、≥3 才分析', () => {
  assert.equal(sampleTier(0), 'none');
  assert.equal(sampleTier(1), 'observation');
  assert.equal(sampleTier(2), 'observation');
  assert.equal(sampleTier(3), 'analysis');
  assert.equal(sampleTier(7), 'analysis');
});

test('B3 只有达标样本且 agent 假设才可纠正；raw_stats 降级不可纠正', () => {
  const low: ReviewView = {
    analysisId: 'h',
    stats: { weekStart: '2026-12-14', timezone: 'Asia/Shanghai', dueCount: 2, completedCount: 1, completionRate: 0.5, validRecordCount: 2, reasonCounts: [], evidenceRevision: 1 },
    narrative: [{ id: 'h', source: 'agent', kind: 'barrier_hypothesis', text: '假设' }],
    questions: [],
    confirmedSummary: null,
  };
  assert.equal(hasCorrectableHypothesis(low), false);

  const high: ReviewView = {
    ...low,
    stats: { ...low.stats, validRecordCount: 3 },
  };
  assert.equal(hasCorrectableHypothesis(high), true);

  const degraded: ReviewView = {
    ...high,
    narrative: [{ id: 'r', source: 'raw_stats', kind: 'raw_stats', text: '原始统计' }],
  };
  assert.equal(hasCorrectableHypothesis(degraded), false);
});

test('B4 自主权级别上限：单项开关不能越级放大', () => {
  assert.equal(canEnableAutonomySwitch('conservative', 'allowTimeShift'), false);
  assert.equal(canEnableAutonomySwitch('balanced', 'allowTimeShift'), true);
  assert.equal(canEnableAutonomySwitch('balanced', 'allowEquivalentSwap'), false);
  assert.equal(canEnableAutonomySwitch('active', 'allowEquivalentSwap'), true);

  const conservative: AutonomyView = {
    level: 'conservative',
    allowTimeShift: false,
    allowReminderFix: false,
    allowEquivalentSwap: false,
    revision: 1,
  };
  const raised = applyAutonomyLevel(conservative, 'active');
  assert.equal(raised.allowTimeShift, false, '切换级别不应自动打开单项权限');
  assert.equal(raised.allowEquivalentSwap, false);

  const activeAll: AutonomyView = {
    level: 'active',
    allowTimeShift: true,
    allowReminderFix: true,
    allowEquivalentSwap: true,
    revision: 1,
  };
  const lowered = applyAutonomyLevel(activeAll, 'balanced');
  assert.equal(lowered.allowEquivalentSwap, false, '收窄级别必须关闭越级权限');
  assert.equal(lowered.allowTimeShift, true);
});

test('B5 撤销期限仅展示，零分母完成率不推断', () => {
  assert.equal(formatCompletionRate(null), '暂无统计（无已到期实例）');
  assert.equal(formatCompletionRate(4 / 7), '57%（已到期完成的比例）');
  assert.match(
    formatUndoDeadline('2026-12-19T09:00:00.000Z', '2026-12-18T09:00:00.000Z'),
    /剩余约 24 小时/,
  );
  assert.match(
    formatUndoDeadline('2026-12-17T09:00:00.000Z', '2026-12-18T09:00:00.000Z'),
    /已关闭/,
  );
});

test('B2 草案模板数量与去重校验', () => {
  assert.match(draftTemplateWarning(['a', 'b']) ?? '', /3 到 7/);
  assert.match(draftTemplateWarning(['a', 'b', 'b', 'c']) ?? '', /重复/);
  assert.equal(draftTemplateWarning(['a', 'b', 'c']), null);
  assert.equal(draftTemplateWarning(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']), '草案须包含 3 到 7 个不同行动');
});

test('时段拒绝空星期和重复星期，样本数须为整数', () => {
  for (const weekdays of [[], [1, 1]]) assert.ok(validateSlots([{ weekdays, start: '10:00', end: '11:00' }]));
  assert.equal(sampleTier(3.5), 'none');
});
test('草案仅允许可执行来源、就绪状态和不同的有效编号', () => {
  const ids = ['a','b','c'];
  for (const status of ['expired','stale','committed']) assert.ok(draftBlock(status, 'agent', ids));
  assert.ok(draftBlock('ready', 'raw_stats', ids));
  assert.ok(draftBlock('ready', 'agent', ['a','b',' ']));
  assert.equal(draftBlock('ready', 'rule_template', ids), null);
});
test('方案需有两个不同编号，时间修改须重新检查', () => {
  assert.ok(!hasChoices([{id:'a'}]));
  assert.ok(!hasChoices([{id:'a'}, {id:'a'}]));
  assert.ok(hasChoices([{id:'a'}, {id:'b'}]));
  assert.equal(previewSchedule('18:30','5'), '18:30 · 5 分钟');
  for (const [time, minutes] of [['24:00','5'],['23:59','2'],['10:00','0'],['10:00','1.2']]) {
    assert.equal(previewSchedule(time, minutes), null);
  }
});
