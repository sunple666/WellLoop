import { Router } from 'express';
import { ApiError } from '../../lib/errors.ts';
import { getAuthContext, requireAuth } from '../auth/http.ts';
import type { AuthService } from '../auth/service.ts';
import type { FeedbackStatsService } from './feedback.ts';

export function createFeedbackRouter(auth: AuthService, stats: FeedbackStatsService) {
  const router = Router();
  router.get('/stats/feedback', requireAuth(auth), (req, res) => {
    if (Object.keys(req.query).some(key => !['from', 'to'].includes(key)) ||
        [req.query.from, req.query.to].some(value => value !== undefined && typeof value !== 'string')) {
      throw new ApiError(400, 'VALIDATION_ERROR', '查询参数不合法');
    }
    res.json({ ok: true, data: stats.getFeedback(getAuthContext(res).user.id, req.query.from, req.query.to) });
  });
  return router;
}
