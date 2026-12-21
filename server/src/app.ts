import express from 'express';
import type { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ApiResponse, HealthStatus } from '@wellloop/contracts/types';
import { onError } from './lib/errors.ts';
import { createAuthService } from './modules/auth/service.ts';
import { createCleanup, type CleanupDependencies } from './modules/data-delete/service.ts';
import { createCleanupRouter } from './modules/data-delete/http.ts';
import { createAuthRouter, requireAuth } from './modules/auth/http.ts';
import { createSettingsService } from './modules/settings/service.ts';
import type { SettingsDependencies } from './modules/settings/service.ts';
import { createSettingsRouter } from './modules/settings/http.ts';
import { createRecordService } from './modules/records/service.ts';
import type { PlanDependencies } from './modules/records/dependencies.ts';
import { createRecordRouter } from './modules/records/http.ts';
import { createStatsService } from './modules/stats/service.ts';
import { createFeedbackStatsService } from './modules/stats/feedback.ts';
import type { FeedbackDependencies } from './modules/stats/feedback.ts';
import { createFeedbackRouter } from './modules/stats/feedback-http.ts';

export function createApp(db: DatabaseSync, now: () => number = Date.now, settingsDependencies?: SettingsDependencies,
  planDependencies?: PlanDependencies, feedbackDependencies?: FeedbackDependencies, cleanupDependencies?: CleanupDependencies,
  dRouter?: Router) {
  return createBackend(db, now, {
    settingsDependencies, planDependencies, feedbackDependencies, cleanupDependencies, dRouter,
  }).app;
}

interface BackendOptions {
  settingsDependencies?: SettingsDependencies;
  planDependencies?: PlanDependencies;
  feedbackDependencies?: FeedbackDependencies;
  cleanupDependencies?: CleanupDependencies;
  dRouter?: Router;
  guardPath?: string;
  webOrigin?: string;
}

export function createBackend(db: DatabaseSync, now: () => number = Date.now, options: BackendOptions = {}) {
  const { settingsDependencies, planDependencies, feedbackDependencies } = options;
  const app = express();
  app.disable('x-powered-by');
  // C06 must explicitly configure trusted deployment proxies before enabling this.
  app.set('trust proxy', false);
  if (options.webOrigin) {
    const origin = options.webOrigin;
    app.use((req, res, next) => {
      if (req.get('origin') === origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
        if (req.method === 'OPTIONS') return res.sendStatus(204);
      }
      next();
    });
  }
  app.use(express.json({ limit: '100kb' }));
  app.get('/health', (_req, res) => {
    const response: ApiResponse<HealthStatus> = {
      ok: true, data: { service: 'wellloop-server', status: 'ok' },
    };
    res.json(response);
  });
  const auth = createAuthService(db, now);
  const cleanup = createCleanup(db, auth, now, {
    guardPath: options.guardPath,
    dependencies: options.cleanupDependencies,
    hasExternalServices: Boolean(settingsDependencies || planDependencies || feedbackDependencies),
  });
  app.use(createCleanupRouter(cleanup));
  app.use('/auth', createAuthRouter(auth));
  app.use(createSettingsRouter(auth, createSettingsService(db, settingsDependencies)));
  app.use(createRecordRouter(auth, createRecordService(db, planDependencies, now), createStatsService(db, planDependencies, now)));
  app.use(createFeedbackRouter(auth, createFeedbackStatsService(db, feedbackDependencies, planDependencies, now)));
  if (options.dRouter) app.use(requireAuth(auth), options.dRouter);
  // Other business routes remain unimplemented.
  app.use((_req, res) => {
    res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } });
  });
  app.use(onError);
  return { app, cleanup };
}
