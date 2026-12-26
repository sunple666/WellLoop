import { recentReasons } from '../../reasons.ts';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import type {
  FeedbackPresentation,
  FeedbackReadResult,
  FeedbackResponse,
  PersonalData,
} from '@wellloop/contracts/types';
import { ApiError } from '../../../lib/errors.ts';
import { getAuthContext } from '../../auth/http.ts';
import type { CleanupDependencies } from '../../data-delete/service.ts';
import type { RecordEventConsumer } from '../../records/outbox.ts';
import type { PlanDependencies } from '../../records/dependencies.ts';
import { readSettingsContext, type SettingsDependencies } from '../../settings/service.ts';
import { invalidateEvidence, readEvidenceRevision } from '../../stats/evidence.ts';
import type { FeedbackDependencies } from '../../stats/feedback.ts';
import { createStatsService } from '../../stats/service.ts';
import { AgentService, type AgentModel } from '../agent/service.ts';
import { PlanChangeService } from '../changes.ts';
import type { ContentLibrary } from '../content.ts';
import { AccountabilityService } from '../events.ts';
import type { EvidenceInvalidator } from '../hooks.ts';
import { PlanService } from '../plans/service.ts';
import type { PlanStore } from '../plans/store.ts';
import { createDRouter } from '../router.ts';
import { createDM2Router } from '../m2-router.ts';
import type { CommitContext, Draft } from '@wellloop/contracts/types';
import type { StatsProvider } from '../stats.ts';
import { SqliteAccountabilityStore } from './accountability-store.ts';
import { isApprovedGoalCode, loadContentLibraryFromDb, seedContentDatabase } from './content.ts';
import { SqlitePlanStore } from './plan-store.ts';
import { createPlanDependencies } from './plan-dependencies.ts';
import { M2Service, readAutonomyPolicy } from './m2.ts';

export interface DIntegrationOptions {
  now?: () => number;
  model?: AgentModel | null;
  deadlineMs?: number;
}

const PLAN_TABLES = [
  'd_plan_undo_window',
  'd_plan_change',
  'd_plan_audit',
  'd_plan_decision',
  'd_plan_request',
  'd_plan_draft',
  'd_plan',
  'd_barrier_analysis',
  'd_barrier_summary',
  'd_adjustment_option',
];
const RECORD_DERIVED_TABLES = [
  'd_reason_feedback',
  'd_instance_override',
  'd_barrier_analysis',
  'd_barrier_summary',
  'd_adjustment_option',
  'd_event_presentation',
  'd_plan_draft',
  'd_accountability_operation',
  'd_accountability_feedback',
  'd_accountability_event',
  'd_accountability_counters',
  'd_feedback_followup',
  'd_feedback_response',
  'd_feedback_presentation',
  'd_feedback_revision',
];

type Row = Record<string, unknown>;

function generationOf(db: DatabaseSync, userId: string): number {
  const row = db.prepare('SELECT data_generation FROM users WHERE id = ?').get(userId) as
    | Row
    | undefined;
  if (!row) throw new ApiError(401, 'UNAUTHENTICATED', '请重新登录');
  return Number(row.data_generation);
}

function evidenceStampOf(db: DatabaseSync, userId: string) {
  const settings = readSettingsContext(db, userId);
  return {
    dataGeneration: settings.dataGeneration,
    goalRevision: settings.goal?.revision ?? 0,
    preferencesRevision: settings.preferences?.revision ?? 0,
    evidenceRevision: readEvidenceRevision(db, userId),
    goalId: settings.goal?.id ?? null,
    hasPreferences: settings.preferences !== null,
  };
}

export interface DIntegration {
  content: ContentLibrary;
  planStore: PlanStore;
  plans: PlanService;
  agent: AgentService;
  changes: PlanChangeService;
  events: AccountabilityService;
  settingsDependencies: SettingsDependencies;
  planDependencies: PlanDependencies;
  feedbackDependencies: FeedbackDependencies;
  cleanupDependencies: CleanupDependencies;
  recordConsumer: RecordEventConsumer;
  m2: M2Service;
  router: Router;
  cancelUser(userId: string): void;
}

