import { getAuthContext } from '../../auth/http.ts';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { AccountabilityEvent, EventView, ReasonCode } from '@wellloop/contracts/types';
import { readSettingsContext } from '../../settings/service.ts';
import { DomainError } from '../errors.ts';
import type { AccountabilityService } from '../events.ts';
import type { PlanService } from '../plans/service.ts';
import type { SqliteAccountabilityStore } from './accountability-store.ts';

const reasons: ReasonCode[] = ['time_conflict', 'too_tired', 'forgot', 'unsuitable', 'other'];
const descriptions = {
  skip_threshold: '最近连续跳过了几次行动',
  reject_threshold: '最近多次选择不采纳建议',
  no_record_7d: '已有七天没有记录',
};

function view(e: AccountabilityEvent): EventView {
  return {
    id: e.id, status: e.status, createdAt: e.createdAt, prompted: e.promptedAt !== null,
    kind: e.triggers.join('+'), title: '现在的计划还合适吗？',
    detail: e.triggers.map(t => descriptions[t]).join('，') + '。可以保留计划，也可以稍后再决定。',
    mergedWithWeeklyReview: e.triggers.includes('no_record_7d'),
  };
}

function invalid(): never {
  throw new DomainError('VALIDATION_ERROR', '待办请求参数无效');
}

export function eventRouter(db: DatabaseSync, store: SqliteAccountabilityStore,
  events: AccountabilityService, plans: PlanService, now: () => number) {
  const router = Router();
  router.get('/', (_req, res) => {
    const user = getAuthContext(res).user.id;
    res.json({ ok: true, data: { events: events.listEvents(user).map(view) } });
  });

  router.post('/:id/:action', (req, res, next) => {
    const { id, action } = req.params;
    if (!['resolve', 'defer', 'feedback'].includes(action)) return next();
    const user = getAuthContext(res).user.id;
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const data = store.withTransaction(() => {
      const current = store.getEvent(user, id);
      if (!current) throw new DomainError('NOT_FOUND', '待办不存在');
      if (action === 'feedback') {
        const { displayed, response } = body;
        if (Object.keys(body).length !== 2 || typeof displayed !== 'boolean' ||
          !['closed', 'dismissed', 'accepted', 'deferred'].includes(response)) invalid();
        if (!displayed) return { feedbackId: null };
        const kind = response === 'closed' ? 'dismissed' : response;
        if (kind === 'accepted' && current.status !== 'resolved') invalid();
        if (kind === 'deferred' && current.status !== 'deferred') invalid();
        const generation = readSettingsContext(db, user).dataGeneration;
        const at = new Date(now()).toISOString();
        const presentation = 'event:' + id;
        const feedbackId = presentation + ':' + kind;
        const first = db.prepare('INSERT OR IGNORE INTO d_feedback_presentation (id,user_id,data_generation,shown_at) VALUES (?,?,?,?)')
          .run(presentation, user, generation, at);
        if (first.changes) events.feedback(user, id, 'shown');
        const saved = db.prepare('INSERT OR IGNORE INTO d_feedback_response (id,presentation_id,user_id,kind,occurred_at) VALUES (?,?,?,?,?)')
          .run(feedbackId, presentation, user, kind, at);
        if (saved.changes) {
          if (kind === 'dismissed' && current.status !== 'resolved') events.feedback(user, id, 'dismissed');
          db.prepare(`INSERT INTO d_feedback_revision (user_id,data_generation,revision,updated_at) VALUES (?,?,1,?)
            ON CONFLICT(user_id,data_generation) DO UPDATE SET revision=revision+1,updated_at=excluded.updated_at`)
            .run(user, generation, at);
        }
        return { feedbackId };
      }
      if (action === 'defer') {
        if (Object.keys(body).length) invalid();
        return { event: view(current.status === 'deferred' ? current : events.feedback(user, id, 'deferred')) };
      }
      const { decision, reasonCode } = body;
      if (Object.keys(body).length !== 2 || !['adjust', 'pause', 'keep'].includes(decision) ||
        (decision === 'keep' ? !reasons.includes(reasonCode) : reasonCode !== null)) invalid();
      if (current.status === 'resolved') {
        if (current.resolution !== decision || current.reason !== reasonCode) invalid();
        return { event: view(current) };
      }
      if (decision === 'pause') {
        const plan = plans.getCurrentPlan(user);
        if (!plan || plan.goalId !== current.goalId || plan.status !== 'active')
          throw new DomainError('PLAN_CHANGE_REQUIRED', '当前计划已变化，请刷新后重试');
        plans.setPaused(user, plan.id, true, 'event_pause');
        events.onPause(user, current.goalId, true);
      }
      return { event: view(events.resolve(user, id, decision, reasonCode)) };
    });
    res.json({ ok: true, data });
  });
  return router;
}
