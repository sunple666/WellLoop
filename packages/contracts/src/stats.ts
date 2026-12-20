// 周统计。字段定义来自 docs/api-contract.md 第 2、4 节。
import type { ReasonCode } from './plans.js';

export interface ReasonCount {
  reasonCode: ReasonCode;
  count: number;
}

export interface WeekStats {
  /** 周一 YYYY-MM-DD */
  weekStart: string;
  timezone: string;
  dueCount: number;
  completedCount: number;
  /** 0–1；零分母为 null */
  completionRate: number | null;
  /** 按本周有效实例去重 */
  validRecordCount: number;
  reasonCounts: ReasonCount[];
  evidenceRevision: number;
}
