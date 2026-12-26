/**
 * B4/B5 界面视图模型（临时契约）。
 *
 * 这些结构对应 api-contract.md 第 6 节列出的 M2/M3 路由，但该节明确写明
 * “路径已锁定、字段尚未完成，由实现方 D/C 补齐并经调用方 B 审查”。
 * 因此在共享契约 packages/contracts 中尚未定义；本文件仅供 B 的界面渲染，
 * 字段以演示数据表示，真实联调时须以 D/C 最终契约替换，不得把演示字段当真值。
 */
import type {
  AutonomyLevel,
  ReasonDetail,
  Topic,
  EventStatus,
  HealthContent,
  OutputSource,
  WeekStats,
} from '@wellloop/contracts/types';

/** GET /autonomy、PUT /autonomy 的界面视图 */
export interface AutonomyView {
  level: AutonomyLevel;
  /** 单项开关：关闭表示收窄授权；任何模式默认均可关闭 */
  allowTimeShift: boolean;
  allowReminderFix: boolean;
  allowEquivalentSwap: boolean;
  revision: number;
}

/** GET /content/topics + GET /content/items 的聚合视图 */
export interface HealthCatalogView {
  topics: Topic[];
  items: HealthContent[];
}

/** GET /stats/week + POST /agent/barriers + POST /agent/weekly-review 的聚合视图 */
export interface ReviewView {
  stats: WeekStats;
  /** 叙述分层；raw_stats 仅用于统计降级，agent/rule_template 为解释来源 */
  narrative: {
    id: string;
    source: OutputSource;
    kind: 'observation' | 'barrier_hypothesis' | 'suggestion' | 'raw_stats';
    text: string;
    evidence?: string[];
  }[];
  /** 澄清问题最多 2 个；只有样本门槛达标且来源为 agent 才出现 */
  questions: string[];
  confirmedSummary: string | null;
}

/** POST /agent/adjustments 的候选选项视图 */
export interface AdjustmentOptionView {
  source?: 'agent' | 'rule_template';
  templates?: import("@wellloop/contracts/types").PlanTemplate[];
  id: string;
  title: string;
  /** 方案的一句话摘要 */
  summary: string;
  /** 当前值与建议值的可读差异 */
  changes: { field: string; before: string; after: string }[];
  rationale: string;
  risks: string[];
  /** 是否属于受保护字段变化，需要明确确认 */
  requiresExplicitConfirm: boolean;
  valid: boolean;
  invalidReason?: string;
}

/** GET /events 的问责事件视图 */
export interface EventView {
  id: string;
  status: EventStatus;
  kind: string;
  title: string;
  detail: string;
  /** 是否已由用户实际看到（A/B 上报后才记已提示） */
  prompted: boolean;
  /** 同问题合并时的周复盘关联 */
  mergedWithWeeklyReview: boolean;
  createdAt: string;
}

/** GET /changes/current 的自动维护变更视图 */
export interface ChangeView {
  id: string;
  planId: string;
  nextPlanVersion: number;
  source: OutputSource;
  changes: { field: string; before: string; after: string }[];
  reason: string;
  /** 服务端计算的 ISO 撤销截止时间 */
  undoDeadline: string;
  undoable: boolean;
  createdAt: string;
}

/** POST /barriers/confirm 与 POST /events/:id/resolve 共用 */
export interface BarrierConfirmPayload extends ReasonDetail {
  analysisId: string;
  reasonCode: string | null;
  isCorrection: boolean;
  note?: string;
}

/** GET /data 的返回（M3 字段未锁定，界面视图模型） */
export interface DataSummary {
  dataGeneration: number;
  goalCode: string | null;
  preferences: {
    timezone: string;
    availableSlotsCount: number;
    reminderLimit: number;
    quietHours: boolean;
  } | null;
  recordCount: number;
  planVersion: number | null;

}

/** 结构化原因的展示文本；与 api-contract.md reasonCode 枚举对应。 */
export const reasonCodeLabels: Record<string, string> = {
  time_conflict: '时间冲突',
  too_tired: '太疲惫',
  forgot: '忘记了',
  unsuitable: '安排不合适',
  other: '其他',
};

export const recordStatusLabels: Record<string, string> = {
  completed: '已完成',
  postponed: '已推迟',
  skipped: '已跳过',
};

export const outputSourceLabels: Record<string, string> = {
  agent: 'Agent 生成',
  rule_template: '规则模板',
  raw_stats: '原始统计',
};

export const eventStatusLabels: Record<string, string> = {
  pending: '待处理',
  deferred: '已稍后',
  resolved: '已处理',
};

export const autonomyLevelLabels: Record<string, string> = {
  conservative: '保守（默认，不自动维护）',
  balanced: '平衡（时段内平移与提醒冲突修正）',
  active: '积极（额外允许审核等价组内替换）',
};
