/**
 * 演示数据（仅开发/演示使用）。
 *
 * 严格约束（docs/start-here.md 第 3、5 节）：
 * - 只有 EXPO_PUBLIC_DEMO=1 时才会被 api 层读取；默认关闭。
 * - 所有界面在演示模式下必须持续显示“演示数据 · 非真实提交”标识。
 * - 字段与 docs/api-contract.md 的契约一致；全部为占位值，不含真实个人数据。
 * - 空数据、零分母、低样本、过期草案等状态由 fixtures 显式提供，便于验收状态区分。
 * - 真实接口就绪后应关闭演示开关并通过真实依赖验收，不能把演示成功记为通过。
 */
import type {
  Topic,
  Draft,
  Goal,
  HealthContent,
  Instance,
  Plan,
  Preferences,
  WeekStats,
} from '@wellloop/contracts/types';
import type {
  AdjustmentOptionView,
  AutonomyView,
  ChangeView,
  DataSummary,
  EventView,
  HealthCatalogView,
  ReviewView,
} from './viewmodels';

export const DEMO_SOURCE_TITLE = '演示来源（占位）';
export const DEMO_SOURCE_URL = 'https://example.invalid/wellloop-demo';
export const DEMO_REVIEWED_AT = '2026-12-01T00:00:00.000Z';

export const demoTopicItems: Topic[] = [
  { code: 'movement', title: '身体活动' },
  { code: 'sleep', title: '睡眠作息' },
  { code: 'mindful', title: '放松练习' },
];

export const demoContentItems: HealthContent[] = [
  {
    id: 'hc-movement-001',
    version: 1,
    topicCode: 'movement',
    title: '把活动拆成小雨滴',
    body: '演示正文：从短时间、低强度的活动开始，再逐步增加。本条仅为占位演示，不构成医疗建议。',
    source: { title: DEMO_SOURCE_TITLE, url: DEMO_SOURCE_URL },
    reviewedAt: DEMO_REVIEWED_AT, reviewStatus: 'approved',
  },
  {
    id: 'hc-sleep-001',
    version: 1,
    topicCode: 'sleep',
    title: '固定的睡前过渡',
    body: '演示正文：保持相对固定的睡前流程。本条仅为占位演示，不构成医疗建议。',
    source: { title: DEMO_SOURCE_TITLE, url: DEMO_SOURCE_URL },
    reviewedAt: DEMO_REVIEWED_AT, reviewStatus: 'approved',
  },
  {
    id: 'hc-mindful-001',
    version: 2,
    topicCode: 'mindful',
    title: '一分钟呼吸练习',
    body: '演示正文：用一分钟注意呼吸节奏。本条仅为占位演示，不构成医疗建议。',
    source: { title: DEMO_SOURCE_TITLE, url: DEMO_SOURCE_URL },
    reviewedAt: DEMO_REVIEWED_AT, reviewStatus: 'approved',
  },
];

export const demoGoal: Goal = {
  id: 'demo-goal-1',
  goalCode: 'movement',
  status: 'active',
  revision: 1,
};

export const demoPreferences: Preferences = {
  revision: 2,
  timezone: 'Asia/Shanghai',
  availableSlots: [
    { weekdays: [1, 2, 3, 4, 5], start: '07:30', end: '08:00' },
    { weekdays: [1, 3, 5], start: '19:00', end: '19:30' },
  ],
  reminderLimit: 2,
  quietHours: { start: '22:30', end: '07:00' },
};

const demoAction = (id: string, title: string, start: string, minutes: number) => ({
  actionId: id,
  actionVersion: 1,
  title,
  durationMinutes: minutes,
  source: { title: DEMO_SOURCE_TITLE, url: DEMO_SOURCE_URL },
  reviewedAt: DEMO_REVIEWED_AT,
  weekdays: [1, 2, 3, 4, 5],
  startTime: start,
  rationale: '演示理由：时段与提醒预算匹配，来源已审核（占位）。',
});

export const demoDraft: Draft = {
  id: 'demo-draft-1',
  status: 'ready',
  source: 'agent',
  goalId: demoGoal.id,
  goalRevision: demoGoal.revision,
  preferencesRevision: demoPreferences.revision,
  evidenceRevision: 1,
  basePlanVersion: 0,
  dataGeneration: 0,
  expiresAt: '2099-12-31T00:00:00.000Z',
  templates: [
    demoAction('demo-act-1', '晨间伸展', '07:30', 5),
    demoAction('demo-act-2', '饭后短走', '19:00', 10),
    demoAction('demo-act-3', '睡前放松呼吸', '22:00', 5),
  ],
};

export const demoPlan: Plan = {
  id: 'demo-plan-1',
  version: 1,
  status: 'active',
  goalId: demoGoal.id,
  timezone: demoPreferences.timezone,
  templates: demoDraft.templates,
};

export const demoTodayInstances: Instance[] = [
  {
    id: 'demo-instance-1',
    planId: demoPlan.id,
    planVersion: demoPlan.version,
    action: demoPlan.templates[0],
    scheduledAt: '2026-12-18T07:30:00.000+08:00',
    dueAt: '2026-12-18T07:35:00.000+08:00',
    recordRevision: 0,
    record: null,
  },
];

