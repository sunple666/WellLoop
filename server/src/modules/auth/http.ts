import { Router } from 'express';
import type { RequestHandler, Response } from 'express';
import type { AuthContext, AuthService } from './service.ts';
import { ApiError } from '../../lib/errors.ts';

export function bearer(header: string | undefined): string {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header ?? '');
  if (!match) throw new ApiError(401, 'UNAUTHENTICATED', '请重新登录');
  return match[1];
}
export function requireAuth(auth: AuthService): RequestHandler {
  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.locals.auth = auth.authenticate(bearer(req.headers.authorization));
    next();
  };
}
export function getAuthContext(res: Response): AuthContext {
  const context = res.locals.auth as AuthContext | undefined;
  if (!context) throw new ApiError(401, 'UNAUTHENTICATED', '请重新登录');
  return context;
}
// Call before reading a resource's contents or making any write.
export function assertOwnedBy(ownerUserId: string | undefined, context: AuthContext): void {
  if (ownerUserId !== context.user.id) throw new ApiError(404, 'NOT_FOUND', '资源不存在');
}
export function createAuthRouter(auth: AuthService) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.post('/register', async (req, res) => {
    const session = await auth.register(req.body, req.ip ?? 'unknown');
    res.status(201).json({ ok: true, data: session });
  });
  router.post('/login', async (req, res) => {
    const session = await auth.login(req.body, req.ip ?? 'unknown');
    res.json({ ok: true, data: session });
  });
  router.post('/logout', requireAuth(auth), (req, res) => {
    auth.logout(bearer(req.headers.authorization));
    res.json({ ok: true, data: { loggedOut: true } });
  });
  return router;
}
