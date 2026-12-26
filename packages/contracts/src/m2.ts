import type { ReasonDetail } from './reasons.ts';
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

export interface BarrierConfirmRequest extends ReasonDetail {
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
  source?: 'agent' | 'rule_template';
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

export const keepReasons = {
  current_fits: '目前的节奏刚好',
  building_habit: '想先把习惯坚持下来',
  temporary_issue: '这周只是临时有事',
  need_more_time: '想再观察一周',
  upcoming_change: '下周日程还没确定',
  prefer_manual: '我想自己安排',
  other: '其他原因',
} as const;

export const rejectReasons = {
  keep_frequency: '想保留原来的频率',
  time_conflict: '新时间和日程冲突',
  too_demanding: '调整后仍然太累',
  wrong_action: '想换一种行动',
  wrong_barrier: '没有解决我遇到的问题',
  too_many_changes: '一次改动太多',
  prefer_alternative: '更喜欢另一个方案',
  other: '其他原因',
} as const;

export type DecisionReason = ReasonCode | keyof typeof keepReasons | keyof typeof rejectReasons;

/** POST /plans/decisions. */
export interface PlanDecisionInput extends ReasonDetail {
  requestId: string;
  optionId: string;
  decision: 'accept' | 'modify' | 'reject' | 'keep' | 'pause';
  reasonCode: DecisionReason | null;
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

export interface EventResolveInput extends ReasonDetail {
  decision: 'adjust' | 'pause' | 'keep';
  reasonCode: keyof typeof keepReasons | ReasonCode | null;
}

export interface ImpactPeriod {
  start: string;
  end: string;
  due: number;
  completed: number;
  skipped: number;
  activeDays: number;
}
export interface ReviewInsights {
  impact: null | {
    date: string;
    days: number;
    availableBefore: number;
    changes: AdjustmentChange[];
    before: ImpactPeriod | null;
    after: ImpactPeriod | null;
  };
  feedback: {
    id: string;
    source: 'skip'|'confirm'|'correction'|'reject'|'keep'|'followup';
    reason: DecisionReason;
    category: string;
    date: string;
  }[];
}
