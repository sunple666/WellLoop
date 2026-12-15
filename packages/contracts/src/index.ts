export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; details?: unknown } };
export interface HealthStatus { service: 'wellloop-server'; status: 'ok' }
export type RecordStatus = 'completed' | 'postponed' | 'skipped';
export type OutputSource = 'agent' | 'rule_template' | 'raw_stats';
export type EventStatus = 'pending' | 'deferred' | 'resolved';
export type AutonomyLevel = 'conservative' | 'balanced' | 'active';
// Business payloads must be agreed in docs/api-contract.md before implementation.
export type { Instance, Preferences, ReasonCode, RecordOperation, RecordOperationData, TodayData } from './today.ts';
