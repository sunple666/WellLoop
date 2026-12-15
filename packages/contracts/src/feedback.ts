export type FeedbackKind = 'deferred' | 'dismissed' | 'reminders_disabled' | 'accepted' | 'undone';
// D owns the raw facts; C reads this projection in the same SQLite transaction.
export interface FeedbackResponse {
  id: string;
  kind: FeedbackKind;
  occurredAt: string;
  relatedAcceptanceId: string | null;
}
export interface FeedbackPresentation {
  id: string;
  ownerUserId: string;
  dataGeneration: number;
  shownAt: string;
  responses: FeedbackResponse[];
  followUps: { acceptanceId: string; instanceId: string }[];
}
export interface FeedbackReadResult { feedbackRevision: number; presentations: FeedbackPresentation[] }
export interface FeedbackStats {
  from: string;
  to: string;
  timezone: string;
  startAt: string;
  endAt: string;
  asOf: string;
  dataGeneration: number;
  feedbackRevision: number;
  evidenceRevision: number;
  shownCount: number;
  deferredCount: number;
  dismissedCount: number;
  remindersDisabledCount: number;
  acceptedCount: number;
  undoneCount: number;
  deferRate: number | null;
  dismissRate: number | null;
  remindersDisabledRate: number | null;
  acceptRate: number | null;
  undoRate: number | null;
  followUpDueCount: number;
  followUpCompletedCount: number;
  followUpCompletionRate: number | null;
}
