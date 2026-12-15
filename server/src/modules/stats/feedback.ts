import type { DatabaseSync } from 'node:sqlite';
import type { FeedbackPresentation, FeedbackReadResult, FeedbackResponse, FeedbackStats } from '@wellloop/contracts/types';
import { withTransaction } from '../../db/database.ts';
import { ApiError } from '../../lib/errors.ts';
import { dateStartUtc, localDate, parseDate, shiftDate, weekday } from '../../lib/local-time.ts';
import { readSettingsContext } from '../settings/service.ts';
import { missingPlanDependencies, planDependencyUnavailable } from '../records/dependencies.ts';
import type { PlanDependencies } from '../records/dependencies.ts';
import { readRecord } from '../records/repository.ts';
import { readEvidenceRevision } from './evidence.ts';

export interface FeedbackRange { startAt: string; endAt: string; asOf: string; dataGeneration: number }
export interface FeedbackDependencies {
  readFeedback(connection: DatabaseSync, userId: string, range: FeedbackRange): FeedbackReadResult;
}
const missingFeedback: FeedbackDependencies = {
  readFeedback() { throw new ApiError(503, 'FEEDBACK_DEPENDENCY_UNAVAILABLE', '实际展示与反馈服务尚未接入'); },
};
function invalid(): never { throw new ApiError(503, 'FEEDBACK_DATA_INVALID', '反馈事实不一致，请稍后重试'); }
function id(value: unknown): string {
  if (typeof value !== 'string' || !value || value.trim() !== value) return invalid();
  return value;
}
function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) return invalid();
  const result = new Date(value).toISOString();
  if (result.slice(0, 19) !== value.slice(0, 19)) return invalid();
  return result;
}
function normalize(presentation: FeedbackPresentation): FeedbackPresentation {
  const shownAt = timestamp(presentation.shownAt);
  if (!Array.isArray(presentation.responses) || !Array.isArray(presentation.followUps)) return invalid();
  const responses = new Map<string, FeedbackResponse>();
  for (const response of presentation.responses) {
    if (!response || !['deferred', 'dismissed', 'reminders_disabled', 'accepted', 'undone'].includes(response.kind)) return invalid();
    const normalized: FeedbackResponse = { id: id(response.id), kind: response.kind, occurredAt: timestamp(response.occurredAt),
      relatedAcceptanceId: response.kind === 'undone' ? id(response.relatedAcceptanceId) : null };
    if ((response.kind !== 'undone' && response.relatedAcceptanceId !== null) || normalized.occurredAt < shownAt) return invalid();
    const previous = responses.get(normalized.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(normalized)) return invalid();
    responses.set(normalized.id, normalized);
  }
  for (const response of responses.values()) {
    if (response.kind === 'undone') {
      const acceptance = responses.get(response.relatedAcceptanceId!);
      if (!acceptance || acceptance.kind !== 'accepted' || acceptance.occurredAt > response.occurredAt) return invalid();
    }
  }
  const links = new Map<string, { acceptanceId: string; instanceId: string }>();
  for (const link of presentation.followUps) {
    if (!link) return invalid();
    const normalized = { acceptanceId: id(link.acceptanceId), instanceId: id(link.instanceId) };
    if (responses.get(normalized.acceptanceId)?.kind !== 'accepted') return invalid();
    links.set(JSON.stringify(normalized), normalized);
  }
  return { id: id(presentation.id), ownerUserId: presentation.ownerUserId, dataGeneration: presentation.dataGeneration,
    shownAt, responses: [...responses.values()].sort((a, b) => a.id.localeCompare(b.id)),
    followUps: [...links.values()].sort((a, b) => a.acceptanceId.localeCompare(b.acceptanceId) || a.instanceId.localeCompare(b.instanceId)) };
}
const rate = (count: number, denominator: number) => denominator === 0 ? null : count / denominator;

