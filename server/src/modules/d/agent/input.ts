import type { Signal } from '../../reasons.ts';
import type {
  AgentTaskType,
  CommitContext,
  Plan,
  PlanTemplate,
  SkipReasonCode,
} from '@wellloop/contracts/types';
import type { WeekStats } from '../stats.ts';

export interface BarrierSummary {
  reasonCode: SkipReasonCode;
  count: number;
  confirmed: boolean;
}

/**
 * The only payload allowed to reach a model. No user id, email, token, raw
 * record rows, free text, or other account data.
 */
export interface ModelInput {
  recentFeedback?: Signal[];
  task: AgentTaskType;
  goalCode: string;
  goalTitle: string;
  preferences: {
    timezone: string;
    availableSlots: Array<{ weekdays: number[]; start: string; end: string }>;
    reminderLimit: number;
    quietHours: { start: string; end: string } | null;
  };
  stats: WeekStats;
  barrierSummary: Array<{ reasonCode: SkipReasonCode; count: number; confirmed: boolean }>;
  candidates?: Array<{ actionId: string; actionVersion: number; title: string; durationMinutes: number }>;
  candidateActionIds: string[];
  currentTemplates: Array<{
    actionId: string;
    weekdays: number[];
    startTime: string;
    durationMinutes: number;
  }>;
}

function summaryTemplates(plan: Plan | null): ModelInput['currentTemplates'] {
  if (!plan) return [];
  return plan.templates.map((template: PlanTemplate) => ({
    actionId: template.actionId,
    weekdays: [...template.weekdays],
    startTime: template.startTime,
    durationMinutes: template.durationMinutes,
  }));
}

export function buildModelInput(
  task: AgentTaskType,
  context: CommitContext,
  stats: WeekStats,
  goalTitle: string,
  candidateActionIds: string[],
  barrierSummary: BarrierSummary[],
  currentPlan: Plan | null,
): ModelInput {
  return {
    task,
    goalCode: context.goal.goalCode,
    goalTitle,
    preferences: {
      timezone: context.preferences.timezone,
      availableSlots: context.preferences.availableSlots.map((slot) => ({
        weekdays: [...slot.weekdays],
        start: slot.start,
        end: slot.end,
      })),
      reminderLimit: context.preferences.reminderLimit,
      quietHours: context.preferences.quietHours
        ? { ...context.preferences.quietHours }
        : null,
    },
    stats: structuredClone(stats),
    barrierSummary: barrierSummary
      .filter((item) => item.confirmed)
      .map((item) => ({ ...item })),
    candidateActionIds: [...candidateActionIds],
    currentTemplates: summaryTemplates(currentPlan),
  };
}
