import type {
  AdjustmentOption,
  AgentTaskType,
  BarrierAnalysis,
  CommitContext,
  Draft,
  Plan,
  WeeklyReview,
} from '@wellloop/contracts/types';
import { DomainError } from '../errors.ts';
import type { ContentLibrary } from '../content.ts';
import type { PlanService } from '../plans/service.ts';
import { assessPlanChange } from '../plans/risk.ts';
import { validatePlanTemplates } from '../plans/validation.ts';
import type { StatsProvider, WeekStats } from '../stats.ts';
import { AgentToolbox, type DraftScope, type ToolDefinition } from './toolbox.ts';
import { buildModelInput, type BarrierSummary, type ModelInput } from './input.ts';
import { alignWeekdaysToSlots, normalizeTemplates } from './normalize.ts';
import {
  generateInitialTemplates,
  ruleAdjustmentOptions,
  ruleBarrierAnalysis,
  ruleWeeklyReview,
} from './rules.ts';

export interface AgentModelRequest {
  task: AgentTaskType;
  input: ModelInput;
  tools: ToolDefinition[];
  toolbox: AgentToolbox;
  signal: AbortSignal;
}

/** Provider adapter is injected; no key means the deterministic rule fallback. */
export interface AgentModel {
  run(request: AgentModelRequest): Promise<unknown>;
}

export interface AgentServiceOptions {
  reasons?: (userId:string, context:CommitContext) => NonNullable<ModelInput['recentFeedback']>;
  model?: AgentModel | null;
  deadlineMs?: number;
}

class ModelTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ModelTimeout('model deadline exceeded'));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  }) as Promise<T>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * D03/D04 orchestrator: four tasks, 10-second total deadline, at most one
 * retry, source-labelled output, deterministic fallback when the model fails.
 */
export class AgentService {
  private readonly plans: PlanService;
  private readonly content: ContentLibrary;
  private readonly stats: StatsProvider;
  private readonly reasons: AgentServiceOptions['reasons'];
  private readonly model: AgentModel | null;
  private readonly deadlineMs: number;
  private readonly cancelEpochs = new Map<string, number>();

  constructor(
    plans: PlanService,
    content: ContentLibrary,
    stats: StatsProvider,
    options: AgentServiceOptions = {},
  ) {
    this.plans = plans;
    this.content = content;
    this.stats = stats;
    this.reasons = options.reasons;
    this.model = options.model ?? null;
    this.deadlineMs = options.deadlineMs ?? 10_000;
  }

  /** C05 cancellation hook: late model results must not save a draft. */
  cancelUser(userId: string): void {
    this.cancelEpochs.set(userId, (this.cancelEpochs.get(userId) ?? 0) + 1);
  }

  private assertNotCancelled(userId: string, epoch: number): void {
    if ((this.cancelEpochs.get(userId) ?? 0) !== epoch) {
      throw new DomainError('GENERATION_UNAVAILABLE', '任务已取消');
    }
  }

  async generateInitialPlan(userId: string, context: CommitContext): Promise<Draft> {
    if (this.plans.getCurrentPlan(userId)) {
      throw new DomainError('PLAN_ALREADY_EXISTS', '已有正式计划，请通过调整流程修改');
    }
    if (context.goal.status !== 'active') {
      throw new DomainError('VALIDATION_ERROR', '目标当前不可用于生成初始计划');
    }
    const approved = this.content.searchApprovedActions({ topicCode: context.goal.goalCode });
    if (approved.length === 0) {
      throw new DomainError('NO_APPROVED_ACTIONS', '当前目标没有可用的已审核行动');
    }

    const epoch = this.cancelEpochs.get(userId) ?? 0;
    const scope = this.scopeFor(userId, context);
    const toolbox = new AgentToolbox(
      userId,
      scope,
      context.preferences,
      this.content,
      this.plans,
      this.stats,
    );
    const stats = await this.stats.getWeekStats(userId);
    const input = this.inputFor('initial_plan', context, stats, [], null);

    if (this.model) {
      const deadline = Date.now() + this.deadlineMs;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        try {
          const raw = await this.callModel('initial_plan', input, toolbox, remaining);
          this.assertNotCancelled(userId, epoch);
          if (toolbox.draftId) return this.plans.getDraft(userId, toolbox.draftId);
          return this.saveAgentDraft(userId, scope, raw, context);
        } catch (error) {
          this.assertNotCancelled(userId, epoch);
          if (error instanceof DomainError && error.code === 'GENERATION_UNAVAILABLE' && error.message === '任务已取消') {
            throw error;
          }
          if (toolbox.draftId) return this.plans.getDraft(userId, toolbox.draftId);
          // One retry at most, sharing the original deadline.
        }
      }
    }

