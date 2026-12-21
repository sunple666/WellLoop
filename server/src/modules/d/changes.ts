import { randomUUID } from 'node:crypto';
import type {
  ChangeView,
  CommitContext,
  Plan,
  PlanCommitData,
  PlanTemplate,
  UndoWindow,
} from '@wellloop/contracts/types';
import { DomainError } from './errors.ts';
import type { Clock } from './time.ts';
import { addMinutes } from './time.ts';
import type { ContentLibrary } from './content.ts';
import type { EvidenceInvalidator } from './hooks.ts';
import type { PlanService } from './plans/service.ts';
import type { PlanStore, StoredPlan } from './plans/store.ts';
import { assessPlanChange } from './plans/risk.ts';

export type ChangeMode = 'auto' | 'manual';

export interface PlanChangeResult {
  plan: Plan;
  change: ChangeView;
  undoWindow: UndoWindow;
}

const UNDO_HOURS = 24;

/**
 * D05/D07: one active undo window per plan, server-side 24h deadline,
 * immutable versions, and records preserved because instances are expanded
 * from the plan version rather than rewritten.
 */
export class PlanChangeService {
  private readonly plans: PlanService;
  private readonly store: PlanStore;
  private readonly content: ContentLibrary;
  private readonly clock: Clock;
  private readonly onEvidenceInvalidated: EvidenceInvalidator | undefined;

  constructor(
    plans: PlanService,
    store: PlanStore,
    content: ContentLibrary,
    clock: Clock,
    onEvidenceInvalidated?: EvidenceInvalidator,
  ) {
    this.plans = plans;
    this.store = store;
    this.content = content;
    this.clock = clock;
    this.onEvidenceInvalidated = onEvidenceInvalidated;
  }

