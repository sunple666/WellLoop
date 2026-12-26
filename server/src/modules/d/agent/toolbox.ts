import type { PreferencesView } from '@wellloop/contracts/types';
import { DomainError } from '../errors.ts';
import type { ContentLibrary } from '../content.ts';
import type { PlanService } from '../plans/service.ts';
import type { StatsProvider } from '../stats.ts';
import { alignWeekdaysToSlots, normalizeTemplates } from './normalize.ts';

export type ToolName =
  | 'getPreferences'
  | 'searchApprovedActions'
  | 'getStats'
  | 'validateDraft'
  | 'saveDraft';

export interface ToolDefinition {
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
}

export interface DraftScope {
  goalId: string;
  goalCode: string;
  goalRevision: number;
  preferencesRevision: number;
  evidenceRevision: number;
  basePlanVersion: number;
  dataGeneration: number;
}

const MAX_TOOL_CALLS = 12;

const DEFINITIONS: ToolDefinition[] = [
  {
    name: 'getPreferences',
    description: '读取当前用户的时间偏好摘要（时区、可用时段、提醒上限、免打扰）。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'searchApprovedActions',
    description: '只在当前目标的已审核行动库中检索候选，可选按时长上限过滤。',
    parameters: {
      type: 'object',
      properties: {
        maxDurationMinutes: { type: 'integer', minimum: 1, maximum: 120 },
        equivalenceGroup: { type: 'string', maxLength: 80 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'getStats',
    description: '读取 C 计算的聚合统计与结构化原因，不返回原始记录。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'validateDraft',
    description: '校验行动版本、审核状态、时长、可用时段与重叠；只读。',
    parameters: {
      type: 'object',
      properties: { templates: { type: 'array', minItems: 3, maxItems: 7 } },
      required: ['templates'],
      additionalProperties: false,
    },
  },
  {
    name: 'saveDraft',
    description: '保存未生效草案；不会创建或修改正式计划。',
    parameters: {
      type: 'object',
      properties: { templates: { type: 'array', minItems: 3, maxItems: 7 } },
      required: ['templates'],
      additionalProperties: false,
    },
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The five-tool boundary. It has no SQL, confirm, undo, delete or active-plan
 * access; every call is scoped to the authenticated user by construction.
 */
export class AgentToolbox {
  private readonly userId: string;
  private readonly scope: DraftScope;
  private readonly preferences: PreferencesView;
  private readonly content: ContentLibrary;
  private readonly plans: PlanService;
  private readonly stats: StatsProvider;
  private calls = 0;
  private savedDraftId: string | null = null;

  constructor(
    userId: string,
    scope: DraftScope,
    preferences: PreferencesView,
    content: ContentLibrary,
    plans: PlanService,
    stats: StatsProvider,
  ) {
    this.userId = userId;
    this.scope = scope;
    this.preferences = preferences;
    this.content = content;
    this.plans = plans;
    this.stats = stats;
  }

  readonly definitions = DEFINITIONS;

  get draftId(): string | null {
    return this.savedDraftId;
  }

  async call(name: string, args: unknown): Promise<unknown> {
    this.calls += 1;
    if (this.calls > MAX_TOOL_CALLS) {
      throw new DomainError('VALIDATION_ERROR', '工具调用次数超出本次任务上限');
    }
    const value = args === undefined ? {} : args;
    if (!isRecord(value)) throw new DomainError('VALIDATION_ERROR', '工具参数必须是对象');
    switch (name as ToolName) {
      case 'getPreferences':
        return this.getPreferences();
      case 'searchApprovedActions':
        return this.searchApprovedActions(value);
      case 'getStats':
        return this.getStats();
      case 'validateDraft':
        return this.validateDraft(value.templates);
      case 'saveDraft':
        return this.saveDraft(value.templates);
      default:
        throw new DomainError('VALIDATION_ERROR', `工具 ${name} 不在允许列表内`);
    }
  }

  private getPreferences(): PreferencesView {
    return {
      revision: this.preferences.revision,
      timezone: this.preferences.timezone,
      availableSlots: this.preferences.availableSlots.map((slot) => ({
        weekdays: [...slot.weekdays],
        start: slot.start,
        end: slot.end,
      })),
      reminderLimit: this.preferences.reminderLimit,
      quietHours: this.preferences.quietHours ? { ...this.preferences.quietHours } : null,
    };
  }

  private searchApprovedActions(args: Record<string, unknown>) {
    const maxDurationMinutes =
      args.maxDurationMinutes === undefined ? undefined : Number(args.maxDurationMinutes);
    if (
      maxDurationMinutes !== undefined &&
      (!Number.isInteger(maxDurationMinutes) || maxDurationMinutes <= 0)
    ) {
      throw new DomainError('VALIDATION_ERROR', 'maxDurationMinutes 必须是正整数');
    }
    const equivalenceGroup =
      typeof args.equivalenceGroup === 'string' ? args.equivalenceGroup : undefined;
    if (equivalenceGroup && !/^[a-z0-9_]{1,80}$/.test(equivalenceGroup)) {
      throw new DomainError('VALIDATION_ERROR', 'equivalenceGroup 不合法');
    }
    // Goal code is a reviewed topic code, never free text.
    const actions = this.content.searchApprovedActions({
      topicCode: this.scope.goalCode,
      maxDurationMinutes,
      equivalenceGroup,
    });
    return {
      items: actions.slice(0, 30).map((action) => ({
        actionId: action.actionId,
        actionVersion: action.actionVersion,
        title: action.title,
        durationMinutes: action.durationMinutes,
        topicCode: action.topicCode,
        equivalenceGroup: action.equivalenceGroup,
      })),
    };
  }

  private async getStats() {
    const stats = await this.stats.getWeekStats(this.userId);
    return {
      weekStart: stats.weekStart,
      timezone: stats.timezone,
      dueCount: stats.dueCount,
      completedCount: stats.completedCount,
      completionRate: stats.completionRate,
      validRecordCount: stats.validRecordCount,
      reasonCounts: stats.reasonCounts.map((reason) => ({ ...reason })),
    };
  }

  private validateDraft(raw: unknown) {
    try {
      const templates = alignWeekdaysToSlots(normalizeTemplates(raw, this.content), this.preferences);
      this.plans.validateTemplates(templates, this.preferences, this.scope.goalCode);
      return { valid: true, errors: [] as string[] };
    } catch (error) {
      if (error instanceof DomainError) return { valid: false, errors: [error.message] };
      throw error;
    }
  }

  private saveDraft(raw: unknown) {
    if (this.savedDraftId) {
      throw new DomainError('VALIDATION_ERROR', '本次任务已保存草稿，不能覆盖');
    }
    const templates = alignWeekdaysToSlots(normalizeTemplates(raw, this.content), this.preferences);
    this.plans.validateTemplates(templates, this.preferences, this.scope.goalCode);
    const draft = this.plans.createDraft(this.userId, {
      source: 'agent',
      goalId: this.scope.goalId,
      goalRevision: this.scope.goalRevision,
      preferencesRevision: this.scope.preferencesRevision,
      evidenceRevision: this.scope.evidenceRevision,
      basePlanVersion: this.scope.basePlanVersion,
      dataGeneration: this.scope.dataGeneration,
      templates,
    });
    this.savedDraftId = draft.id;
    return { draftId: draft.id, status: draft.status, source: draft.source };
  }
}