    this.assertNotCancelled(userId, epoch);
    const templates = generateInitialTemplates(context, this.content);
    return this.plans.createDraft(userId, {
      ...scope,
      source: 'rule_template',
      templates,
    });
  }

  async analyzeBarriers(
    userId: string,
    context: CommitContext,
    confirmed: BarrierSummary[] = [],
  ): Promise<BarrierAnalysis> {
    const stats = await this.stats.getWeekStats(userId);
    const plan = this.plans.getCurrentPlan(userId);
    const input = this.inputFor('barriers', context, stats, confirmed, plan);
    input.recentFeedback = this.reasons?.(userId,context) ?? [];
    const toolbox = this.toolboxFor(userId, context);
    if (this.model) {
      try {
        const raw = await this.callModel('barriers', input, toolbox, this.deadlineMs);
        const parsed = parseBarrierAnalysis(raw, stats);
        if (parsed) return parsed;
      } catch {
        // Display C's statistics instead.
      }
    }
    return ruleBarrierAnalysis(stats);
  }

  async weeklyReview(userId: string, context: CommitContext, confirmed: BarrierSummary[] = []): Promise<WeeklyReview> {
    const stats = await this.stats.getWeekStats(userId);
    const plan = this.plans.getCurrentPlan(userId);
    const input = this.inputFor('weekly_review', context, stats, confirmed, plan);
    input.recentFeedback = this.reasons?.(userId,context) ?? [];
    const toolbox = this.toolboxFor(userId, context);
    if (this.model) {
      try {
        const raw = await this.callModel('weekly_review', input, toolbox, this.deadlineMs);
        const parsed = parseWeeklyReview(raw);
        if (parsed) return parsed;
      } catch {
        // Fall through to raw statistics.
      }
    }
    const review = ruleWeeklyReview(stats);
    const latest = input.recentFeedback[0];
    if (latest) {
      const scene = {skip:'跳过行动',confirm:'确认原因',correction:'纠正原因',keep:'保留计划',reject:'拒绝方案',followup:'跟进反馈'};
      review.narrative += ' 最近一次反馈（' + scene[latest.source] + '）是「' + latest.category + '」，近 28 天同类反馈共 ' + latest.count + ' 次。';
    }
    return review;
  }

  async suggestAdjustments(
    userId: string,
    context: CommitContext,
    planId?: string,
    confirmed: BarrierSummary[] = [],
  ): Promise<AdjustmentOption[]> {
    const plan = planId
      ? this.plans.getPlan(userId, planId)
      : this.plans.getCurrentPlan(userId);
    if (!plan) throw new DomainError('NOT_FOUND', '没有可调整的正式计划');
    const stats = await this.stats.getWeekStats(userId);
    const input = this.inputFor('adjustments', context, stats, confirmed, plan);
    input.recentFeedback = this.reasons?.(userId,context) ?? [];
    const toolbox = this.toolboxFor(userId, context);

    if (this.model) {
      try {
        const raw = await this.callModel('adjustments', input, toolbox, this.deadlineMs);
        const options = parseAdjustmentOptions(raw, plan, context, this.content).filter((option) => {
          try {
            this.plans.validateTemplates(
              option.templates,
              context.preferences,
              context.goal.goalCode,
            );
            return true;
          } catch {
            return false;
          }
        });
        if (options.length >= 2) return options.map(option=>({...option,source:'agent' as const}));
      } catch {
        // Fall through to rule options.
      }
    }
    return ruleAdjustmentOptions(plan, context, this.content, confirmed, input.recentFeedback).map(option=>({...option,source:'rule_template' as const}));
  }

  private toolboxFor(userId: string, context: CommitContext): AgentToolbox {
    return new AgentToolbox(
      userId,
      this.scopeFor(userId, context),
      context.preferences,
      this.content,
      this.plans,
      this.stats,
    );
  }

  private scopeFor(userId: string, context: CommitContext): DraftScope {
    const current = this.plans.getCurrentPlan(userId);
    return {
      goalId: context.goal.id,
      goalCode: context.goal.goalCode,
      goalRevision: context.goal.revision,
      preferencesRevision: context.preferences.revision,
      evidenceRevision: context.evidenceRevision,
      basePlanVersion: current?.version ?? 0,
      dataGeneration: context.dataGeneration,
    };
  }

  private inputFor(
    task: AgentTaskType,
    context: CommitContext,
    stats: WeekStats,
    barriers: BarrierSummary[],
    plan: Plan | null,
  ): ModelInput {
    const candidates = this.content.searchApprovedActions({ topicCode: context.goal.goalCode });
    const input = buildModelInput(
      task,
      context,
      stats,
      this.content.getTopic(context.goal.goalCode)?.title ?? context.goal.goalCode,
      candidates.map((action) => action.actionId),
      barriers,
      plan,
    );
    if (task === 'initial_plan' || task === 'adjustments') {
      input.candidates = candidates.map(({actionId, actionVersion, title, durationMinutes}) => ({
        actionId, actionVersion, title, durationMinutes,
      }));
    }
    return input;
  }

  private saveAgentDraft(
    userId: string,
    scope: DraftScope,
    raw: unknown,
    context: CommitContext,
  ): Draft {
    const templates = alignWeekdaysToSlots(normalizeTemplates(raw, this.content), context.preferences);
    this.plans.validateTemplates(templates, context.preferences, scope.goalCode);
    return this.plans.createDraft(userId, { ...scope, source: 'agent', templates });
  }

  private async callModel(
    task: AgentTaskType,
    input: ModelInput,
    toolbox: AgentToolbox,
    remainingMs: number,
  ): Promise<unknown> {
    if (!this.model) throw new DomainError('GENERATION_UNAVAILABLE', '未配置模型');
    const controller = new AbortController();
    try {
      return await withTimeout(
        this.model.run({
          task,
          input,
          tools: toolbox.definitions,
          toolbox,
          signal: controller.signal,
        }),
        remainingMs,
        controller,
      );
    } catch (error) {
      if (error instanceof ModelTimeout) {
        throw new DomainError('GENERATION_UNAVAILABLE', '模型响应超时');
      }
      throw error;
    }
  }
}

