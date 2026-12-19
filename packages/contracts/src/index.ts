export type { AuthCredentials, SessionUser, Session, LogoutResult } from './auth.ts';
export type {
  Goal, AvailableSlot, QuietHours, Preferences, PutGoalRequest, PutPreferencesRequest,
  GoalResult, PreferencesResult, SettingsContext, GoalRevisionConflict, PreferencesRevisionConflict,
} from './settings.ts';
export type { ActionRef, PlanTemplate, Plan, PlannedInstance } from './plan-read.ts';
export type { RecordChangedEvent, EvidenceStamp, EvidenceInvalidation, EventDrainResult } from './reliability.ts';
export type { FeedbackKind, FeedbackResponse, FeedbackPresentation, FeedbackReadResult, FeedbackStats } from './feedback.ts';
export type {
  ReasonCode, RecordState, Instance, RecordSyncRequest, RecordSyncResult, TodayResult, WeekStats,
  RecordRevisionConflict, RecordGenerationConflict,
} from './records.ts';
export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; details?: unknown } };
export interface HealthStatus { service: 'wellloop-server'; status: 'ok' }
export type RecordStatus = 'completed' | 'postponed' | 'skipped';
export type OutputSource = 'agent' | 'rule_template' | 'raw_stats';
export type EventStatus = 'pending' | 'deferred' | 'resolved';
export type AutonomyLevel = 'conservative' | 'balanced' | 'active';
// Business payloads must be agreed in docs/api-contract.md before implementation.
export type * from './cleanup.ts';
