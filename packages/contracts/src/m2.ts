import type { EventStatus } from './events.ts';
import type { AutonomyLevel, OutputSource, PlanTemplate, RiskLevel } from './plans.ts';
import type { ReasonCode, WeekStats } from './records.ts';

/** GET /autonomy and PUT /autonomy (fields match B's page viewmodel). */
export interface AutonomyView {
  level: AutonomyLevel;
  allowTimeShift: boolean;
  allowReminderFix: boolean;
  allowEquivalentSwap: boolean;
  revision: number;
}

export interface AutonomyUpdateRequest {
  level: AutonomyLevel;
  allowTimeShift: boolean;
  allowReminderFix: boolean;
  allowEquivalentSwap: boolean;
  baseRevision: number;
}

export interface ReviewNarrativeSegment {
  id: string;
  source: OutputSource;
  kind: 'observation' | 'barrier_hypothesis' | 'suggestion' | 'raw_stats';
  text: string;
  evidence?: string[];
}

/** POST /agent/weekly-review and POST /barriers/confirm. */
export interface ReviewView {
  stats: WeekStats;
  narrative: ReviewNarrativeSegment[];
  questions: string[];
  confirmedSummary: string | null;
  analysisId: string | null;
}

export interface BarrierAnalysisView {
  analysisId: string;
  source: OutputSource;
  sampleCount: number;
  hypotheses: Array<{
    id: string;
    label: string;
    evidence: string[];
    confidence: 'low' | 'medium' | 'high';
  }>;
  questions: Array<{ id: string; text: string }>;
}

export interface BarrierConfirmRequest {
  analysisId: string;
  reasonCode: ReasonCode | null;
  isCorrection: boolean;
  note?: string;
}

export interface AdjustmentChange {
  field: string;
  before: string;
  after: string;
}

/** POST /agent/adjustments option view. */
export interface AdjustmentOptionView {
  id: string;
  title: string;
  summary: string;
  changes: AdjustmentChange[];
  rationale: string;
  risks: string[];
  requiresExplicitConfirm: boolean;
  valid: boolean;
  invalidReason?: string;
  templates?: PlanTemplate[];
}

export interface AdjustmentPreviewRequest {
  templates: PlanTemplate[];
}

export interface AdjustmentPreviewView {
  valid: boolean;
  changes: AdjustmentChange[];
  risks: string[];
  requiresExplicitConfirm: boolean;
  templates: PlanTemplate[];
  invalidReason?: string;
}

export interface AdjustmentOptionsResponse {
  proposalId: string;
  options: AdjustmentOptionView[];
}

/** POST /plans/decisions. */
export interface PlanDecisionInput {
  requestId: string;
  optionId: string;
  decision: 'accept' | 'modify' | 'reject' | 'keep' | 'pause';
  reasonCode: ReasonCode | null;
  revised?: unknown;
}

export interface PlanDecisionResponse {
  requestId: string;
  plan: import('./plans.ts').Plan;
}

/** GET /changes/current. */
export interface CurrentChangeView {
  id: string;
  planId: string;
  nextPlanVersion: number;
  source: OutputSource;
  risk: RiskLevel;
  changes: AdjustmentChange[];
  reason: string;
  undoDeadline: string;
  undoable: boolean;
  createdAt: string;
}

/** GET /events and event action responses. */
export interface EventView {
  id: string;
  status: EventStatus;
  kind: string;
  title: string;
  detail: string;
  prompted: boolean;
  mergedWithWeeklyReview: boolean;
  createdAt: string;
}

export interface EventFeedbackInput {
  displayed: boolean;
  response?: 'deferred' | 'closed' | 'accepted' | 'dismissed';
}

export interface EventResolveInput {
  decision: 'adjust' | 'pause' | 'keep';
  reasonCode: ReasonCode | null;
}
