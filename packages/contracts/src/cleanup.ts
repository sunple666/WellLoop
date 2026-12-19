import type { Goal, Preferences } from './settings.ts';
import type { RecordState } from './records.ts';
import type { Plan } from './plan-read.ts';
import type { AutonomyLevel } from './index.ts';

export type ClearScope = 'goal' | 'preferences' | 'records' | 'all';
export type CleanupScope = ClearScope | 'account';
export interface ReauthRequest { password: string; scope: CleanupScope; dataGeneration: number }
export interface CleanupProof {
  requestId: string;
  cleanupToken: string;
  scope: CleanupScope;
  dataGeneration: number;
  expiresAt: string;
}
export interface CleanupRequest {
  requestId: string;
  cleanupToken: string;
  dataGeneration: number;
  scope: CleanupScope;
  confirm: true;
}
export interface CleanupStatus {
  id: string;
  scope: CleanupScope;
  state: 'pending' | 'retrying' | 'completed';
  dataGeneration: number;
  requestedAt: string;
  targetAt: string;
  overdue: boolean;
  attempts: number;
  nextAttemptAt: string | null;
  completedAt: string | null;
  statusExpiresAt: string | null;
}
export interface PersonalData {
  user: { id: string; email: string };
  dataGeneration: number;
  goal: Goal | null;
  preferences: Preferences | null;
  plan: Plan | null;
  // Read-only projection. A standalone C database has no plan or authorization provider.
  autonomy: {
    level: AutonomyLevel;
    allowTimeShift: boolean;
    allowReminderConflictFix: boolean;
    allowEquivalentSubstitution: boolean;
  } | null;
  records: RecordState[];
  recordCount: number;
  nextOffset: number | null;
  cleanup: { scopes: CleanupScope[]; proofSeconds: number; targetSeconds: number; statusSeconds: number };
}
