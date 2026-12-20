// 草案、正式计划与实例。字段定义来自 docs/api-contract.md 第 2 节。
import type { ActionRef, OutputSource } from './content.js';

export type DraftStatus = 'ready' | 'committed' | 'stale' | 'expired';
export type PlanStatus = 'active' | 'paused';

/** Draft.templates 与 Plan.templates 共用的周模板结构 */
export interface PlanTemplate extends ActionRef {
  weekdays: number[];
  /** HH:mm */
  startTime: string;
  rationale: string;
}

export interface Draft {
  id: string;
  status: DraftStatus;
  /** 可执行草案仅 agent/rule_template；raw_stats 只用于统计降级 */
  source: OutputSource;
  goalId: string;
  goalRevision: number;
  preferencesRevision: number;
  evidenceRevision: number;
  basePlanVersion: number;
  dataGeneration: number;
  expiresAt: string;
  /** 3–7 个不同 actionId */
  templates: PlanTemplate[];
}

export interface Plan {
  id: string;
  version: number;
  status: PlanStatus;
  goalId: string;
  timezone: string;
  templates: PlanTemplate[];
}

export type RecordStatus = 'completed' | 'postponed' | 'skipped';

/** reasonCode 首版枚举；仅 skipped 可非空 */
export type ReasonCode =
  | 'time_conflict'
  | 'too_tired'
  | 'forgot'
  | 'unsuitable'
  | 'other';

export interface PlanRecord {
  status: RecordStatus;
  reasonCode: ReasonCode | null;
  postponedTo: string | null;
  recordedAt: string;
}

export interface Instance {
  id: string;
  planId: string;
  planVersion: number;
  action: ActionRef;
  scheduledAt: string;
  dueAt: string;
  recordRevision: number;
  /** 无记录为 null */
  record: PlanRecord | null;
}

/** POST /plans/confirm 请求体 */
export interface ConfirmPlanRequest {
  draftId: string;
  /** 客户端 UUID；重发必须沿用原编号与原载荷 */
  requestId: string;
  dataGeneration: number;
}
