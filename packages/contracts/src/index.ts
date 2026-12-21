/**
 * 共享契约入口。
 * 业务字段以 docs/api-contract.md 为准；本文件只放双方共用的类型与枚举，
 * 不含运行时密钥、数据库或模型依赖。
 *
 * M2/M3（复盘、调整、问责、自主权、撤销、清除）的请求/响应字段尚未在
 * api-contract.md 第 6 节锁定，需由 D/C 补齐并经调用方 B 审查后才可写入共享契约；
 * 在此之前，B 的相应界面视图模型放在 mobile/src/features/b/ 中并标注为临时契约。
 */
export type { ApiResponse, HealthStatus } from './common.js';
export type {
  GoalStatus,
  Goal,
  AvailableSlot,
  QuietHours,
  Preferences,
  UpdateGoalRequest,
  UpdatePreferencesRequest,
} from './settings.js';
export type {
  OutputSource,
  ContentSource,
  ActionRef,
  HealthContent,
  ContentTopic,
} from './content.js';
export type {
  DraftStatus,
  PlanStatus,
  PlanTemplate,
  Draft,
  Plan,
  RecordStatus,
  ReasonCode,
  PlanRecord,
  Instance,
  ConfirmPlanRequest,
} from './plans.js';
export type { ReasonCount, WeekStats } from './stats.js';

// 既有多成员使用的枚举，保留原导出名与取值。
export type EventStatus = 'pending' | 'deferred' | 'resolved';
export type AutonomyLevel = 'conservative' | 'balanced' | 'active';
