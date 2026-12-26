import { localDate } from '../../../lib/local-time.ts';
import { otherDetail, saveReason, reasonLabels } from '../../reasons.ts';
import { keepReasons, rejectReasons } from '@wellloop/contracts/types';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AdjustmentChange, ReviewInsights, DecisionReason,
  AdjustmentOptionView,
  AdjustmentOptionsResponse,
  AdjustmentPreviewView,
  AutonomyLevel,
  AutonomyPolicy,
  AutonomyView,
  BarrierAnalysisView,
  BarrierConfirmRequest,
  ChangeView,
  CommitContext,
  CurrentChangeView,
  EventResolveInput,
  EventView,
  Plan,
  PlanDecisionInput,
  PlanDecisionResponse,
  PlanTemplate,
  ReasonCode,
  ReviewNarrativeSegment,
  ReviewView,
  RiskLevel,
  SkipReasonCode,
  WeekStats,
} from '@wellloop/contracts/types';
import { ApiError } from '../../../lib/errors.ts';
import { readSettingsContext } from '../../settings/service.ts';
import { invalidateEvidence, readEvidenceRevision } from '../../stats/evidence.ts';
import type { StatsService } from '../../stats/service.ts';
import type { AgentService } from '../agent/service.ts';
import type { BarrierSummary } from '../agent/input.ts';
import { normalizeTemplates } from '../agent/normalize.ts';
import type { PlanChangeService } from '../changes.ts';
import type { ContentLibrary } from '../content.ts';
import type { AccountabilityService } from '../events.ts';
import { assessPlanChange } from '../plans/risk.ts';
import { createPlanDependencies } from './plan-dependencies.ts';
import type { PlanService } from '../plans/service.ts';
import type { PlanStore } from '../plans/store.ts';

type Row = Record<string, unknown>;

const SKIP_REASONS: SkipReasonCode[] = [
  'time_conflict',
  'too_tired',
  'forgot',
  'unsuitable',
  'other',
];

const REASON_LABEL: Record<ReasonCode, string> = {
  time_conflict: '时间冲突',
  too_tired: '太累',
  forgot: '忘记',
  unsuitable: '不合适',
  other: '其他',
};

const AUTONOMY_CEILING: Record<
  AutonomyLevel,
  { allowTimeShift: boolean; allowReminderFix: boolean; allowEquivalentSwap: boolean }
> = {
  conservative: { allowTimeShift: false, allowReminderFix: false, allowEquivalentSwap: false },
  balanced: { allowTimeShift: true, allowReminderFix: true, allowEquivalentSwap: false },
  active: { allowTimeShift: true, allowReminderFix: true, allowEquivalentSwap: true },
};

const OPTION_TTL_MS = 30 * 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isReasonCode(value: unknown): value is ReasonCode {
  return typeof value === 'string' && (SKIP_REASONS as string[]).includes(value);
}

function validDecisionReason(decision: unknown, value: unknown): boolean {
  if (isReasonCode(value)) return true;
  if (typeof value !== 'string') return false;
  return (decision === 'keep' && Object.hasOwn(keepReasons, value)) ||
    (decision === 'reject' && Object.hasOwn(rejectReasons, value));
}

function assertExactKeys(body: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!isRecord(body)) throw new ApiError(400, 'VALIDATION_ERROR', '请求体必须是对象');
  const keys = Object.keys(body);
  for (const key of keys) {
    if (!required.includes(key) && !optional.includes(key)) {
      throw new ApiError(400, 'VALIDATION_ERROR', `不支持的字段：${key}`, { field: key });
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(body, key)) {
      throw new ApiError(400, 'VALIDATION_ERROR', `缺少字段：${key}`, { field: key });
    }
  }
  return body;
}

function parseTemplates(value: unknown): PlanTemplate[] {
  return JSON.parse(String(value)) as PlanTemplate[];
}

export function readAutonomyPolicy(db: DatabaseSync, userId: string): AutonomyPolicy {
  const row = db.prepare('SELECT * FROM d_autonomy WHERE user_id = ?').get(userId) as Row | undefined;
  if (!row) {
    return {
      level: 'conservative',
      allowTimeShift: false,
      allowReminderConflictFix: false,
      allowEquivalentSubstitution: false,
    };
  }
  return {
    level: row.level as AutonomyLevel,
    allowTimeShift: Boolean(row.allow_time_shift),
    allowReminderConflictFix: Boolean(row.allow_reminder_conflict_fix),
    allowEquivalentSubstitution: Boolean(row.allow_equivalent_substitution),
  };
}

function readAutonomyView(db: DatabaseSync, userId: string): AutonomyView {
  const row = db.prepare('SELECT * FROM d_autonomy WHERE user_id = ?').get(userId) as Row | undefined;
  if (!row) {
    return {
      level: 'conservative',
      allowTimeShift: false,
      allowReminderFix: false,
      allowEquivalentSwap: false,
      revision: 0,
    };
  }
  return {
    level: row.level as AutonomyLevel,
    allowTimeShift: Boolean(row.allow_time_shift),
    allowReminderFix: Boolean(row.allow_reminder_conflict_fix),
    allowEquivalentSwap: Boolean(row.allow_equivalent_substitution),
    revision: Number(row.revision ?? 0),
  };
}

function ensureGoalContext(db: DatabaseSync, userId: string): CommitContext {
  const settings = readSettingsContext(db, userId);
  if (!settings.goal || !settings.preferences) {
    throw new ApiError(409, 'SETTINGS_REQUIRED', '请先完成目标与时间偏好设置');
  }
  return {
    goal: settings.goal,
    preferences: settings.preferences,
    evidenceRevision: readEvidenceRevision(db, userId),
    dataGeneration: settings.dataGeneration,
    autonomy: readAutonomyPolicy(db, userId),
  };
}

function templateWeekdaysLabel(days: number[]): string {
  return [...days].sort((a, b) => a - b).map((day) => `周${'一二三四五六日'[day - 1] ?? day}`).join('、');
}