export function createFeedbackStatsService(db: DatabaseSync, feedback: FeedbackDependencies = missingFeedback,
  plans: PlanDependencies = missingPlanDependencies, now: () => number = Date.now) {
  return {
    getFeedback(userId: string, requestedFrom?: unknown, requestedTo?: unknown): FeedbackStats {
      if ((requestedFrom === undefined) !== (requestedTo === undefined)) throw new ApiError(400, 'VALIDATION_ERROR', 'from/to 必须成对提供');
      if (requestedFrom !== undefined) { parseDate(requestedFrom); parseDate(requestedTo); }
      return withTransaction(db, tx => {
        const context = readSettingsContext(tx, userId);
        if (!context.preferences) throw new ApiError(409, 'SETTINGS_REQUIRED', '请先保存时间偏好');
        const time = now();
        const asOf = new Date(time).toISOString();
        const timezone = context.preferences.timezone;
        const today = localDate(time, timezone);
        const from = requestedFrom === undefined ? shiftDate(today, 1 - weekday(today)) : parseDate(requestedFrom);
        const to = requestedTo === undefined ? shiftDate(from, 7) : parseDate(requestedTo);
        if (to <= from || (Date.parse(to) - Date.parse(from)) / 86400000 > 90) {
          throw new ApiError(400, 'VALIDATION_ERROR', '反馈展示窗口须为 1–90 个本地日');
        }
        const startAt = new Date(dateStartUtc(from, timezone)).toISOString();
        const endAt = new Date(dateStartUtc(to, timezone)).toISOString();
        const read = feedback.readFeedback(tx, userId, { startAt, endAt, asOf, dataGeneration: context.dataGeneration });
        if (!read || !Number.isSafeInteger(read.feedbackRevision) || read.feedbackRevision < 0 || !Array.isArray(read.presentations)) return invalid();
        const presentations = new Map<string, FeedbackPresentation>();
        const factOwners = new Map<string, string>();
        for (const raw of read.presentations) {
          if (!raw || raw.ownerUserId !== userId) return invalid();
          if (!Number.isSafeInteger(raw.dataGeneration) || raw.dataGeneration < 0) return invalid();
          if (raw.dataGeneration !== context.dataGeneration) continue;
          const shownAt = timestamp(raw.shownAt);
          if (shownAt < startAt || shownAt >= endAt || shownAt > asOf) continue;
          const p = normalize(raw);
          const previous = presentations.get(p.id);
          if (previous && JSON.stringify(previous) !== JSON.stringify(p)) return invalid();
          for (const response of p.responses) {
            const owner = factOwners.get(response.id);
            if (owner !== undefined && owner !== p.id) return invalid();
            factOwners.set(response.id, p.id);
          }
          presentations.set(p.id, p);
        }
        let deferredCount = 0, dismissedCount = 0, remindersDisabledCount = 0, acceptedCount = 0, undoneCount = 0;
        const attributed = new Map<string, number>();
        for (const p of presentations.values()) {
          const responses = p.responses.filter(response => response.occurredAt <= asOf);
          const kinds = new Set(responses.map(response => response.kind));
          if (kinds.has('deferred')) deferredCount++;
          if (kinds.has('dismissed')) dismissedCount++;
          if (kinds.has('reminders_disabled')) remindersDisabledCount++;
          if (kinds.has('accepted')) acceptedCount++;
          if (kinds.has('undone')) undoneCount++;
          const undone = new Set(responses.filter(response => response.kind === 'undone').map(response => response.relatedAcceptanceId));
          const acceptances = new Map(responses.filter(response => response.kind === 'accepted' && !undone.has(response.id))
            .map(response => [response.id, Date.parse(response.occurredAt)]));
          for (const link of p.followUps) {
            const acceptedAt = acceptances.get(link.acceptanceId);
            if (acceptedAt !== undefined) attributed.set(link.instanceId, Math.min(attributed.get(link.instanceId) ?? Infinity, acceptedAt));
          }
        }
        let followUpDueCount = 0, followUpCompletedCount = 0;
        for (const [instanceId, acceptedAt] of attributed) {
          const snapshot = plans.getInstance(tx, userId, instanceId);
          if (!snapshot) continue;
          if (snapshot.ownerUserId !== userId) return invalid();
          if (snapshot.retired || snapshot.dataGeneration !== context.dataGeneration) continue;
          if (snapshot.instance.id !== instanceId) return planDependencyUnavailable('getInstance');
          const scheduledAt = Date.parse(snapshot.instance.scheduledAt), dueAt = Date.parse(snapshot.instance.dueAt);
          if (!Number.isFinite(scheduledAt) || !Number.isFinite(dueAt) || dueAt <= scheduledAt) return planDependencyUnavailable('getInstance');
          if (scheduledAt < acceptedAt || dueAt > time) continue;
          followUpDueCount++;
          const stored = readRecord(tx, userId, context.dataGeneration, instanceId);
          if (stored?.record.status === 'completed' && stored.receivedAt >= acceptedAt && stored.receivedAt <= time) followUpCompletedCount++;
        }
        const shownCount = presentations.size;
        return { from, to, timezone, startAt, endAt, asOf, dataGeneration: context.dataGeneration,
          feedbackRevision: read.feedbackRevision, evidenceRevision: readEvidenceRevision(tx, userId),
          shownCount, deferredCount, dismissedCount, remindersDisabledCount, acceptedCount, undoneCount,
          deferRate: rate(deferredCount, shownCount), dismissRate: rate(dismissedCount, shownCount),
          remindersDisabledRate: rate(remindersDisabledCount, shownCount), acceptRate: rate(acceptedCount, shownCount), undoRate: rate(undoneCount, acceptedCount),
          followUpDueCount, followUpCompletedCount, followUpCompletionRate: rate(followUpCompletedCount, followUpDueCount) };
      });
    },
  };
}
export type FeedbackStatsService = ReturnType<typeof createFeedbackStatsService>;
