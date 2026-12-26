import { Router } from 'express';
import type { Request, Response } from 'express';
import type { M2Service } from './sqlite/m2.ts';
import { dErrorHandler } from './router.ts';

export interface DM2RouteDependencies {
  m2: M2Service;
  resolveUserId(req: Request, res: Response): string | null | Promise<string | null>;
}

async function userOf(
  req: Request,
  res: Response,
  deps: DM2RouteDependencies,
): Promise<string> {
  const userId = await deps.resolveUserId(req, res);
  if (!userId) {
    const error = new Error('请先登录') as Error & { status: number; code: string };
    error.status = 401;
    error.code = 'UNAUTHENTICATED';
    throw error;
  }
  return userId;
}

function bodyOf(req: Request): unknown {
  return req.body === undefined ? {} : req.body;
}

export function createDM2Router(deps: DM2RouteDependencies): Router {
  const router = Router();
  const { m2 } = deps;

  router.get('/autonomy', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.getAutonomy(userId) });
  });

  router.put('/autonomy', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.putAutonomy(userId, bodyOf(req)) });
  });

  router.post('/agent/weekly-review', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: await m2.weeklyReview(userId, bodyOf(req)) });
  });

  router.post('/agent/barriers', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: await m2.analyzeBarriers(userId) });
  });

  router.post('/barriers/confirm', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.confirmBarriers(userId, bodyOf(req)) });
  });

  router.post('/agent/adjustments/preview', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.previewTemplates(userId, bodyOf(req)) });
  });

  router.post('/agent/adjustments', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: await m2.getAdjustments(userId, bodyOf(req)) });
  });

  router.post('/plans/adjustment-preview', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.previewAdjustment(userId, bodyOf(req)) });
  });

  router.post('/plans/decisions', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.submitDecision(userId, bodyOf(req)) });
  });

  router.post('/plans/pause', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.setPlanPaused(userId, true) });
  });

  router.post('/plans/resume', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.setPlanPaused(userId, false) });
  });

  router.get('/review/insights', async (req,res)=>{
    const userId=await userOf(req,res,deps);
    res.json({ok:true,data:m2.insights(userId)});
  });

  router.post('/review/feedback/:id', async (req,res)=>{
    const userId=await userOf(req,res,deps);
    res.json({ok:true,data:m2.changeFeedback(userId,req.params.id,bodyOf(req))});
  });

  router.get('/changes/current', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.currentChange(userId) });
  });

  router.post('/changes/:id/undo', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.undoChange(userId, req.params.id, bodyOf(req)) });
  });

  router.get('/events', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.listEvents(userId) });
  });

  router.post('/events/:id/defer', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.deferEvent(userId, req.params.id) });
  });

  router.post('/events/:id/resolve', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.resolveEvent(userId, req.params.id, bodyOf(req)) });
  });

  router.post('/events/:id/feedback', async (req, res) => {
    const userId = await userOf(req, res, deps);
    res.json({ ok: true, data: m2.reportEventFeedback(userId, req.params.id, bodyOf(req)) });
  });

  router.use(dErrorHandler);
  return router;
}
