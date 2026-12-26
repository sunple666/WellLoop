import { randomUUID } from 'node:crypto';
import type {
  CommitContext,
  Draft,
  Instance,
  Plan,
  PlanCommitData,
  PlanCommitRequest,
  PlanDecisionRequest,
  PlanTemplate,
} from '@wellloop/contracts/types';
import { DomainError } from '../errors.ts';
import type { Clock } from '../time.ts';
import {
  addMinutes,
  isTimeString,
  localDateKey,
  localTimeKey,
  weekdayOf,
} from '../time.ts';
import type { ContentLibrary } from '../content.ts';
import type { EvidenceInvalidator } from '../hooks.ts';
import type { PlanStore, StoredDraft, StoredPlan } from './store.ts';
import { validatePlanTemplates } from './validation.ts';
import { expandInstances } from './instances.ts';

export interface PlanServiceOptions {
  draftTtlMinutes?: number;
  onEvidenceInvalidated?: EvidenceInvalidator;
  validateNewDraft?: (userId: string, input: CreateDraftInput) => void;
  validateCommitContext?: (userId: string, context: CommitContext) => void;
  isDraftCurrent?: (userId: string, draft: Draft) => boolean;
}

export interface CreateDraftInput {
  source: Draft['source'];
  goalId: string;
  goalRevision: number;
  preferencesRevision: number;
  evidenceRevision: number;
  basePlanVersion: number;
  dataGeneration: number;
  templates: PlanTemplate[];
}

/** D02/D04: draft → validated commit, immutable versions, deterministic instances. */
export class PlanService {
  private readonly store: PlanStore;
  private readonly content: ContentLibrary;
  private readonly clock: Clock;
  private readonly draftTtlMinutes: number;
  private readonly onEvidenceInvalidated: EvidenceInvalidator | undefined;
  private readonly validateNewDraft: ((userId: string, input: CreateDraftInput) => void) | undefined;
  private readonly validateCommitContext: ((userId: string, context: CommitContext) => void) | undefined;
  private readonly isDraftCurrent: ((userId: string, draft: Draft) => boolean) | undefined;

  constructor(
    store: PlanStore,
    content: ContentLibrary,
    clock: Clock,
    options: PlanServiceOptions = {},
  ) {
    this.store = store;
    this.content = content;
    this.clock = clock;
    this.draftTtlMinutes = options.draftTtlMinutes ?? 30;
    this.onEvidenceInvalidated = options.onEvidenceInvalidated;
    this.validateNewDraft = options.validateNewDraft;
    this.validateCommitContext = options.validateCommitContext;
    this.isDraftCurrent = options.isDraftCurrent;
  }

  createDraft(userId: string, input: CreateDraftInput): Draft {
    this.validateNewDraft?.(userId, input);
    const now = this.clock();
    const draft: StoredDraft = {
      id: `draft_${randomUUID()}`,
      status: 'ready',
      source: input.source,
      goalId: input.goalId,
      goalRevision: input.goalRevision,
      preferencesRevision: input.preferencesRevision,
      evidenceRevision: input.evidenceRevision,
      basePlanVersion: input.basePlanVersion,
      dataGeneration: input.dataGeneration,
      expiresAt: addMinutes(now, this.draftTtlMinutes).toISOString(),
      templates: structuredClone(input.templates),
      userId,
      committedPlanId: null,
    };
    this.store.saveDraft(draft);
    return toDraft(draft);
  }

  getDraft(userId: string, draftId: string): Draft {
    const draft = this.store.getDraft(userId, draftId);
    if (!draft) throw new DomainError('NOT_FOUND', '草稿不存在');
    if (draft.status === 'ready' && Date.parse(draft.expiresAt) <= this.clock().getTime()) {
      draft.status = 'expired';
      this.store.saveDraft(draft);
    } else if (
      draft.status === 'ready' &&
      this.isDraftCurrent &&
      !this.isDraftCurrent(userId, toDraft(draft))
    ) {
      draft.status = 'stale';
      this.store.saveDraft(draft);
    }
    return toDraft(draft);
  }

