import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { CommitContext, PlanCommitRequest } from '@wellloop/contracts/types';
import { DomainError, isDomainError } from './errors.ts';
import type { ContentLibrary } from './content.ts';
import type { PlanService } from './plans/service.ts';
import type { AgentService } from './agent/service.ts';

export interface DRouteDependencies {
  eventRouter?: Router;
  content: ContentLibrary;
  plans: PlanService;
  agent: AgentService;
  /** C supplies bearer-session identity; never read userId from the body. */
  resolveUserId(req: Request, res: Response): string | null | Promise<string | null>;
  /** C supplies the authoritative goal, preferences, revision and generation. */
  loadContext(userId: string): CommitContext | null | Promise<CommitContext | null>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function userOf(req: Request, res: Response, deps: DRouteDependencies): Promise<string> {
  const userId = await deps.resolveUserId(req, res);
  if (!userId) throw new DomainError('UNAUTHENTICATED', '请先登录');
  return userId;
}

async function contextOf(userId: string, deps: DRouteDependencies): Promise<CommitContext> {
  const context = await deps.loadContext(userId);
  if (!context) throw new DomainError('SETTINGS_REQUIRED', '请先完成目标与时间偏好设置');
  return context;
}

/** M1 D routes. M2 routes stay unregistered until their contracts are agreed. */
export function createDRouter(deps: DRouteDependencies): Router {
  const router = Router();

  router.get('/content/topics', async (req, res) => {
    await userOf(req, res, deps);
    res.json({ ok: true, data: { items: deps.content.listTopics() } });
  });

  router.get('/content/items', async (req, res) => {
    await userOf(req, res, deps);
    const topic = req.query.topic;
    if (topic !== undefined) {
      if (typeof topic !== 'string' || !/^[a-z0-9_]{1,80}$/.test(topic)) {
        throw new DomainError('VALIDATION_ERROR', 'topic 参数不合法');
      }
    }
    res.json({
      ok: true,
      data: { items: deps.content.listHealthContent(topic) },
    });
  });

  router.post('/agent/initial-plan', async (req, res) => {
    const userId = await userOf(req, res, deps);
    const context = await contextOf(userId, deps);
    const draft = await deps.agent.generateInitialPlan(userId, context);
    res.json({ ok: true, data: { draft } });
  });

  router.get('/drafts/:id', async (req, res) => {
    const userId = await userOf(req, res, deps);
    const draft = deps.plans.getDraft(userId, req.params.id);
    res.json({ ok: true, data: { draft } });
  });

  router.post('/plans/confirm', async (req, res) => {
    const userId = await userOf(req, res, deps);
    if (!isRecord(req.body)) throw new DomainError('VALIDATION_ERROR', '请求体必须是对象');
    const body = req.body;
    if (
      typeof body.draftId !== 'string' ||
      !body.draftId.trim() ||
      typeof body.requestId !== 'string' ||
      !body.requestId.trim() ||
      !Number.isInteger(body.dataGeneration) ||
      (body.dataGeneration as number) < 0
    ) {
      throw new DomainError('VALIDATION_ERROR', 'draftId、requestId 或 dataGeneration 不合法');
    }
    const context = await contextOf(userId, deps);
    const request: PlanCommitRequest = {
      draftId: body.draftId,
      requestId: body.requestId,
      dataGeneration: body.dataGeneration as number,
    };
    const result = deps.plans.commitPlan(userId, request, context);
    res.json({ ok: true, data: result });
  });

  router.get('/requests/:requestId', async (req, res) => {
    const userId = await userOf(req, res, deps);
    const result = deps.plans.getCommitResult(userId, req.params.requestId);
    res.json({ ok: true, data: result });
  });

  router.get('/plans/current', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: { plan: deps.plans.getCurrentPlan(userId) } });
  });

  if (deps.eventRouter) router.use('/events', deps.eventRouter);

  router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (isDomainError(error)) {
      const body = {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      };
      res.status(error.status).json(body);
      return;
    }
    // C's ApiError and other module errors carry {status, code, message, details}.
    if (
      isRecord(error) &&
      typeof error.status === 'number' &&
      typeof error.code === 'string' &&
      typeof error.message === 'string'
    ) {
      res.status(error.status).json({
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      });
      return;
    }
    next(error);
  });

  return router;
}