function parseBarrierAnalysis(raw: unknown, stats: WeekStats): BarrierAnalysis | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.hypotheses) || !Array.isArray(raw.questions)) return null;
  // Below three valid records no corrective hypothesis may be shown, even if
  // the model volunteers one.
  if (stats.validRecordCount < 3 && raw.hypotheses.length > 0) return null;
  const hypotheses: BarrierAnalysis['hypotheses'] = [];
  for (const item of raw.hypotheses.slice(0, 2)) {
    if (!isRecord(item)) return null;
    if (
      typeof item.label !== 'string' ||
      !Array.isArray(item.evidence) ||
      !item.evidence.every((e) => typeof e === 'string') ||
      !['low', 'medium', 'high'].includes(String(item.confidence))
    ) {
      return null;
    }
    hypotheses.push({
      id: typeof item.id === 'string' ? item.id : `hyp_${hypotheses.length + 1}`,
      label: item.label,
      evidence: item.evidence,
      confidence: item.confidence as 'low' | 'medium' | 'high',
    });
  }
  const questions = raw.questions.slice(0, 2).map((item, index) => {
    if (!isRecord(item) || typeof item.text !== 'string') return null;
    return { id: typeof item.id === 'string' ? item.id : `q_${index + 1}`, text: item.text };
  });
  if (questions.some((q) => q === null)) return null;
  return {
    source: 'agent',
    sampleCount: stats.validRecordCount,
    hypotheses,
    questions: questions as BarrierAnalysis['questions'],
  };
}

function parseWeeklyReview(raw: unknown): WeeklyReview | null {
  if (!isRecord(raw) || typeof raw.narrative !== 'string') return null;
  if (!Array.isArray(raw.evidence) || !raw.evidence.every((e) => typeof e === 'string')) return null;
  return { source: 'agent', narrative: raw.narrative, evidence: raw.evidence };
}

function parseAdjustmentOptions(
  raw: unknown,
  plan: Plan,
  context: CommitContext,
  content: ContentLibrary,
): AdjustmentOption[] {
  if (!isRecord(raw) || !Array.isArray(raw.options)) return [];
  const out: AdjustmentOption[] = [];
  for (const item of raw.options) {
    if (!isRecord(item) || typeof item.label !== 'string' || typeof item.rationale !== 'string') {
      continue;
    }
    try {
      const templates = normalizeTemplates(item.templates, content);
      validatePlanTemplates(templates, content, context.preferences, context.goal.goalCode);
      const assessment = assessPlanChange(
        plan.templates,
        templates,
        context.autonomy,
        context.preferences,
        content,
      );
      out.push({
        id: typeof item.id === 'string' ? item.id : `opt_${out.length + 1}`,
        label: item.label,
        rationale: item.rationale,
        risk: assessment.risk,
        templates,
      });
    } catch {
      // Drop invalid candidate options; the rule fallback remains available.
    }
  }
  return out.slice(0, 3);
}
