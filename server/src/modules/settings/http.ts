import { Router } from 'express';
import type { AuthService } from '../auth/service.ts';
import { getAuthContext, requireAuth } from '../auth/http.ts';
import type { SettingsService } from './service.ts';

export function createSettingsRouter(auth: AuthService, settings: SettingsService) {
  const router = Router();
  // Route-scoped guards preserve 404 for the remaining unimplemented business routes.
  router.get('/goal', requireAuth(auth), (_req, res) => {
    res.json({ ok: true, data: { goal: settings.getGoal(getAuthContext(res).user.id) } });
  });
  router.put('/goal', requireAuth(auth), (req, res) => {
    res.json({ ok: true, data: { goal: settings.putGoal(getAuthContext(res).user.id, req.body) } });
  });
  router.get('/preferences', requireAuth(auth), (_req, res) => {
    res.json({ ok: true, data: { preferences: settings.getPreferences(getAuthContext(res).user.id) } });
  });
  router.put('/preferences', requireAuth(auth), (req, res) => {
    res.json({ ok: true, data: { preferences: settings.putPreferences(getAuthContext(res).user.id, req.body) } });
  });
  return router;
}