function diffTemplates(before: PlanTemplate[], after: PlanTemplate[]): AdjustmentChange[] {
  const changes: AdjustmentChange[] = [];
  const beforeMap = new Map(before.map((item) => [item.actionId, item]));
  const afterMap = new Map(after.map((item) => [item.actionId, item]));
  for (const oldItem of before) {
    const newItem = afterMap.get(oldItem.actionId);
    if (!newItem) {
      changes.push({
        field: oldItem.title + '行动',
        before: `${oldItem.startTime} · ${oldItem.durationMinutes} 分钟`,
        after: '移除',
      });
      continue;
    }
    if (oldItem.startTime !== newItem.startTime || oldItem.durationMinutes !== newItem.durationMinutes) {
      changes.push({
        field: oldItem.title + '时段',
        before: `${oldItem.startTime} · ${oldItem.durationMinutes} 分钟`,
        after: `${newItem.startTime} · ${newItem.durationMinutes} 分钟`,
      });
    }
    if (oldItem.weekdays.join(',') !== newItem.weekdays.join(',')) {
      changes.push({
        field: oldItem.title + '频率',
        before: templateWeekdaysLabel(oldItem.weekdays),
        after: templateWeekdaysLabel(newItem.weekdays),
      });
    }
  }
  for (const newItem of after) {
    if (!beforeMap.has(newItem.actionId)) {
      changes.push({
        field: newItem.title + '行动',
        before: '无',
        after: `${newItem.startTime} · ${newItem.durationMinutes} 分钟`,
      });
    }
  }
  return changes;
}

function riskText(risk: RiskLevel): string {
  switch (risk) {
    case 'low':
      return '低风险：不改变行动结构与频率';
    case 'medium':
      return '中风险：需要明确确认';
    case 'high':
      return '高风险：实质变更，必须明确确认';
    default:
      return '未知风险：需要人工确认';
  }
}

function eventContent(event: {
  triggers: string[];
}): { kind: string; title: string; detail: string } {
  const labels: Record<string, string> = {
    skip_threshold: '连续跳过',
    reject_threshold: '连续拒绝',
    no_record_7d: '7 天未记录',
  };
  const parts = event.triggers.map((trigger) => labels[trigger] ?? trigger);
  return {
    kind: event.triggers.join('+'),
    title: parts.join(' / ') + '提醒',
    detail: '系统注意到近期的执行情况，可以稍后处理，或确认调整、暂停、保持当前计划。',
  };
}

function summaryText(row: Row | undefined): string | null {
  if (!row) return null;
  const note = row.note === null || row.note === undefined ? '' : String(row.note).trim();
  if (note) return note;
  const reason = row.reason_code;
  return typeof reason === 'string' && isReasonCode(reason) ? REASON_LABEL[reason] : null;
}

export class M2Service {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly content: ContentLibrary;
  private readonly plans: PlanService;
  private readonly agent: AgentService;
  private readonly changes: PlanChangeService;
  private readonly events: AccountabilityService;
  private readonly stats: StatsService;
  private readonly planStore: PlanStore;

  constructor(deps: {
    db: DatabaseSync;
    now: () => number;
    content: ContentLibrary;
    plans: PlanService;
    agent: AgentService;
    changes: PlanChangeService;
    events: AccountabilityService;
    stats: StatsService;
    planStore: PlanStore;
  }) {
    this.db = deps.db;
    this.now = deps.now;
    this.content = deps.content;
    this.plans = deps.plans;
    this.agent = deps.agent;
    this.changes = deps.changes;
    this.events = deps.events;
    this.stats = deps.stats;
    this.planStore = deps.planStore;
  }

  getAutonomy(userId: string): AutonomyView {
    return readAutonomyView(this.db, userId);
  }