/** 零分母场景：供 stats 空状态与低样本门槛验收。 */
export const demoEmptyStats: WeekStats = {
  weekStart: '2026-12-14',
  timezone: demoPreferences.timezone,
  dueCount: 0,
  completedCount: 0,
  completionRate: null,
  validRecordCount: 0,
  reasonCounts: [],
  evidenceRevision: 0,
};

/** 已到期 7 次完成 4 次 → 4/7；原因按实例去重。 */
export const demoStats: WeekStats = {
  weekStart: '2026-12-14',
  timezone: demoPreferences.timezone,
  dueCount: 7,
  completedCount: 4,
  completionRate: 4 / 7,
  validRecordCount: 7,
  reasonCounts: [
    { reasonCode: 'time_conflict', count: 2 },
    { reasonCode: 'too_tired', count: 1 },
  ],
  evidenceRevision: 7,
};

/** 低样本场景：1–2 条只展示观察，不产生障碍归因。 */
export const demoLowSampleReview: ReviewView = {
  analysisId: null,
  stats: { ...demoEmptyStats, dueCount: 2, validRecordCount: 2 },
  narrative: [
    { id: 'n-obs-1', source: 'raw_stats', kind: 'observation', text: '演示观察：本周已到期 2 次，样本不足，暂不判断障碍。' },
  ],
  questions: [],
  confirmedSummary: null,
};

/** 达标样本（≥3 条不同实例）场景：允许纠正障碍假设。 */
export const demoReview: ReviewView = {
  analysisId: 'n-hyp-1',
  stats: demoStats,
  narrative: [
    { id: 'n-obs-1', source: 'rule_template', kind: 'observation', text: '事实：本周已到期 7 次，完成 4 次，完成率约 57%。' },
    { id: 'n-hyp-1', source: 'agent', kind: 'barrier_hypothesis', text: '假设：时间冲突可能与傍晚行动有关（演示解释，非确定归因）。', evidence: ['reason:time_conflict:2'] },
    { id: 'n-sug-1', source: 'agent', kind: 'suggestion', text: '建议：比较平移时段与缩短时长两种候选方案（演示）。' },
  ],
  questions: ['傍晚时段是否经常与其他安排冲突？', '如果把行动缩短到 5 分钟是否更容易完成？'],
  confirmedSummary: null,
};

export const demoAdjustments: AdjustmentOptionView[] = [
  {
    id: 'opt-a',
    title: '方案 A · 平移到早晨',
    summary: '将傍晚行动平移至可用时段内的早晨。',
    changes: [
      { field: '饭后短走时段', before: '19:00 · 10 分钟', after: '07:30 · 10 分钟' },
    ],
    rationale: '规则校验通过：仍在可用时段，提醒未超预算。',
    risks: ['需用户确认：改变每周执行时点。'],
    requiresExplicitConfirm: true,
    valid: true,
  },
  {
    id: 'opt-b',
    title: '方案 B · 缩短时长',
    summary: '保持时段，将行动时长从 10 分钟缩短为 5 分钟。',
    changes: [
      { field: '饭后短走时长', before: '19:00 · 10 分钟', after: '19:00 · 5 分钟' },
    ],
    rationale: '规则校验通过：同目标、同时段，负担下降。',
    risks: ['需用户确认：改变每日总负担。'],
    requiresExplicitConfirm: true,
    valid: true,
  },
];

export const demoAutonomy: AutonomyView = {
  level: 'conservative',
  allowTimeShift: false,
  allowReminderFix: false,
  allowEquivalentSwap: false,
  revision: 1,
};

export const demoEvents: EventView[] = [
  {
    id: 'evt-1',
    status: 'pending',
    kind: 'skip_streak',
    title: '连续 3 次跳过',
    detail: '演示事件：可以稍后处理，稍后不重置计数、不改变计划。',
    prompted: false,
    mergedWithWeeklyReview: true,
    createdAt: '2026-12-18T08:00:00.000Z',
  },
];

export const demoChange: ChangeView = {
  id: 'chg-1',
  planId: demoPlan.id,
  nextPlanVersion: 2,
  source: 'rule_template',
  changes: [{ field: '提醒时段', before: '19:00', after: '19:15' }],
  reason: '演示：提醒冲突修正，属于已授权的低风险平移。',
  undoDeadline: '2026-12-19T09:00:00.000Z',
  undoable: true,
  createdAt: '2026-12-18T09:00:00.000Z',
};

export const demoHealthCatalog: HealthCatalogView = {
  topics: demoTopicItems,
  items: demoContentItems,
};

export const demoDataSummary: DataSummary = {
  dataGeneration: demoPreferences.revision,
  goalCode: demoGoal.goalCode,
  preferences: {
    timezone: demoPreferences.timezone,
    availableSlotsCount: demoPreferences.availableSlots.length,
    reminderLimit: demoPreferences.reminderLimit,
    quietHours: demoPreferences.quietHours !== null,
  },
  recordCount: demoStats.validRecordCount,
  planVersion: demoPlan.version,
};
