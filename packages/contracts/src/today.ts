import type { RecordStatus } from './index.ts';

export interface ActionRef {
  actionId: string;
  actionVersion: number;
  title: string;
  durationMinutes: number;
  source: { title: string; url: string };
  reviewedAt: string;
}

export interface Plan {
  id: string;
  version: number;
  status: 'active' | 'paused';
  goalId: string;
  timezone: string;
  templates: (ActionRef & { weekdays: number[]; startTime: string; rationale: string })[];
}

export type ReasonCode = 'time_conflict' | 'too_tired' | 'forgot' | 'unsuitable' | 'other';

export interface Instance {
  id: string;
  planId: string;
  planVersion: number;
  action: ActionRef;
  scheduledAt: string;
  dueAt: string;
  recordRevision: number;
  record: {
    status: RecordStatus;
    reasonCode: ReasonCode | null;
    postponedTo: string | null;
    recordedAt: string;
  } | null;
}

export interface TodayData {
  date: string;
  timezone: string;
  serverTime: string;
  dataGeneration: number;
  plan: Plan | null;
  instances: Instance[];
}

export interface Preferences {
  revision: number;
  timezone: string;
  availableSlots: { weekdays: number[]; start: string; end: string }[];
  reminderLimit: number;
  quietHours: { start: string; end: string } | null;
}

export interface RecordOperation {
  operationId: string;
  dataGeneration: number;
  instanceId: string;
  baseRevision: number;
  status: RecordStatus;
  reasonCode: ReasonCode | null;
  postponedTo: string | null;
  recordedAt: string;
}

export interface RecordOperationData {
  operationId: string;
  instance: Instance;
  evidenceRevision: number;
  dataGeneration: number;
}
