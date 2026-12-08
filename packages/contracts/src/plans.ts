import type { ActionRef } from './content.ts';
import type { RecordView } from './common.ts';

export type OutputSource = 'agent' | 'rule_template' | 'raw_stats';
export type DraftStatus = 'ready' | 'committed' | 'stale' | 'expired';
export type PlanStatus = 'active' | 'paused';
export type AutonomyLevel = 'conservative' | 'balanced' | 'active';
export type RiskLevel = 'low' | 'medium' | 'high' | 'unknown';
export type DecisionKind = 'accept' | 'modify' | 'reject' | 'keep' | 'pause' | 'resume' | 'undo';

export interface PlanTemplate extends ActionRef {
  weekdays: number[];
  startTime: string;
  rationale: string;
}

export interface Draft {
  id: string;
  status: DraftStatus;
  source: OutputSource;
  goalId: string;
  goalRevision: number;
  preferencesRevision: number;
  evidenceRevision: number;
  basePlanVersion: number;
  dataGeneration: number;
  expiresAt: string;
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

export interface Instance {
  id: string;
  planId: string;
  planVersion: number;
  action: ActionRef;
  scheduledAt: string;
  dueAt: string;
  recordRevision: number;
  record: RecordView | null;
}

export interface AutonomyPolicy {
  level: AutonomyLevel;
  allowTimeShift: boolean;
  allowReminderConflictFix: boolean;
  allowEquivalentSubstitution: boolean;
}

export interface PlanCommitRequest {
  draftId: string;
  requestId: string;
  dataGeneration: number;
}

export interface PlanCommitData {
  requestId: string;
  plan: Plan;
}

export interface PlanDecisionRequest {
  planId: string;
  requestId: string;
  decision: DecisionKind;
  reason?: string;
}

export interface ChangeView {
  changeId: string;
  planId: string;
  planVersion: number;
  risk: RiskLevel;
  undoDeadline: string | null;
  before: PlanTemplate[];
  after: PlanTemplate[];
}

export interface UndoWindow {
  id: string;
  planId: string;
  changeId: string;
  beforeVersion: number;
  afterVersion: number;
  deadline: string;
  status: 'open' | 'closed' | 'undone';
}

export interface PreferencesView {
  revision: number;
  timezone: string;
  availableSlots: Array<{ weekdays: number[]; start: string; end: string }>;
  reminderLimit: number;
  quietHours: { start: string; end: string } | null;
}

export interface GoalView {
  id: string;
  goalCode: string;
  status: 'active' | 'paused';
  revision: number;
}

export interface CommitContext {
  goal: GoalView;
  preferences: PreferencesView;
  evidenceRevision: number;
  dataGeneration: number;
  autonomy: AutonomyPolicy;
}