  putAutonomy(userId: string, input: unknown): AutonomyView {
    const body = assertExactKeys(input, [
      'level',
      'allowTimeShift',
      'allowReminderFix',
      'allowEquivalentSwap',
      'baseRevision',
    ]);
    const level = body.level;
    if (level !== 'conservative' && level !== 'balanced' && level !== 'active') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'level 不合法', { field: 'level' });
    }
    const flags = ['allowTimeShift', 'allowReminderFix', 'allowEquivalentSwap'] as const;
    for (const key of flags) {
      if (typeof body[key] !== 'boolean') {
        throw new ApiError(400, 'VALIDATION_ERROR', `${key} 必须是布尔值`, { field: key });
      }
    }
    if (
      typeof body.baseRevision !== 'number' ||
      !Number.isSafeInteger(body.baseRevision) ||
      body.baseRevision < 0
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'baseRevision 不合法', { field: 'baseRevision' });
    }
    const ceiling = AUTONOMY_CEILING[level];
    for (const key of flags) {
      if (body[key] === true && !ceiling[key]) {
        throw new ApiError(400, 'VALIDATION_ERROR', `${key} 超出当前级别上限`, { field: key });
      }
    }
    const current = readAutonomyView(this.db, userId);
    if (body.baseRevision !== current.revision) {
      throw new ApiError(409, 'REVISION_CONFLICT', '自主权设置已更新，请确认', {
        currentAutonomy: current,
      });
    }
    const revision = current.revision + 1;
    const updatedAt = new Date(this.now()).toISOString();
    this.db
      .prepare(
        `INSERT INTO d_autonomy
          (user_id, level, allow_time_shift, allow_reminder_conflict_fix,
           allow_equivalent_substitution, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           level = excluded.level,
           allow_time_shift = excluded.allow_time_shift,
           allow_reminder_conflict_fix = excluded.allow_reminder_conflict_fix,
           allow_equivalent_substitution = excluded.allow_equivalent_substitution,
           updated_at = excluded.updated_at,
           revision = excluded.revision`,
      )
      .run(
        userId,
        level,
        body.allowTimeShift ? 1 : 0,
        body.allowReminderFix ? 1 : 0,
        body.allowEquivalentSwap ? 1 : 0,
        updatedAt,
        revision,
      );
    return readAutonomyView(this.db, userId);
  }

  private summaryRow(userId: string, context: CommitContext): Row | undefined {
    return this.db
      .prepare(
        `SELECT * FROM d_barrier_summary
         WHERE user_id = ? AND data_generation = ? AND goal_id = ?`,
      )
      .get(userId, context.dataGeneration, context.goal.id) as Row | undefined;
  }

  private confirmedBarriers(userId: string, context: CommitContext, stats: WeekStats): BarrierSummary[] {
    const row = this.summaryRow(userId, context);
    if (!row || Number(row.evidence_revision) !== context.evidenceRevision) return [];
    const reason = row.reason_code;
    if (typeof reason !== 'string' || !isReasonCode(reason)) return [];
    const count = stats.reasonCounts.find((item) => item.reasonCode === reason)?.count ?? 1;
    return [{ reasonCode: reason, count, confirmed: true }];
  }

  private persistAnalysis(
    userId: string,
    context: CommitContext,
    weekStart: string,
    analysis: {
      source: 'agent' | 'rule_template' | 'raw_stats';
      sampleCount: number;
      hypotheses: Array<{ id: string; label: string; evidence: string[]; confidence: 'low' | 'medium' | 'high' }>;
      questions: Array<{ id: string; text: string }>;
    },
  ): string {
    const analysisId = `an_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO d_barrier_analysis
          (analysis_id, user_id, data_generation, goal_id, week_start, evidence_revision,
           source, sample_count, hypotheses_json, questions_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        analysisId,
        userId,
        context.dataGeneration,
        context.goal.id,
        weekStart,
        context.evidenceRevision,
        analysis.source,
        analysis.sampleCount,
        JSON.stringify(analysis.hypotheses),
        JSON.stringify(analysis.questions),
        new Date(this.now()).toISOString(),
      );
    return analysisId;
  }

  private loadAnalysis(userId: string, analysisId: string): {
    analysisId: string;
    dataGeneration: number;
    goalId: string;
    evidenceRevision: number;
    source: 'agent' | 'rule_template' | 'raw_stats';
    sampleCount: number;
    hypotheses: Array<{ id: string; label: string; evidence: string[]; confidence: 'low' | 'medium' | 'high' }>;
    questions: Array<{ id: string; text: string }>;
  } | null {
    const row = this.db
      .prepare('SELECT * FROM d_barrier_analysis WHERE analysis_id = ? AND user_id = ?')
      .get(analysisId, userId) as Row | undefined;
    if (!row) return null;
    return {
      analysisId: String(row.analysis_id),
      dataGeneration: Number(row.data_generation),
      goalId: String(row.goal_id),
      evidenceRevision: Number(row.evidence_revision),
      source: row.source as 'agent' | 'rule_template' | 'raw_stats',
      sampleCount: Number(row.sample_count),
      hypotheses: JSON.parse(String(row.hypotheses_json)) as Array<{
        id: string;
        label: string;
        evidence: string[];
        confidence: 'low' | 'medium' | 'high';
      }>,
      questions: JSON.parse(String(row.questions_json)) as Array<{ id: string; text: string }>,
    };
  }

  private reviewView(
    userId: string,
    context: CommitContext,
    stats: WeekStats,
    analysisId: string,
    analysis: {
      source: 'agent' | 'rule_template' | 'raw_stats';
      hypotheses: Array<{ id: string; label: string; evidence: string[]; confidence: 'low' | 'medium' | 'high' }>;
      questions: Array<{ id: string; text: string }>;
    },
    weekly: { source: 'agent' | 'rule_template' | 'raw_stats'; narrative: string; evidence: string[] } | null,
  ): ReviewView {
    const narrative: ReviewNarrativeSegment[] = [];
    if (weekly) {
      narrative.push({
        id: `weekly_${randomUUID()}`,
        source: weekly.source,
        kind: weekly.source === 'raw_stats' ? 'raw_stats' : 'observation',
        text: weekly.narrative,
        evidence: weekly.evidence,
      });
    } else {
      const rate =
        stats.completionRate === null ? '暂无完成率' : `${Math.round(stats.completionRate * 100)}%`;
      narrative.push({
        id: `obs_${randomUUID()}`,
        source: 'rule_template',
        kind: 'observation',
        text: `本周到期 ${stats.dueCount} 个，完成 ${stats.completedCount} 个，完成率 ${rate}。`,
        evidence: [
          `到期行动 ${stats.dueCount} 个`,
          `完成 ${stats.completedCount} 个`,
          `有效记录 ${stats.validRecordCount} 条`,
        ],
      });
    }
    for (const hypothesis of analysis.hypotheses) {
      narrative.push({
        id: analysisId,
        source: analysis.source,
        kind: 'barrier_hypothesis',
        text: `假设：${hypothesis.label}`,
        evidence: hypothesis.evidence,
      });
    }
    const summary = this.summaryRow(userId, context);
    const confirmed =
      summary && Number(summary.evidence_revision) === context.evidenceRevision
        ? summaryText(summary)
        : null;
    return {
      stats,
      narrative,
      questions: analysis.questions.slice(0, 2).map((question) => question.text),
      confirmedSummary: confirmed,
      analysisId,
    };
  }

  async weeklyReview(userId: string, input: unknown): Promise<ReviewView> {
    const body = input === undefined ? {} : input;
    if (!isRecord(body)) throw new ApiError(400, 'VALIDATION_ERROR', '请求体必须是对象');
    for (const key of Object.keys(body)) {
      if (key !== 'weekStart') throw new ApiError(400, 'VALIDATION_ERROR', `不支持的字段：${key}`, { field: key });
    }
    const weekStart = body.weekStart;
    if (weekStart !== undefined && typeof weekStart !== 'string') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'weekStart 必须是日期字符串', { field: 'weekStart' });
    }
    const context = ensureGoalContext(this.db, userId);
    const stats = this.stats.getWeek(userId, weekStart, true);
    const confirmed = this.confirmedBarriers(userId, context, stats);
    const weekly = await this.agent.weeklyReview(userId, context, confirmed);
    const analysis = await this.agent.analyzeBarriers(userId, context, confirmed);
    const analysisId = this.persistAnalysis(userId, context, stats.weekStart, analysis);
    return this.reviewView(userId, context, stats, analysisId, analysis, weekly);
  }

  async analyzeBarriers(userId: string): Promise<{ analysis: BarrierAnalysisView }> {
    const context = ensureGoalContext(this.db, userId);
    const stats = this.stats.getWeek(userId, undefined, true);
    const confirmed = this.confirmedBarriers(userId, context, stats);
    const analysis = await this.agent.analyzeBarriers(userId, context, confirmed);
    const analysisId = this.persistAnalysis(userId, context, stats.weekStart, analysis);
    return {
      analysis: {
        analysisId,
        source: analysis.source,
        sampleCount: analysis.sampleCount,
        hypotheses: analysis.hypotheses,
        questions: analysis.questions,
      },
    };
  }

  confirmBarriers(userId: string, input: unknown): ReviewView {
    const body = assertExactKeys(input, ['analysisId', 'reasonCode', 'isCorrection'], ['note','topic']);
    if (typeof body.analysisId !== 'string' || !body.analysisId.trim()) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'analysisId 不合法', { field: 'analysisId' });
    }
    if (body.reasonCode !== null && !isReasonCode(body.reasonCode)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'reasonCode 不合法', { field: 'reasonCode' });
    }
    if (typeof body.isCorrection !== 'boolean') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'isCorrection 必须是布尔值', { field: 'isCorrection' });
    }
    if (
      body.note !== undefined &&
      (typeof body.note !== 'string' || body.note.length > 300)
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'note 不合法', { field: 'note' });
    }
    const context = ensureGoalContext(this.db, userId);
    const analysis = this.loadAnalysis(userId, body.analysisId);
    if (!analysis) throw new ApiError(404, 'NOT_FOUND', '分析不存在');
    if (
      analysis.dataGeneration !== context.dataGeneration ||
      analysis.goalId !== context.goal.id ||
      analysis.evidenceRevision !== context.evidenceRevision
    ) {
      throw new ApiError(409, 'EVIDENCE_STALE', '分析已过期，请重新获取周复盘', {
        currentEvidence: {
          dataGeneration: context.dataGeneration,
          goalRevision: context.goal.revision,
          preferencesRevision: context.preferences.revision,
          evidenceRevision: context.evidenceRevision,
        },
      });
    }
    const reasonCode = body.reasonCode as ReasonCode | null;
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    const detail = otherDetail(body);
    const existing = this.summaryRow(userId, context);
    const previousText = summaryText(existing);
    const nextText = note || (reasonCode ? REASON_LABEL[reasonCode] : previousText);
    const changed =
      Boolean(body.isCorrection) ||
      !existing ||
      existing.reason_code !== reasonCode ||
      previousText !== nextText;
    const nowIso = new Date(this.now()).toISOString();
    this.planStore.withTransaction(() => {
      if (reasonCode && changed) saveReason(this.db,userId,context.dataGeneration,context.goal.id,
        body.isCorrection ? 'correction' : 'confirm',reasonCode,this.now(),note,detail.topic);
      let evidenceRevision = context.evidenceRevision;
      if (changed) {
        evidenceRevision = invalidateEvidence(this.db, userId, {
          changeId: randomUUID(),
          dataGeneration: context.dataGeneration,
          cause: 'barrier_corrected',
        });
      }
      this.db
        .prepare(
          `INSERT INTO d_barrier_summary
            (user_id, data_generation, goal_id, analysis_id, reason_code, note, is_correction,
             confirmed_at, evidence_revision)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, data_generation, goal_id) DO UPDATE SET
             analysis_id = excluded.analysis_id,
             reason_code = excluded.reason_code,
             note = excluded.note,
             is_correction = excluded.is_correction,
             confirmed_at = excluded.confirmed_at,
             evidence_revision = excluded.evidence_revision`,
        )
        .run(
          userId,
          context.dataGeneration,
          context.goal.id,
          analysis.analysisId,
          reasonCode,
          nextText,
          body.isCorrection ? 1 : 0,
          nowIso,
          evidenceRevision,
        );
    });
    const refreshedContext = ensureGoalContext(this.db, userId);
    const stats = this.stats.getWeek(userId, undefined, true);
    return this.reviewView(
      userId,
      refreshedContext,
      stats,
      analysis.analysisId,
      { ...analysis, hypotheses: [], questions: [] },
      null,
    );
  }

  private validOption(userId: string, optionId: string, context: CommitContext, current: Plan, nowMs: number) {
    if (!optionId) {
      throw new ApiError(400, 'VALIDATION_ERROR', '缺少 optionId', { field: 'optionId' });
    }
    const optionRow = this.db
      .prepare('SELECT * FROM d_adjustment_option WHERE option_id = ? AND user_id = ?')
      .get(optionId, userId) as Row | undefined;
    if (!optionRow) throw new ApiError(404, 'NOT_FOUND', '调整方案不存在');
    if (
      Number(optionRow.data_generation) !== context.dataGeneration ||
      Number(optionRow.evidence_revision) !== context.evidenceRevision ||
      String(optionRow.goal_id) !== context.goal.id ||
      String(optionRow.plan_id) !== current.id ||
      Number(optionRow.plan_version) !== current.version ||
      Date.parse(String(optionRow.expires_at)) <= nowMs
    ) {
      throw new ApiError(409, 'EVIDENCE_STALE', '调整方案已过期，请重新生成', {
        currentEvidence: {
          dataGeneration: context.dataGeneration,
          goalRevision: context.goal.revision,
          preferencesRevision: context.preferences.revision,
          evidenceRevision: context.evidenceRevision,
        },
      });
    }
    return optionRow;
  }

  previewAdjustment(userId: string, input: unknown): AdjustmentOptionView {
    const body = assertExactKeys(input, ['optionId', 'revised']);
    if (typeof body.optionId !== 'string') throw new ApiError(400, 'VALIDATION_ERROR', '请选择方案');
    const context = ensureGoalContext(this.db, userId);
    const current = this.plans.getCurrentPlan(userId);
    if (!current) throw new ApiError(404, 'NOT_FOUND', '当前没有正式计划');
    this.validOption(userId, body.optionId, context, current, this.now());
    const templates = normalizeTemplates(body.revised, this.content);
    this.plans.validateTemplates(templates, context.preferences, context.goal.goalCode);
    const view = this.toAdjustmentView(userId, context, current, {
      id: body.optionId, label: '自定义安排', rationale: '按你修改的时间重新安排。', templates,
    });
    if (!view.changes.length) throw new ApiError(400, 'VALIDATION_ERROR', '与当前计划相同，无需调整');
    return view;
  }

  private toAdjustmentView(
    userId: string,
    context: CommitContext,
    plan: Plan,
    option: {
      id: string;
      label: string;
      rationale: string;
      templates: PlanTemplate[];
    },
  ): AdjustmentOptionView {
    const assessment = assessPlanChange(
      plan.templates,
      option.templates,
      context.autonomy,
      context.preferences,
      this.content,
    );
    return {
      id: option.id,
      title: option.label,
      templates: option.templates,
      summary: option.rationale,
      changes: diffTemplates(plan.templates, option.templates),
      rationale: option.rationale,
      risks: [riskText(assessment.risk), ...assessment.reasons],
      requiresExplicitConfirm: !assessment.autoAllowed,
      valid: true,
    };
  }

  previewTemplates(userId: string, input: unknown): AdjustmentPreviewView {
    const body = assertExactKeys(input, ['templates']);
    const context = ensureGoalContext(this.db, userId);
    const plan = this.plans.getCurrentPlan(userId);
    if (!plan) throw new ApiError(409, 'PLAN_CHANGE_REQUIRED', '请先确认初始计划');
    try {
      const templates = normalizeTemplates(body.templates, this.content);
      this.plans.validateTemplates(templates, context.preferences, context.goal.goalCode);
      const assessment = assessPlanChange(
        plan.templates,
        templates,
        context.autonomy,
        context.preferences,
        this.content,
      );
      return {
        valid: true,
        changes: diffTemplates(plan.templates, templates),
        risks: [riskText(assessment.risk), ...assessment.reasons],
        requiresExplicitConfirm: !assessment.autoAllowed,
        templates,
      };
    } catch (error) {
      if (error instanceof ApiError) {
        return {
          valid: false,
          changes: [],
          risks: [],
          requiresExplicitConfirm: true,
          templates: Array.isArray(body.templates) ? (body.templates as PlanTemplate[]) : [],
          invalidReason: error.message,
        };
      }
      const message = error instanceof Error ? error.message : '方案校验未通过';
      return {
        valid: false,
        changes: [],
        risks: [],
        requiresExplicitConfirm: true,
        templates: Array.isArray(body.templates) ? (body.templates as PlanTemplate[]) : [],
        invalidReason: message,
      };
    }
  }

  async getAdjustments(userId: string, input: unknown): Promise<AdjustmentOptionsResponse> {
    if (input !== undefined && !isRecord(input)) {
      throw new ApiError(400, 'VALIDATION_ERROR', '请求体必须是对象');
    }
    const context = ensureGoalContext(this.db, userId);
    const plan = this.plans.getCurrentPlan(userId);
    if (!plan) throw new ApiError(409, 'PLAN_CHANGE_REQUIRED', '请先确认初始计划');
    const stats = this.stats.getWeek(userId, undefined, true);
    const confirmed = this.confirmedBarriers(userId, context, stats);
    const rawOptions = await this.agent.suggestAdjustments(userId, context, plan.id, confirmed);
    if (rawOptions.length < 2) {
      throw new ApiError(503, 'GENERATION_UNAVAILABLE', '当前无法生成至少两个调整方案');
    }
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + OPTION_TTL_MS).toISOString();
    const proposalId = `prop_${randomUUID()}`;
    const views: AdjustmentOptionView[] = [];
    this.planStore.withTransaction(() => {
      this.db
        .prepare('DELETE FROM d_adjustment_option WHERE user_id = ? AND expires_at <= ?')
        .run(userId, nowIso);
      const insert = this.db.prepare(
        `INSERT INTO d_adjustment_option
          (option_id, proposal_id, user_id, data_generation, evidence_revision, goal_id,
           plan_id, plan_version, label, rationale, risk, templates_json, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const option of rawOptions.slice(0, 3)) {
        const optionId = `opt_${randomUUID()}`;
        const storedOption = { ...option, id: optionId };
        insert.run(
          optionId,
          proposalId,
          userId,
          context.dataGeneration,
          context.evidenceRevision,
          context.goal.id,
          plan.id,
          plan.version,
          storedOption.label,
          storedOption.rationale,
          storedOption.risk,
          JSON.stringify(storedOption.templates),
          nowIso,
          expiresAt,
        );
        views.push({...this.toAdjustmentView(userId, context, plan, storedOption), source:option.source});
      }
    });
    return { proposalId, options: views };
  }

  submitDecision(userId: string, input: unknown): PlanDecisionResponse {
    const body = assertExactKeys(
      input,
      ['requestId', 'decision'],
      ['optionId', 'reasonCode', 'revised','note','topic'],
    ) as unknown as Partial<PlanDecisionInput> & { decision: string };
    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'requestId 不合法', { field: 'requestId' });
    }
    const decisions = ['accept', 'modify', 'reject', 'keep', 'pause'] as const;
    if (!decisions.includes(body.decision as (typeof decisions)[number])) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'decision 不合法', { field: 'decision' });
    }
    if (body.reasonCode !== undefined && body.reasonCode !== null && !validDecisionReason(body.decision, body.reasonCode)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'reasonCode 不合法', { field: 'reasonCode' });
    }
    if (body.optionId !== undefined && typeof body.optionId !== 'string') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'optionId 不合法', { field: 'optionId' });
    }
    const requestId = body.requestId.trim();
    const decision = body.decision as PlanDecisionInput['decision'];
    const optionId = body.optionId ?? '';
    const reasonCode = body.reasonCode ?? null;
    const detail = otherDetail({...body});
    const payloadHash = JSON.stringify({
      optionId,
      decision,
      reasonCode,
      ...(detail.note ? { topic: detail.topic, noteHash: createHash('sha256').update(detail.note).digest('hex') } : {}),
      revised: body.revised ?? null,
    });
    const nowMs = this.now();
    const now = new Date(nowMs);
    return this.planStore.withTransaction(() => {
      const existing = this.planStore.getRequest(userId, requestId);
      if (existing) {
        if (existing.kind !== 'decide_plan' || existing.payloadHash !== payloadHash) {
          throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'requestId 已用于不同的决定');
        }
        return existing.result as PlanDecisionResponse;
      }
      const context = ensureGoalContext(this.db, userId);
      const current = this.plans.getCurrentPlan(userId);
      if (!current) throw new ApiError(404, 'NOT_FOUND', '当前没有正式计划');
      if (reasonCode && (decision === 'reject' || decision === 'keep')) {
        saveReason(this.db,userId,context.dataGeneration,context.goal.id,decision,reasonCode,nowMs,detail.note,detail.topic);
      }
      let resultPlan: Plan = current;

      if (decision === 'accept' || decision === 'modify') {
        const optionRow = this.validOption(userId, optionId, context, current, nowMs);
        let templates: PlanTemplate[];
        if (decision === 'modify') {
          if (body.revised === undefined) throw new ApiError(400, 'VALIDATION_ERROR', '请先修改并预览方案');
          templates = normalizeTemplates(body.revised, this.content);
          this.plans.validateTemplates(templates, context.preferences, context.goal.goalCode);
        } else {
          templates = parseTemplates(optionRow.templates_json);
        }
        const applied = this.changes.applyCurrentPlanChange(
          userId,
          current.id,
          templates,
          context,
          'manual',
        );
        resultPlan = applied.plan;
        this.recordPlanAcceptance(userId, context, optionRow, applied.plan, nowMs, now.toISOString());
        this.planStore.saveAudit({
          id: `aud_${randomUUID()}`,
          userId,
          action: `plan.decision.${decision}`,
          planId: current.id,
          planVersion: applied.plan.version,
          detail: { optionId, reasonCode, changeId: applied.change.changeId },
          at: now.toISOString(),
        });
        if (decision === 'modify') {
          this.planStore.saveDecision({
            id: `dec_${randomUUID()}`,
            userId,
            planId: current.id,
            planVersion: applied.plan.version,
            decision: 'modify',
            reason: reasonCode,
            at: now.toISOString(),
          });
        }
        this.events.onDecision({
          userId,
          goalId: context.goal.id,
          operationId: requestId,
          decision,
          confirmed: true,
          at: now,
        });
      } else if (decision === 'pause') {
        if (current.status === 'active') {
          resultPlan = this.plans.setPaused(userId, current.id, true, 'plan_decision_pause');
          this.events.onPause(userId, current.goalId, true, now);
        }
      } else {
        this.planStore.saveDecision({
          id: `dec_${randomUUID()}`,
          userId,
          planId: current.id,
          planVersion: current.version,
          decision,
          reason: reasonCode,
          at: now.toISOString(),
        });
        this.planStore.saveAudit({
          id: `aud_${randomUUID()}`,
          userId,
          action: `plan.decision.${decision}`,
          planId: current.id,
          planVersion: current.version,
          detail: { optionId, reasonCode },
          at: now.toISOString(),
        });
        this.events.onDecision({
          userId,
          goalId: context.goal.id,
          operationId: requestId,
          decision,
          confirmed: true,
          at: now,
        });
      }

      const result: PlanDecisionResponse = { requestId, plan: resultPlan };
      this.planStore.saveRequest({
        userId,
        requestId,
        kind: 'decide_plan',
        payloadHash,
        result,
        createdAt: now.toISOString(),
      });
      return result;
    });
  }

  setPlanPaused(userId: string, paused: boolean): { plan: Plan } {
    const nowMs = this.now();
    const now = new Date(nowMs);
    return this.planStore.withTransaction(() => {
      const current = this.plans.getCurrentPlan(userId);
      if (!current) throw new ApiError(404, 'NOT_FOUND', '当前没有正式计划');
      if (current.status === (paused ? 'paused' : 'active')) return { plan: current };
      const plan = this.plans.setPaused(
        userId,
        current.id,
        paused,
        paused ? 'user_pause' : 'user_resume',
      );
      this.events.onPause(userId, current.goalId, paused, now);
      return { plan };
    });
  }

  /**
   * Low-risk automatic maintenance: only applies an option when the user's
   * autonomy flags authorize it; otherwise leaves the plan untouched.
   */
  async runAutomaticMaintenance(userId: string): Promise<{
    applied: boolean;
    plan: Plan;
    change?: ChangeView;
  }> {
    const context = ensureGoalContext(this.db, userId);
    const plan = this.plans.getCurrentPlan(userId);
    if (!plan) throw new ApiError(404, 'NOT_FOUND', '当前没有正式计划');
    if (plan.status !== 'active') {
      throw new ApiError(409, 'PLAN_CHANGE_REQUIRED', '暂停的计划不能自动维护');
    }
    const stats = this.stats.getWeek(userId, undefined, true);
    const confirmed = this.confirmedBarriers(userId, context, stats);
    const options = await this.agent.suggestAdjustments(userId, context, plan.id, confirmed);
    for (const option of options) {
      const assessment = assessPlanChange(
        plan.templates,
        option.templates,
        context.autonomy,
        context.preferences,
        this.content,
      );
      if (assessment.risk === 'low' && assessment.autoAllowed) {
        const applied = this.changes.applyCurrentPlanChange(
          userId,
          plan.id,
          option.templates,
          context,
          'auto',
        );
        return { applied: true, plan: applied.plan, change: applied.change };
      }
    }
    return { applied: false, plan };
  }

  insights(userId:string):ReviewInsights {
    const context=ensureGoalContext(this.db,userId);
    const plan=this.plans.getCurrentPlan(userId);
    const change=this.currentChange(userId).change;
    const now=this.now();
    const rows=this.db.prepare(`SELECT id,source,reason,category,created_at FROM d_reason_feedback
      WHERE user_id=? AND data_generation=? AND goal_id=? AND created_at BETWEEN ? AND ? ORDER BY id DESC`)
      .all(userId,context.dataGeneration,context.goal.id,now-28*86400000,now);
    const feedback=rows.map(row=>({
      id:String(row.id)+'-'+String(row.created_at),source:row.source as ReviewInsights['feedback'][number]['source'],
      reason:row.reason as DecisionReason,category:String(row.category),
      date:localDate(Number(row.created_at),context.preferences.timezone),
    }));
    const impact=plan && change && plan.id===change.planId && plan.version===change.nextPlanVersion
      ? {...this.stats.impact(userId,plan.id,plan.version,change.createdAt),changes:change.changes} : null;
    return {impact,feedback};
  }

  changeFeedback(userId:string,id:string,input:unknown) {
    const body=assertExactKeys(input,['action'],['reasonCode','topic','note']);
    const context=ensureGoalContext(this.db,userId);
    this.planStore.withTransaction(()=>{
      const now=this.now();
      const row=this.db.prepare(`SELECT * FROM d_reason_feedback WHERE (id || '-' || created_at)=? AND user_id=? AND data_generation=? AND goal_id=?
        AND created_at BETWEEN ? AND ?`).get(id,userId,context.dataGeneration,context.goal.id,now-28*86400000,now);
      if(!row) throw new ApiError(404,'NOT_FOUND','反馈已过期或不存在');
      if(body.action==='remove'){
        this.db.prepare('DELETE FROM d_reason_feedback WHERE id=?').run(Number(row.id));
      } else if(body.action==='correct'){
        const decision=row.source==='followup'?'keep':row.source;
        const code=body.reasonCode;
        if(!validDecisionReason(decision,code)) throw new ApiError(400,'VALIDATION_ERROR','请重新选择原因');
        const detail=otherDetail(body);
        this.db.prepare('UPDATE d_reason_feedback SET reason=?,category=?,note=? WHERE id=?')
          .run(String(code), detail.topic ?? reasonLabels[code as DecisionReason],detail.note ?? null,Number(row.id));
      } else throw new ApiError(400,'VALIDATION_ERROR','请选择更正或移除');
      invalidateEvidence(this.db,userId,{changeId:randomUUID(),dataGeneration:context.dataGeneration,cause:'barrier_corrected'});
    });
    return this.insights(userId);
  }

  currentChange(userId: string): { change: CurrentChangeView | null } {
    const row = this.db
      .prepare(
        `SELECT c.*, w.deadline AS window_deadline, w.status AS window_status
         FROM d_plan_change c
         JOIN d_plan_undo_window w
           ON w.user_id = c.user_id AND w.change_id = c.change_id
         WHERE c.user_id = ? AND w.status = 'open'
         ORDER BY c.created_at DESC, c.rowid DESC LIMIT 1`,
      )
      .get(userId) as Row | undefined;
    if (!row) return { change: null };
    const before = parseTemplates(row.before_json);
    const after = parseTemplates(row.after_json);
    const deadline = String(row.window_deadline);
    const nowMs = this.now();
    return {
      change: {
        id: String(row.change_id),
        planId: String(row.plan_id),
        nextPlanVersion: Number(row.plan_version),
        source: (row.source as CurrentChangeView['source']) || 'rule_template',
        risk: row.risk as RiskLevel,
        changes: diffTemplates(before, after),
        reason: String(row.reason || '计划调整'),
        undoDeadline: deadline,
        undoable: Date.parse(deadline) > nowMs,
        createdAt: String(row.created_at || deadline),
      },
    };
  }

  undoChange(userId: string, changeId: string, input: unknown): PlanDecisionResponse {
    const body = assertExactKeys(input, ['requestId']);
    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'requestId 不合法', { field: 'requestId' });
    }
    const context = ensureGoalContext(this.db, userId);
    const result = this.changes.undo(userId, changeId, body.requestId.trim(), context);
    return { requestId: result.requestId, plan: result.plan };
  }

  private eventView(event: {
    id: string;
    triggers: string[];
    status: EventView['status'];
    createdAt: string;
    promptedAt: string | null;
  }): EventView {
    const content = eventContent(event);
    return {
      id: event.id,
      status: event.status,
      kind: content.kind,
      title: content.title,
      detail: content.detail,
      prompted: event.promptedAt !== null,
      mergedWithWeeklyReview: event.triggers.includes('no_record_7d'),
      createdAt: event.createdAt,
    };
  }

  listEvents(userId: string): { events: EventView[] } {
    return { events: this.events.listEvents(userId).map((event) => this.eventView(event)) };
  }

  deferEvent(userId: string, eventId: string): { event: EventView } {
    const now = new Date(this.now());
    const current = this.events.getEvent(userId, eventId);
    if (!current) throw new ApiError(404, 'NOT_FOUND', '事件不存在');
    if (current.status === 'resolved') {
      throw new ApiError(400, 'VALIDATION_ERROR', '事件已处理');
    }
    const event =
      current.status === 'deferred' ? current : this.events.feedback(userId, eventId, 'deferred', now);
    return { event: this.eventView(event) };
  }

  resolveEvent(userId: string, eventId: string, input: unknown): { event: EventView } {
    const body = assertExactKeys(input, ['decision', 'reasonCode'],['note','topic']);
    if (!['adjust', 'pause', 'keep'].includes(String(body.decision))) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'decision 不合法', { field: 'decision' });
    }
    const decision = body.decision as EventResolveInput['decision'];
    const reasonCode = body.reasonCode;
    if (decision === 'keep') {
      if (!validDecisionReason(decision,reasonCode)) {
        throw new ApiError(400, 'VALIDATION_ERROR', '保持计划必须提供原因', { field: 'reasonCode' });
      }
    } else if (reasonCode !== null) {
      throw new ApiError(400, 'VALIDATION_ERROR', '该决定不需要原因', { field: 'reasonCode' });
    }
    const now = new Date(this.now());
    return this.planStore.withTransaction(() => {
      const current = this.events.getEvent(userId, eventId);
      if (!current) throw new ApiError(404, 'NOT_FOUND', '事件不存在');
      if (current.status === 'resolved') {
        if (current.resolution === decision && current.reason === (reasonCode as EventResolveInput['reasonCode'])) {
          return { event: this.eventView(current) };
        }
        throw new ApiError(400, 'VALIDATION_ERROR', '事件已处理，不能更改决定');
      }
      const detail = otherDetail(body);
      const event = this.events.resolve(
        userId,
        eventId,
        decision,
        reasonCode as EventResolveInput['reasonCode'],
        now,
      );
      if (body.decision === 'keep' && body.reasonCode) {
        const context = ensureGoalContext(this.db,userId);
        saveReason(this.db,userId,context.dataGeneration,event.goalId,'followup',
          body.reasonCode as NonNullable<EventResolveInput['reasonCode']>,now.getTime(),detail.note,detail.topic);
      }
      if (decision === 'pause') {
        const plan = this.plans.getCurrentPlan(userId);
        if (plan && plan.status === 'active') {
          this.plans.setPaused(userId, plan.id, true, 'event_pause');
          this.events.onPause(userId, plan.goalId, true, now);
        }
      }
      return { event: this.eventView(event) };
    });
  }

  /** B records an explicit acceptance response and attributes it to the new plan's future instances. */
  private recordPlanAcceptance(
    userId: string,
    context: CommitContext,
    optionRow: Row,
    appliedPlan: Plan,
    nowMs: number,
    nowIso: string,
  ): void {
    const created = String(optionRow.created_at);
    const shownAt = Number.isFinite(Date.parse(created)) && created <= nowIso ? created : nowIso;
    const presentationId = `pres_${randomUUID()}`;
    const acceptanceId = `resp_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO d_feedback_presentation (id, user_id, data_generation, shown_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(presentationId, userId, context.dataGeneration, shownAt);
    this.db
      .prepare(
        `INSERT INTO d_feedback_response
          (id, presentation_id, user_id, kind, occurred_at, related_acceptance_id)
         VALUES (?, ?, ?, 'accepted', ?, NULL)`,
      )
      .run(acceptanceId, presentationId, userId, nowIso);
    const end = new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
    const snapshots = createPlanDependencies(this.db).listInstances(this.db, userId, {
      startAt: nowIso,
      endAt: end,
      dataGeneration: context.dataGeneration,
      serverTime: nowIso,
    });
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO d_feedback_followup
        (presentation_id, user_id, acceptance_id, instance_id)
       VALUES (?, ?, ?, ?)`,
    );
    for (const snapshot of snapshots) {
      if (snapshot.retired) continue;
      if (snapshot.instance.planVersion !== appliedPlan.version) continue;
      insert.run(presentationId, userId, acceptanceId, snapshot.instance.id);
    }
    this.bumpFeedbackRevision(userId, context.dataGeneration, nowIso);
  }

  private bumpFeedbackRevision(userId: string, generation: number, nowIso: string): void {
    this.db
      .prepare(
        `INSERT INTO d_feedback_revision (user_id, data_generation, revision, updated_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(user_id, data_generation) DO UPDATE SET
           revision = revision + 1,
           updated_at = excluded.updated_at`,
      )
      .run(userId, generation, nowIso);
  }

  reportEventFeedback(userId: string, eventId: string, input: unknown): { feedbackId: string | null } {
    const body = assertExactKeys(input, ['displayed'], ['response']);
    if (typeof body.displayed !== 'boolean') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'displayed 必须是布尔值', { field: 'displayed' });
    }
    const responseKinds = ['deferred', 'closed', 'accepted', 'dismissed'] as const;
    const response =
      body.response === undefined
        ? undefined
        : (body.response as (typeof responseKinds)[number]);
    if (
      body.response !== undefined &&
      !responseKinds.includes(response as (typeof responseKinds)[number])
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'response 不合法', { field: 'response' });
    }
    const nowMs = this.now();
    const now = new Date(nowMs);
    const nowIso = now.toISOString();
    return this.planStore.withTransaction(() => {
      const event = this.events.getEvent(userId, eventId);
      if (!event) throw new ApiError(404, 'NOT_FOUND', '事件不存在');
      if (response === 'accepted' && event.status !== 'resolved') {
        throw new ApiError(400, 'VALIDATION_ERROR', '待办尚未处理，不能上报 accepted');
      }
      if (response === 'deferred' && event.status !== 'deferred') {
        throw new ApiError(400, 'VALIDATION_ERROR', '待办尚未稍后处理，不能上报 deferred');
      }
      if (!body.displayed) return { feedbackId: null };
      const settings = readSettingsContext(this.db, userId);
      const generation = settings.dataGeneration;
      this.events.feedback(userId, eventId, 'shown', now);
      let presentationId: string | null = null;
      const mapping = this.db
        .prepare('SELECT presentation_id FROM d_event_presentation WHERE event_id = ? AND user_id = ?')
        .get(eventId, userId) as Row | undefined;
      if (mapping) {
        presentationId = String(mapping.presentation_id);
      } else {
        presentationId = `pres_${randomUUID()}`;
        this.db
          .prepare(
            `INSERT INTO d_feedback_presentation (id, user_id, data_generation, shown_at)
             VALUES (?, ?, ?, ?)`,
          )
          .run(presentationId, userId, generation, nowIso);
        this.db
          .prepare(
            `INSERT INTO d_event_presentation (event_id, user_id, data_generation, presentation_id)
             VALUES (?, ?, ?, ?)`,
          )
          .run(eventId, userId, generation, presentationId);
        this.bumpFeedbackRevision(userId, generation, nowIso);
      }
      if (response === undefined) return { feedbackId: null };
      const mappedKind: string =
        response === 'closed' || response === 'dismissed' ? 'dismissed' : response;
      const feedbackId = `resp_${randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO d_feedback_response
            (id, presentation_id, user_id, kind, occurred_at, related_acceptance_id)
           VALUES (?, ?, ?, ?, ?, NULL)`,
        )
        .run(feedbackId, presentationId, userId, mappedKind, nowIso);
      this.bumpFeedbackRevision(userId, generation, nowIso);
      if (response === 'deferred') {
        if (event.status !== 'deferred') this.events.feedback(userId, eventId, 'deferred', now);
      } else if (response === 'closed' || response === 'dismissed') {
        this.events.feedback(userId, eventId, 'dismissed', now);
      }
      return { feedbackId };
    });
  }

  /**
   * Periodic no-record check. Reads C goals/records and latest D plan status;
   * creates/merges one open event per goal, never a duplicate prompt record.
   */
  checkAccountability(nowMs: number = this.now()): { checked: number } {
    const at = new Date(nowMs);
    const goals = this.db
      .prepare(
        `SELECT g.id AS goal_id, g.user_id, g.status AS goal_status, u.data_generation
         FROM goals g JOIN users u ON u.id = g.user_id`,
      )
      .all() as Row[];
    for (const row of goals) {
      const userId = String(row.user_id);
      const goalId = String(row.goal_id);
      const pausedGoal = String(row.goal_status) !== 'active';
      const planRow = this.db
        .prepare(
          `SELECT status FROM d_plan WHERE user_id = ?
           ORDER BY updated_at DESC, version DESC LIMIT 1`,
        )
        .get(userId) as Row | undefined;
      const paused = pausedGoal || (planRow ? String(planRow.status) === 'paused' : false);
      if (paused) {
        this.events.onPause(userId, goalId, true, at);
        continue;
      }
      this.events.onPause(userId, goalId, false, at);
      const record = this.db
        .prepare(
          `SELECT MAX(received_at) AS last FROM records
           WHERE user_id = ? AND data_generation = ?`,
        )
        .get(userId, Number(row.data_generation)) as Row | undefined;
      const lastAt =
        record && record.last !== null && record.last !== undefined
          ? new Date(Number(record.last)).toISOString()
          : null;
      this.events.syncActivity(userId, goalId, lastAt, at);
      this.events.check(userId, goalId, at);
    }
    return { checked: goals.length };
  }
}