  applyCurrentPlanChange(
    userId: string,
    planId: string,
    after: PlanTemplate[],
    context: CommitContext,
    mode: ChangeMode,
    requestId?: string,
  ): PlanChangeResult {
    const payloadHash = JSON.stringify({ planId, mode, after });
    if (requestId) {
      const existing = this.store.getRequest(userId, requestId);
      if (existing) {
        if (existing.kind !== 'change_plan' || existing.payloadHash !== payloadHash) {
          throw new DomainError('IDEMPOTENCY_CONFLICT', 'requestId 已用于不同的变更请求');
        }
        return existing.result as PlanChangeResult;
      }
    }
    const current = this.plans.getPlan(userId, planId);
    if (current.status === 'paused' && mode === 'auto') {
      throw new DomainError('PLAN_CHANGE_REQUIRED', '暂停的计划不能自动维护');
    }
    // Content, slot, overlap and goal checks always run before authorization.
    this.plans.validateTemplates(after, context.preferences, context.goal.goalCode);
    if (JSON.stringify(after) === JSON.stringify(current.templates)) {
      throw new DomainError('VALIDATION_ERROR', '没有可应用的变更');
    }

    const now = this.clock();
    const open = this.store.getOpenUndoWindow(userId, planId);
    if (open) {
      if (Date.parse(open.deadline) > now.getTime()) {
        throw new DomainError('UNDO_WINDOW_OPEN', '当前变更仍在撤销窗口内');
      }
      open.status = 'closed';
      this.store.saveUndoWindow(userId, open);
    }

    const assessment = assessPlanChange(
      current.templates,
      after,
      context.autonomy,
      context.preferences,
      this.content,
    );
    if (assessment.operation === 'unknown' || assessment.risk === 'unknown') {
      if (mode === 'auto') throw new DomainError('RISK_UNKNOWN', '风险未知，需要人工确认');
    }
    if (mode === 'auto' && !assessment.autoAllowed) {
      throw new DomainError('PLAN_CHANGE_REQUIRED', '当前授权不允许自动执行该变更');
    }

    const changeId = `chg_${randomUUID()}`;
    const undoDeadline = addMinutes(now, UNDO_HOURS * 60).toISOString();
    const next: StoredPlan = {
      id: current.id,
      version: current.version + 1,
      status: current.status,
      goalId: current.goalId,
      timezone: current.timezone,
      templates: structuredClone(after),
      userId,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    const change: ChangeView = {
      changeId,
      planId,
      planVersion: next.version,
      risk: assessment.risk,
      undoDeadline,
      before: structuredClone(current.templates),
      after: structuredClone(after),
      source: 'rule_template',
      reason:
        (mode === 'auto' ? '自动维护：' : '手动调整：') +
        (assessment.reasons.length > 0 ? assessment.reasons.join('；') : '计划变更'),
      createdAt: now.toISOString(),
    };
    const window: UndoWindow = {
      id: `undo_${changeId}`,
      planId,
      changeId,
      beforeVersion: current.version,
      afterVersion: next.version,
      deadline: undoDeadline,
      status: 'open',
    };

    this.store.withTransaction(() => {
      this.store.savePlan(next);
      this.onEvidenceInvalidated?.({
        userId,
        planId,
        planVersion: next.version,
        reason: mode === 'auto' ? 'automatic_change' : 'manual_change',
      });
      this.store.saveChange(userId, change);
      this.store.saveUndoWindow(userId, window);
      this.store.saveDecision({
        id: `dec_${randomUUID()}`,
        userId,
        planId,
        planVersion: next.version,
        decision: 'accept',
        reason: mode === 'auto' ? 'automatic_maintenance' : 'manual_change',
        at: now.toISOString(),
      });
      this.store.saveAudit({
        id: `aud_${randomUUID()}`,
        userId,
        action: mode === 'auto' ? 'plan.change.auto' : 'plan.change.manual',
        planId,
        planVersion: next.version,
        detail: {
          operation: assessment.operation,
          risk: assessment.risk,
          autoAllowed: assessment.autoAllowed,
          undoDeadline,
        },
        at: now.toISOString(),
      });
      if (requestId) {
        this.store.saveRequest({
          userId,
          requestId,
          kind: 'change_plan',
          payloadHash,
          result: { plan: planView(next), change, undoWindow: window },
          createdAt: now.toISOString(),
        });
      }
    });
    return { plan: planView(next), change, undoWindow: window };
  }

  getChange(userId: string, changeId: string): ChangeView {
    const change = this.store.getChange(userId, changeId);
    if (!change) throw new DomainError('NOT_FOUND', '变更不存在');
    return change;
  }

  getOpenWindow(userId: string, planId: string): UndoWindow | null {
    return this.store.getOpenUndoWindow(userId, planId) ?? null;
  }

  undo(
    userId: string,
    changeId: string,
    requestId: string,
    context: CommitContext,
  ): PlanCommitData {
    if (!requestId.trim()) throw new DomainError('VALIDATION_ERROR', '缺少 requestId');
    const existing = this.store.getRequest(userId, requestId);
    if (existing) {
      if (existing.kind !== 'undo_plan' || existing.payloadHash !== changeId) {
        throw new DomainError('IDEMPOTENCY_CONFLICT', 'requestId 已用于不同的撤销请求');
      }
      return existing.result as PlanCommitData;
    }

    const change = this.store.getChange(userId, changeId);
    if (!change) throw new DomainError('NOT_FOUND', '变更不存在');
    const now = this.clock();
    const window = this.store.getUndoWindow(userId, `undo_${changeId}`);
    if (!window || window.status !== 'open') {
      throw new DomainError('UNDO_EXPIRED', '撤销窗口已关闭');
    }
    if (Date.parse(window.deadline) <= now.getTime()) {
      window.status = 'closed';
      this.store.saveUndoWindow(userId, window);
      throw new DomainError('UNDO_EXPIRED', '撤销窗口已过期');
    }

    const current = this.plans.getPlan(userId, change.planId);
    if (current.version !== change.planVersion) {
      throw new DomainError('UNDO_EXPIRED', '计划已发生新的变更');
    }
    // Retired content cannot be restored as executable.
    this.plans.validateTemplates(
      change.before,
      context.preferences,
      context.goal.goalCode,
    );

    const restored: StoredPlan = {
      id: current.id,
      version: current.version + 1,
      status: current.status,
      goalId: current.goalId,
      timezone: current.timezone,
      templates: structuredClone(change.before),
      userId,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    const result: PlanCommitData = { requestId, plan: planView(restored) };
    this.store.withTransaction(() => {
      this.store.savePlan(restored);
      this.onEvidenceInvalidated?.({
        userId,
        planId: change.planId,
        planVersion: restored.version,
        reason: 'change_undone',
      });
      window.status = 'undone';
      this.store.saveUndoWindow(userId, window);
      this.store.saveDecision({
        id: `dec_${randomUUID()}`,
        userId,
        planId: change.planId,
        planVersion: restored.version,
        decision: 'undo',
        reason: `change:${changeId}`,
        at: now.toISOString(),
      });
      this.store.saveAudit({
        id: `aud_${randomUUID()}`,
        userId,
        action: 'plan.change.undone',
        planId: change.planId,
        planVersion: restored.version,
        detail: { changeId, undoneVersion: change.planVersion },
        at: now.toISOString(),
      });
      this.store.saveRequest({
        userId,
        requestId,
        kind: 'undo_plan',
        payloadHash: changeId,
        result,
        createdAt: now.toISOString(),
      });
    });
    return result;
  }
}

function planView(plan: StoredPlan): Plan {
  return {
    id: plan.id,
    version: plan.version,
    status: plan.status,
    goalId: plan.goalId,
    timezone: plan.timezone,
    templates: structuredClone(plan.templates),
  };
}
