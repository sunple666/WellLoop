import { Router } from 'express';
import { ApiError } from '../../lib/errors.ts';
import { getAuthContext, requireAuth } from '../auth/http.ts';
import type { AuthService } from '../auth/service.ts';
import type { StatsService } from '../stats/service.ts';
import type { RecordService } from './service.ts';

function query(query: Record<string, unknown>, name: string): unknown {
  if (Object.keys(query).some(key => key !== name) || (query[name] !== undefined && typeof query[name] !== 'string')) {
    throw new ApiError(400, 'VALIDATION_ERROR', '查询参数不合法');
  }
  return query[name];
}
export function createRecordRouter(auth: AuthService, records: RecordService, stats: StatsService) {
  const router = Router();
  router.get('/today', requireAuth(auth), (req, res) => {
    res.json({ ok: true, data: records.getToday(getAuthContext(res).user.id, query(req.query, 'date')) });
  });
  router.post('/records/sync', requireAuth(auth), (req, res) => {
    res.json({ ok: true, data: records.sync(getAuthContext(res).user.id, req.body) });
  });
  router.get('/operations/:operationId', requireAuth(auth), (req, res) => {
    res.json({ ok: true, data: records.getOperation(getAuthContext(res).user.id, req.params.operationId) });
  });
  router.get('/stats/week', requireAuth(auth), (req, res) => {
    res.json({ ok: true, data: stats.getWeek(getAuthContext(res).user.id, query(req.query, 'weekStart'), true) });
  });
  return router;
}
