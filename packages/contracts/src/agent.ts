import type { OutputSource, PlanTemplate, RiskLevel } from './plans.ts';

export type AgentTaskType = 'initial_plan' | 'barriers' | 'weekly_review' | 'adjustments';

export interface AgentDraftOutput {
  source: OutputSource;
  templates: PlanTemplate[];
}

export interface BarrierHypothesis {
  id: string;
  label: string;
  evidence: string[];
  confidence: 'low' | 'medium' | 'high';
}

export interface ClarifyingQuestion {
  id: string;
  text: string;
}

export interface BarrierAnalysis {
  source: OutputSource;
  sampleCount: number;
  hypotheses: BarrierHypothesis[];
  questions: ClarifyingQuestion[];
}

export interface AdjustmentOption {
  source?: 'agent' | 'rule_template';
  id: string;
  label: string;
  rationale: string;
  risk: RiskLevel;
  templates: PlanTemplate[];
}

export interface WeeklyReview {
  source: OutputSource;
  narrative: string;
  evidence: string[];
}

export type AgentFailureCode =
  | 'GENERATION_UNAVAILABLE'
  | 'NO_APPROVED_ACTIONS'
  | 'INVALID_OUTPUT'
  | 'OUT_OF_SCOPE';
