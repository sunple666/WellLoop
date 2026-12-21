import type { RecordState, RecordStatus } from './index.ts';

export interface RecordChangedEvent {
  id: string;
  type: 'record.changed';
  userId: string;
  dataGeneration: number;
  operationId: string;
  instanceId: string;
  recordRevision: number;
  evidenceRevision: number;
  previousStatus: RecordStatus | null;
  record: RecordState;
  receivedAt: string;
}
export interface EvidenceStamp {
  dataGeneration: number;
  goalRevision: number;
  preferencesRevision: number;
  evidenceRevision: number;
}
export interface EvidenceInvalidation {
  changeId: string;
  dataGeneration: number;
  cause: 'plan_changed' | 'barrier_corrected';
}
export interface EventDrainResult { delivered: number; retried: number; cancelled: number }
