export type EventStatus = 'pending' | 'deferred' | 'resolved';

export type EventTrigger = 'skip_threshold' | 'reject_threshold' | 'no_record_7d';

export type EventResolution = 'adjust' | 'pause' | 'keep';

export interface AccountabilityEvent {
  id: string;
  userId: string;
  goalId: string;
  triggers: EventTrigger[];
  status: EventStatus;
  createdAt: string;
  deferredUntil: string | null;
  promptedAt: string | null;
  resolution: EventResolution | null;
  reason: string | null;
}

export type EventFeedbackKind = 'shown' | 'deferred' | 'dismissed' | 'resolved';

export interface EventFeedback {
  eventId: string;
  userId: string;
  kind: EventFeedbackKind;
  at: string;
}
