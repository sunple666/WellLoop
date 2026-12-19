import { Router, type Request, type Response } from 'express';
import { ApiError } from '../../lib/errors.ts';
import { bearer } from '../auth/http.ts';
import type { CleanupService } from './service.ts';

export function createCleanupRouter(service: CleanupService) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.post('/auth/reauth', async (req, res) => {
    const data = await service.reauth(bearer(req.headers.authorization), req.body, req.ip ?? 'unknown');
    res.json({ ok: true, data });
  });
  router.get('/data', (req, res) => {
    const offset = req.query.offset ?? '0';
    if (Object.keys(req.query).some(k => k !== 'offset') || typeof offset !== 'string' ||
      !/^(0|[1-9][0-9]*)$/.test(offset) || !Number.isSafeInteger(Number(offset))) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'offset 必须是非负整数');
    }
    res.json({ ok: true, data: service.data(bearer(req.headers.authorization), Number(offset)) });
  });
  function submit(req: Request, res: Response) {
    const data = service.submit(bearer(req.headers.authorization), req.body, req.method === 'DELETE');
    res.status(data.state === 'completed' ? 200 : 202).json({ ok: true, data });
  }
  router.post('/data/clear', submit);
  router.delete('/account', submit);
  router.get('/data/clear/:id', (req, res) => {
    const token = /^Cleanup ([A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token || Object.keys(req.query).length) throw new ApiError(404, 'NOT_FOUND', '清理状态不存在或已过期');
    res.json({ ok: true, data: service.status(req.params.id, token) });
  });
  return router;
}