export function createDIntegration(
  db: DatabaseSync,
  options: DIntegrationOptions = {},
): DIntegration {
  const now = options.now ?? Date.now;
  const clock = () => new Date(now());
  seedContentDatabase(db);
  const content = loadContentLibraryFromDb(db, clock);
  const planStore = new SqlitePlanStore(db, now);
  const accountabilityStore = new SqliteAccountabilityStore(db);

  const invalidator: EvidenceInvalidator = ({ userId }) => {
    // Called inside D's plan write transaction on C's shared connection.
    invalidateEvidence(db, userId, {
      changeId: randomUUID(),
      dataGeneration: generationOf(db, userId),
      cause: 'plan_changed',
    });
  };

  const assertContextCurrent = (
    userId: string,
    expected: {
      goalId: string;
      goalRevision: number;
      preferencesRevision: number;
      evidenceRevision: number;
      dataGeneration: number;
    },
  ): void => {
    const current = evidenceStampOf(db, userId);
    if (current.dataGeneration !== expected.dataGeneration) {
      throw new ApiError(409, 'DATA_GENERATION_MISMATCH', '数据已更新，请刷新', {
        dataGeneration: current.dataGeneration,
      });
    }
    if (!current.goalId || !current.hasPreferences) {
      throw new ApiError(409, 'SETTINGS_REQUIRED', '请先完成目标与时间偏好设置');
    }
    if (
      current.goalId !== expected.goalId ||
      current.goalRevision !== expected.goalRevision ||
      current.preferencesRevision !== expected.preferencesRevision ||
      current.evidenceRevision !== expected.evidenceRevision
    ) {
      throw new ApiError(409, 'EVIDENCE_STALE', '设置或证据已更新，请重新生成', {
        currentEvidence: {
          dataGeneration: current.dataGeneration,
          goalRevision: current.goalRevision,
          preferencesRevision: current.preferencesRevision,
          evidenceRevision: current.evidenceRevision,
        },
      });
    }
  };

  const plans = new PlanService(planStore, content, clock, {
    onEvidenceInvalidated: invalidator,
    validateNewDraft: (userId, input) => {
      assertContextCurrent(userId, input);
    },
    validateCommitContext: (userId, context) => {
      assertContextCurrent(userId, {
        goalId: context.goal.id,
        goalRevision: context.goal.revision,
        preferencesRevision: context.preferences.revision,
        evidenceRevision: context.evidenceRevision,
        dataGeneration: context.dataGeneration,
      });
    },
    isDraftCurrent: (userId, draft: Draft) => {
      try {
        const current = evidenceStampOf(db, userId);
        return (
          current.dataGeneration === draft.dataGeneration &&
          current.goalId === draft.goalId &&
          current.goalRevision === draft.goalRevision &&
          current.preferencesRevision === draft.preferencesRevision &&
          current.evidenceRevision === draft.evidenceRevision
        );
      } catch {
        return false;
      }
    },
  });

  const planDependencies = createPlanDependencies(db);
  const statsService = createStatsService(db, planDependencies, now);
  const statsProvider: StatsProvider = {
    getWeekStats: (userId) => statsService.getWeek(userId, undefined, true),
  };
  const agent = new AgentService(plans, content, statsProvider, {
    model: options.model ?? null,
    reasons: (userId, ctx) => recentReasons(db,userId,ctx.dataGeneration,ctx.goal.id,now()),
    deadlineMs: options.deadlineMs,
  });
  const changes = new PlanChangeService(plans, planStore, content, clock, invalidator);
  const events = new AccountabilityService(accountabilityStore, clock);
  const m2 = new M2Service({
    db,
    now,
    content,
    plans,
    agent,
    changes,
    events,
    stats: statsService,
    planStore,
  });

  const loadContext = (userId: string): CommitContext | null => {
    const settings = readSettingsContext(db, userId);
    if (!settings.goal || !settings.preferences) return null;
    return {
      goal: settings.goal,
      preferences: settings.preferences,
      evidenceRevision: readEvidenceRevision(db, userId),
      dataGeneration: settings.dataGeneration,
      autonomy: readAutonomyPolicy(db, userId),
    };
  };

  const settingsDependencies: SettingsDependencies = {
    hasCurrentPlan(connection, userId) {
      return Boolean(
        connection.prepare('SELECT 1 FROM d_plan WHERE user_id = ? LIMIT 1').get(userId),
      );
    },
    isApprovedGoalCode(connection, goalCode) {
      return isApprovedGoalCode(connection, goalCode, now());
    },
  };

  const feedbackDependencies: FeedbackDependencies = {
    readFeedback(connection, userId, range): FeedbackReadResult {
      const revisionRow = connection
        .prepare(
          'SELECT revision FROM d_feedback_revision WHERE user_id = ? AND data_generation = ?',
        )
        .get(userId, range.dataGeneration) as Row | undefined;
      const feedbackRevision = revisionRow ? Number(revisionRow.revision) : 0;
      const presentationRows = connection
        .prepare(
          `SELECT id, data_generation, shown_at FROM d_feedback_presentation
           WHERE user_id = ? AND data_generation = ? ORDER BY shown_at ASC, id ASC`,
        )
        .all(userId, range.dataGeneration) as Row[];
      const presentations: FeedbackPresentation[] = presentationRows.map((row) => {
        const id = String(row.id);
        const responses = (
          connection
            .prepare(
              `SELECT id, kind, occurred_at, related_acceptance_id FROM d_feedback_response
               WHERE presentation_id = ? AND user_id = ? ORDER BY occurred_at ASC, id ASC`,
            )
            .all(id, userId) as Row[]
        ).map(
          (response): FeedbackResponse => ({
            id: String(response.id),
            kind: response.kind as FeedbackResponse['kind'],
            occurredAt: String(response.occurred_at),
            relatedAcceptanceId:
              response.related_acceptance_id === null
                ? null
                : String(response.related_acceptance_id),
          }),
        );
        const followUps = (
          connection
            .prepare(
              `SELECT acceptance_id, instance_id FROM d_feedback_followup
               WHERE presentation_id = ? AND user_id = ? ORDER BY acceptance_id, instance_id`,
            )
            .all(id, userId) as Row[]
        ).map((link) => ({
          acceptanceId: String(link.acceptance_id),
          instanceId: String(link.instance_id),
        }));
        return {
          id,
          ownerUserId: userId,
          dataGeneration: Number(row.data_generation),
          shownAt: String(row.shown_at),
          responses,
          followUps,
        };
      });
      return { feedbackRevision, presentations };
    },
  };

  const cleanupDependencies: CleanupDependencies = {
    read(_db, userId, _generation) {
      return {
        plan: planDependencies.getCurrentPlan(db, userId, _generation),
        autonomy: readAutonomyPolicy(db, userId),
      };
    },
    pause(_db, userId, scope) {
      if (scope === 'records') return;
      const current = plans.getCurrentPlan(userId);
      if (current && current.status === 'active') {
        plans.setPaused(userId, current.id, true, `cleanup:${scope}`);
      }
    },
    cancel(userId) {
      agent.cancelUser(userId);
    },
    purge(_db, userId, scope, _generation) {
      const tables =
        scope === 'records'
          ? RECORD_DERIVED_TABLES
          : scope === 'all' || scope === 'account'
            ? [...PLAN_TABLES, ...RECORD_DERIVED_TABLES, 'd_autonomy']
            : [...PLAN_TABLES, ...RECORD_DERIVED_TABLES];
      const unique = [...new Set(tables)];
      for (const table of unique) {
        db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
      }
    },
  };

  const recordConsumer: RecordEventConsumer = {
    consume(connection, event) {
      const settings = readSettingsContext(connection, event.userId);
      if (!settings.goal) return;
      if (settings.dataGeneration !== event.dataGeneration) return;
      events.onRecord({
        userId: event.userId,
        goalId: settings.goal.id,
        operationId: event.operationId,
        status: event.record.status,
        at: new Date(event.receivedAt),
      });
    },
  };

  const resolveUserId = (_req: unknown, res: import('express').Response) =>
    getAuthContext(res).user.id;
  const router = Router();
  router.use(
    createDRouter({
      content,
      plans,
      agent,
      resolveUserId,
      loadContext,
    }),
  );
  router.use(createDM2Router({ m2, resolveUserId }));

  return {
    content,
    planStore,
    plans,
    agent,
    changes,
    events,
    settingsDependencies,
    planDependencies,
    feedbackDependencies,
    cleanupDependencies,
    recordConsumer,
    m2,
    router,
    cancelUser: (userId) => agent.cancelUser(userId),
  };
}
