/** 复盘和事件复用 D 的 M2 契约，其余界面投影由 B 维护。 */
import type { Topic, HealthContent, OutputSource } from '@wellloop/contracts/types';
export type {
  AdjustmentOptionView, AutonomyView, EventView, ReviewView, BarrierConfirmRequest as BarrierConfirmPayload,
} from '@wellloop/contracts/types';

/** GET /content/topics + GET /content/items 的聚合视图 */
export interface HealthCatalogView {
  topics: Topic[];
  items: HealthContent[];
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
