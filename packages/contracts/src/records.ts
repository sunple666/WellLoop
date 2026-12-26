import type { ReasonDetail } from './reasons.ts';
import type { RecordStatus } from './common.ts';
import type { Plan, PlannedInstance } from './plan-read.ts';

export type ReasonCode = 'time_conflict' | 'too_tired' | 'forgot' | 'unsuitable' | 'other';
export interface RecordState extends ReasonDetail {
  status: RecordStatus;
  reasonCode: ReasonCode | null;
  postponedTo: string | null;
  recordedAt: string;
}
export interface Instance extends PlannedInstance { recordRevision: number; record: RecordState | null }
export interface RecordSyncRequest extends RecordState {
  operationId: string;
  instanceId: string;
  baseRevision: number;
  dataGeneration: number;
}
export interface RecordSyncResult {
  operationId: string;
  instance: Instance;
  evidenceRevision: number;
  dataGeneration: number;
}
export interface TodayResult {
  date: string;
  timezone: string;
  serverTime: string;
  dataGeneration: number;
  plan: Plan | null;
  instances: Instance[];
}
export interface WeekBreakdown {
  daily: {date: string; due: number; completed: number; skipped: number}[];
  periods: {period: string; due: number; completed: number}[];
  actions: {actionId: string; title: string; due: number; completed: number}[];
  longestStreak: number;
  today: string;
}

export interface WeekStats {
  breakdown?: WeekBreakdown;
  weekStart: string;
  timezone: string;
  dueCount: number;
  completedCount: number;
  completionRate: number | null;
  validRecordCount: number;
  reasonCounts: { reasonCode: ReasonCode; count: number }[];
  evidenceRevision: number;
}
export interface RecordRevisionConflict { currentInstance: Instance }
export interface RecordGenerationConflict { dataGeneration: number }