  /** Used by the Agent orchestrator after validation and source labelling. */
  saveDraft(userId: string, draftId: string, templates: PlanTemplate[]): Draft {
    const draft = this.store.getDraft(userId, draftId);
    if (!draft) throw new DomainError('NOT_FOUND', '草稿不存在');
    draft.templates = structuredClone(templates);
    draft.status = 'ready';
    this.store.saveDraft(draft);
    return toDraft(draft);
  }

  validateTemplates(templates: PlanTemplate[], preferences: CommitContext['preferences'], goalCode?: string): void {
    validatePlanTemplates(templates, this.content, preferences, goalCode);
  }

  commitPlan(userId: string, request: PlanCommitRequest, context: CommitContext): PlanCommitData {
    if (!request.requestId.trim()) throw new DomainError('VALIDATION_ERROR', '缺少 requestId');
    const payloadHash = `${request.draftId}:${request.dataGeneration}`;
    const now = this.clock();
    return this.store.withTransaction(() => {
      const existing = this.store.getRequest(userId, request.requestId);
      if (existing) {
        if (existing.kind !== 'commit_plan' || existing.payloadHash !== payloadHash) {
          throw new DomainError('IDEMPOTENCY_CONFLICT', 'requestId 已用于不同的提交内容');
        }
        return existing.result as PlanCommitData;
      }
      this.validateCommitContext?.(userId, context);

      const draft = this.store.getDraft(userId, request.draftId);
      if (!draft) throw new DomainError('NOT_FOUND', '草稿不存在');
      if (draft.status === 'expired' || Date.parse(draft.expiresAt) <= now.getTime()) {
        draft.status = 'expired';
        this.store.saveDraft(draft);
        throw new DomainError('DRAFT_EXPIRED', '草稿已过期，请重新生成');
      }
      if (draft.status !== 'ready') throw new DomainError('DRAFT_STALE', '草稿已被使用或失效');
      if (context.goal.status !== 'active') {
        throw new DomainError('VALIDATION_ERROR', '目标当前不可用于提交计划');
      }
      if (draft.dataGeneration !== request.dataGeneration || draft.dataGeneration !== context.dataGeneration) {
        throw new DomainError('DATA_GENERATION_MISMATCH', '数据已更新，请刷新后重试');
      }
      if (draft.goalId !== context.goal.id || draft.goalRevision !== context.goal.revision) {
        throw new DomainError('DRAFT_STALE', '目标已变化，请重新生成计划');
      }
      if (draft.preferencesRevision !== context.preferences.revision) {
        throw new DomainError('DRAFT_STALE', '偏好已变化，请重新生成计划');
      }
      if (draft.evidenceRevision !== context.evidenceRevision) {
        throw new DomainError('DRAFT_STALE', '可用证据已变化，请重新生成计划');
      }

      const current = this.store.getCurrentPlan(userId);
      const currentVersion = current?.version ?? 0;
      if (draft.basePlanVersion !== currentVersion) {
        throw new DomainError('DRAFT_STALE', '计划版本已变化，请重新生成', {
          basePlanVersion: draft.basePlanVersion,
          currentPlanVersion: currentVersion,
        });
      }
      if (draft.basePlanVersion === 0 && current) {
        throw new DomainError('PLAN_ALREADY_EXISTS', '初始计划已存在');
      }

      validatePlanTemplates(draft.templates, this.content, context.preferences, context.goal.goalCode);

      const plan: StoredPlan = {
        id: current?.id ?? `plan_${randomUUID()}`,
        version: currentVersion + 1,
        status: 'active',
        goalId: context.goal.id,
        timezone: context.preferences.timezone,
        templates: structuredClone(draft.templates),
        userId,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      const result: PlanCommitData = { requestId: request.requestId, plan: toPlan(plan) };

      this.store.savePlan(plan);
      this.onEvidenceInvalidated?.({
        userId,
        planId: plan.id,
        planVersion: plan.version,
        reason: 'plan_committed',
      });
      draft.status = 'committed';
      draft.committedPlanId = plan.id;
      this.store.saveDraft(draft);
      this.store.saveDecision({
        id: `dec_${randomUUID()}`,
        userId,
        planId: plan.id,
        planVersion: plan.version,
        decision: 'accept',
        reason: null,
        at: now.toISOString(),
      });
      this.store.saveAudit({
        id: `aud_${randomUUID()}`,
        userId,
        action: 'plan.committed',
        planId: plan.id,
        planVersion: plan.version,
        detail: { draftId: draft.id, source: draft.source, templates: plan.templates.length },
        at: now.toISOString(),
      });
      this.store.saveRequest({
        userId,
        requestId: request.requestId,
        kind: 'commit_plan',
        payloadHash,
        result,
        createdAt: now.toISOString(),
      });
      return result;
    });
  }

  getCurrentPlan(userId: string): Plan | null {
    const plan = this.store.getCurrentPlan(userId);
    return plan ? toPlan(plan) : null;
  }

  /** A lost commit response must be recoverable with the same requestId. */
  getCommitResult(userId: string, requestId: string): PlanCommitData {
    const record = this.store.getRequest(userId, requestId);
    if (!record || record.kind !== 'commit_plan') {
      throw new DomainError('REQUEST_NOT_FOUND', '没有该请求的成功结果');
    }
    return record.result as PlanCommitData;
  }

  getPlan(userId: string, planId: string, version?: number): Plan {
    const plan = this.store.getPlan(userId, planId, version);
    if (!plan) throw new DomainError('NOT_FOUND', '计划不存在');
    return toPlan(plan);
  }

  /** Seven-day rolling instances from a local date; never mutates stored history. */
  getInstances(userId: string, planId: string, fromDate?: string, days = 7): Instance[] {
    const plan = this.store.getPlan(userId, planId);
    if (!plan) throw new DomainError('NOT_FOUND', '计划不存在');
    const start = fromDate ?? localDateKey(this.clock(), plan.timezone);
    return expandInstances(plan, start, days, this.clock());
  }

  /**
   * C03 calls this before persisting a postpone: same local day, future,
   * inside a valid slot, and no overlap with another instance.
   */
  validatePostpone(
    userId: string,
    instanceId: string,
    targetIso: string,
    context: CommitContext,
  ): { instanceId: string; scheduledAt: string; dueAt: string } {
    const match = /^inst_(plan_[0-9a-fA-F-]+)_v(\d+)_(\d{4}-\d{2}-\d{2})_(.+)$/.exec(
      instanceId,
    );
    if (!match) throw new DomainError('VALIDATION_ERROR', '实例 ID 不合法');
    const [, planId, versionText, dateKey, actionId] = match;
    const version = Number(versionText);
    const plan = this.store.getPlan(userId, planId, version);
    if (!plan) throw new DomainError('NOT_FOUND', '实例不存在');
    if (plan.goalId !== context.goal.id) throw new DomainError('NOT_FOUND', '实例不存在');
    if (plan.status === 'paused') throw new DomainError('VALIDATION_ERROR', '计划已暂停');

    const target = new Date(targetIso);
    if (Number.isNaN(target.getTime())) {
      throw new DomainError('VALIDATION_ERROR', '目标时间不合法');
    }
    const now = this.clock();
    if (target.getTime() <= now.getTime()) {
      throw new DomainError('VALIDATION_ERROR', '只能推迟到当前时刻之后');
    }
    if (localDateKey(target, plan.timezone) !== dateKey) {
      throw new DomainError('VALIDATION_ERROR', '推迟不能跨本地日');
    }
    const time = localTimeKey(target, plan.timezone);
    if (!isTimeString(time)) throw new DomainError('VALIDATION_ERROR', '目标时间不合法');

    const instances = expandInstances(plan, dateKey, 1, now);
    const current = instances.find((instance) => instance.id === instanceId);
    if (!current) throw new DomainError('INSTANCE_RETIRED', '实例已失效');
    const duration = current.action.durationMinutes;
    const targetStart = target.getTime();
    const targetEnd = targetStart + duration * 60_000;

    const weekday = weekdayOf(dateKey);
    const minutesOf = (value: string) => {
      const [h, m] = value.split(':').map(Number);
      return h * 60 + m;
    };
    const slot = context.preferences.availableSlots.find(
      (candidate) =>
        candidate.weekdays.includes(weekday) &&
        minutesOf(time) >= minutesOf(candidate.start) &&
        minutesOf(time) + duration <= minutesOf(candidate.end),
    );
    if (!slot) throw new DomainError('VALIDATION_ERROR', '目标时间不在可用时段内');

    for (const other of instances) {
      if (other.id === instanceId) continue;
      const otherStart = Date.parse(other.scheduledAt);
      const otherEnd = Date.parse(other.dueAt);
      if (targetStart < otherEnd && otherStart < targetEnd) {
        throw new DomainError('VALIDATION_ERROR', '目标时间与其他行动重叠');
      }
    }
    return {
      instanceId,
      scheduledAt: target.toISOString(),
      dueAt: new Date(targetEnd).toISOString(),
    };
  }

  setPaused(userId: string, planId: string, paused: boolean, reason = ''): Plan {
    const current = this.store.getPlan(userId, planId);
    if (!current) throw new DomainError('NOT_FOUND', '计划不存在');
    if (current.status === (paused ? 'paused' : 'active')) return toPlan(current);
    const now = this.clock();
    const next: StoredPlan = {
      ...structuredClone(current),
      version: current.version + 1,
      status: paused ? 'paused' : 'active',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    this.store.withTransaction(() => {
      this.store.savePlan(next);
      this.onEvidenceInvalidated?.({
        userId,
        planId,
        planVersion: next.version,
        reason: paused ? 'plan_paused' : 'plan_resumed',
      });
      this.store.saveDecision({
        id: `dec_${randomUUID()}`,
        userId,
        planId,
        planVersion: next.version,
        decision: paused ? 'pause' : 'resume',
        reason: reason || null,
        at: now.toISOString(),
      });
      this.store.saveAudit({
        id: `aud_${randomUUID()}`,
        userId,
        action: paused ? 'plan.paused' : 'plan.resumed',
        planId,
        planVersion: next.version,
        detail: { reason },
        at: now.toISOString(),
      });
    });
    return toPlan(next);
  }

  /** D05 input for C's decide endpoint; keeps only the plan-owned decision. */
  recordDecision(userId: string, request: PlanDecisionRequest): Plan {
    if (request.decision === 'pause' || request.decision === 'resume') {
      return this.setPaused(userId, request.planId, request.decision === 'pause', request.reason ?? '');
    }
    const plan = this.store.getPlan(userId, request.planId);
    if (!plan) throw new DomainError('NOT_FOUND', '计划不存在');
    const now = this.clock();
    this.store.saveDecision({
      id: `dec_${randomUUID()}`,
      userId,
      planId: request.planId,
      planVersion: plan.version,
      decision: request.decision,
      reason: request.reason ?? null,
      at: now.toISOString(),
    });
    this.store.saveAudit({
      id: `aud_${randomUUID()}`,
      userId,
      action: `plan.${request.decision}`,
      planId: request.planId,
      planVersion: plan.version,
      detail: { reason: request.reason ?? null },
      at: now.toISOString(),
    });
    return toPlan(plan);
  }

  listAudits(userId: string) {
    return this.store.listAudits(userId);
  }
}

function toDraft(draft: StoredDraft): Draft {
  return {
    id: draft.id,
    status: draft.status,
    source: draft.source,
    goalId: draft.goalId,
    goalRevision: draft.goalRevision,
    preferencesRevision: draft.preferencesRevision,
    evidenceRevision: draft.evidenceRevision,
    basePlanVersion: draft.basePlanVersion,
    dataGeneration: draft.dataGeneration,
    expiresAt: draft.expiresAt,
    templates: structuredClone(draft.templates),
  };
}

function toPlan(plan: StoredPlan): Plan {
  return {
    id: plan.id,
    version: plan.version,
    status: plan.status,
    goalId: plan.goalId,
    timezone: plan.timezone,
    templates: structuredClone(plan.templates),
  };
}
