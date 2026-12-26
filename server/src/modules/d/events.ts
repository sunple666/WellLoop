import { randomUUID } from 'node:crypto';
import type {
  AccountabilityEvent,
  DecisionKind,
  EventFeedback,
  EventFeedbackKind,
  EventResolution,
  EventTrigger,
  RecordStatus,
} from '@wellloop/contracts/types';
import { DomainError } from './errors.ts';
import type { Clock } from './time.ts';
import { addMinutes } from './time.ts';

export interface AccountabilityCounters {
  userId: string;
  goalId: string;
  skipStreak: number;
  rejectStreak: number;
  lastActivityAt: string | null;
  paused: boolean;
  pausedAt: string | null;
}

export interface AccountabilityStore {
  withTransaction<T>(fn: () => T): T;
  getCounters(userId: string, goalId: string): AccountabilityCounters | undefined;
  saveCounters(counters: AccountabilityCounters): void;
  getOpenEvent(userId: string, goalId: string): AccountabilityEvent | undefined;
  getEvent(userId: string, eventId: string): AccountabilityEvent | undefined;
  saveEvent(event: AccountabilityEvent): void;
  listEvents(userId: string): AccountabilityEvent[];
  saveFeedback(feedback: EventFeedback): void;
  listFeedback(userId: string): EventFeedback[];
  hasProcessedOperation(userId: string, operationId: string): boolean;
  markProcessedOperation(userId: string, operationId: string): void;
}

export class InMemoryAccountabilityStore implements AccountabilityStore {
  private readonly counters = new Map<string, AccountabilityCounters>();
  private readonly events = new Map<string, AccountabilityEvent>();
  private readonly feedback: EventFeedback[] = [];
  private readonly operations = new Set<string>();

  withTransaction<T>(fn: () => T): T {
    return fn();
  }

  getCounters(userId: string, goalId: string): AccountabilityCounters | undefined {
    const value = this.counters.get(`${userId}:${goalId}`);
    return value ? structuredClone(value) : undefined;
  }

  saveCounters(counters: AccountabilityCounters): void {
    this.counters.set(`${counters.userId}:${counters.goalId}`, structuredClone(counters));
  }

  getOpenEvent(userId: string, goalId: string): AccountabilityEvent | undefined {
    const event = this.listEvents(userId).find(
      (item) => item.goalId === goalId && item.status !== 'resolved',
    );
    return event;
  }

  getEvent(userId: string, eventId: string): AccountabilityEvent | undefined {
    const value = this.events.get(`${userId}:${eventId}`);
    return value ? structuredClone(value) : undefined;
  }

  saveEvent(event: AccountabilityEvent): void {
    this.events.set(`${event.userId}:${event.id}`, structuredClone(event));
  }

  listEvents(userId: string): AccountabilityEvent[] {
    return [...this.events.values()]
      .filter((event) => event.userId === userId)
      .map((event) => structuredClone(event))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  saveFeedback(feedback: EventFeedback): void {
    this.feedback.push(structuredClone(feedback));
  }

  listFeedback(userId: string): EventFeedback[] {
    return this.feedback.filter((item) => item.userId === userId).map((item) => structuredClone(item));
  }

  hasProcessedOperation(userId: string, operationId: string): boolean {
    return this.operations.has(`${userId}:${operationId}`);
  }

  markProcessedOperation(userId: string, operationId: string): void {
    this.operations.add(`${userId}:${operationId}`);
  }
}

export interface RecordSignal {
  userId: string;
  goalId: string;
  operationId: string;
  status: RecordStatus;
  at: Date;
}

export interface DecisionSignal {
  userId: string;
  goalId: string;
  operationId: string;
  decision: DecisionKind;
  confirmed: boolean;
  at: Date;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const DEFER_HOURS = 24;

/**
 * D06: rules-only accountability. It never blocks a record, never changes the
 * plan, merges triggers for the same goal, and prompts proactively once.
 */
export class AccountabilityService {
  private readonly store: AccountabilityStore;
  private readonly clock: Clock;

  constructor(store: AccountabilityStore, clock: Clock) {
    this.store = store;
    this.clock = clock;
  }

  registerGoal(userId: string, goalId: string, at = this.clock()): AccountabilityCounters {
    const existing = this.store.getCounters(userId, goalId);
    if (existing) return existing;
    const counters: AccountabilityCounters = {
      userId,
      goalId,
      skipStreak: 0,
      rejectStreak: 0,
      lastActivityAt: at.toISOString(),
      paused: false,
      pausedAt: null,
    };
    this.store.saveCounters(counters);
    return structuredClone(counters);
  }

  /** Completed/postponed reset the skip sequence; skipped records increment it. */
  onRecord(signal: RecordSignal): AccountabilityEvent | null {
    return this.store.withTransaction(() => {
      if (this.store.hasProcessedOperation(signal.userId, signal.operationId)) return null;
      this.store.markProcessedOperation(signal.userId, signal.operationId);
      const counters = this.counterFor(signal.userId, signal.goalId, signal.at);
      if (counters.paused) return null;
      if (signal.status === 'skipped') counters.skipStreak += 1;
      else counters.skipStreak = 0;
      counters.lastActivityAt = signal.at.toISOString();
      this.store.saveCounters(counters);
      return this.evaluate(counters, signal.at);
    });
  }

  /** Accept/modify reset the reject sequence; formal reject increments it. */
  onDecision(signal: DecisionSignal): AccountabilityEvent | null {
    return this.store.withTransaction(() => {
      if (this.store.hasProcessedOperation(signal.userId, signal.operationId)) return null;
      this.store.markProcessedOperation(signal.userId, signal.operationId);
      const counters = this.counterFor(signal.userId, signal.goalId, signal.at);
      if (
        signal.confirmed &&
        (signal.decision === 'accept' || signal.decision === 'modify')
      ) {
        counters.rejectStreak = 0;
      }
      if (signal.confirmed && signal.decision === 'reject') counters.rejectStreak += 1;
      this.store.saveCounters(counters);
      return this.evaluate(counters, signal.at);
    });
  }

  /** Paused time does not count toward the seven-day no-record trigger. */
  onPause(userId: string, goalId: string, paused: boolean, at = this.clock()): void {
    const counters = this.counterFor(userId, goalId, at);
    if (paused) {
      if (counters.paused) return;
      counters.paused = true;
      counters.pausedAt = at.toISOString();
    } else {
      if (!counters.paused) return;
      if (counters.pausedAt) {
        const pausedMs = Math.max(0, at.getTime() - Date.parse(counters.pausedAt));
        if (counters.lastActivityAt) {
          counters.lastActivityAt = new Date(
            Date.parse(counters.lastActivityAt) + pausedMs,
          ).toISOString();
        }
      }
      counters.paused = false;
      counters.pausedAt = null;
    }
    this.store.saveCounters(counters);
  }

  /**
   * Initialise or sync the seven-day baseline from C's real record history.
   * No records yet -> baseline at caller-provided `at` (first scan).
   */
  syncActivity(
    userId: string,
    goalId: string,
    lastActivityAt: string | null,
    at = this.clock(),
  ): AccountabilityCounters {
    return this.store.withTransaction(() => {
      let counters = this.store.getCounters(userId, goalId);
      if (!counters) {
        counters = {
          userId,
          goalId,
          skipStreak: 0,
          rejectStreak: 0,
          lastActivityAt: lastActivityAt ?? at.toISOString(),
          paused: false,
          pausedAt: null,
        };
      } else if (
        lastActivityAt !== null &&
        (counters.lastActivityAt === null ||
          Date.parse(lastActivityAt) > Date.parse(counters.lastActivityAt))
      ) {
        counters.lastActivityAt = lastActivityAt;
      }
      this.store.saveCounters(counters);
      return structuredClone(counters);
    });
  }

  getEvent(userId: string, eventId: string): AccountabilityEvent | null {
    return this.store.getEvent(userId, eventId) ?? null;
  }

  /** Called by C after record/decision writes; idempotent by operationId. */
  check(userId: string, goalId: string, at = this.clock()): AccountabilityEvent | null {
    const counters = this.store.getCounters(userId, goalId);
    if (!counters) return null;
    return this.evaluate(counters, at);
  }

  listEvents(userId: string): AccountabilityEvent[] {
    return this.store.listEvents(userId);
  }

  listFeedback(userId: string): EventFeedback[] {
    return this.store.listFeedback(userId);
  }

  /** Proactive prompt only when the event has never been shown. */
  duePrompt(userId: string, now = this.clock()): AccountabilityEvent | null {
    return (
      this.store
        .listEvents(userId)
        .filter(
          (event) =>
            event.status !== 'resolved' &&
            event.promptedAt === null &&
            (event.deferredUntil === null || Date.parse(event.deferredUntil) <= now.getTime()),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null
    );
  }

  feedback(
    userId: string,
    eventId: string,
    kind: EventFeedbackKind,
    at = this.clock(),
  ): AccountabilityEvent {
    return this.store.withTransaction(() => {
      const event = this.requireEvent(userId, eventId);
      if (event.status === 'resolved' && kind !== 'shown' && kind !== 'dismissed') {
        throw new DomainError('VALIDATION_ERROR', '事件已解决');
      }
      if (kind === 'shown') {
        if (event.promptedAt === null) event.promptedAt = at.toISOString();
      } else if (kind === 'deferred') {
        if (event.status !== 'deferred') {
          event.status = 'deferred';
          event.deferredUntil = addMinutes(at, DEFER_HOURS * 60).toISOString();
        }
        event.promptedAt = event.promptedAt ?? at.toISOString();
      } else if (kind === 'dismissed') {
        // Closing is not a formal reject/keep decision.
        event.promptedAt = event.promptedAt ?? at.toISOString();
      }
      this.store.saveEvent(event);
      this.store.saveFeedback({ eventId, userId, kind, at: at.toISOString() });
      return event;
    });
  }

  defer(userId: string, eventId: string, until: Date, at = this.clock()): AccountabilityEvent {
    return this.store.withTransaction(() => {
      const event = this.requireEvent(userId, eventId);
      if (event.status === 'resolved') throw new DomainError('VALIDATION_ERROR', '事件已解决');
      event.status = 'deferred';
      event.deferredUntil = until.toISOString();
      event.promptedAt = event.promptedAt ?? at.toISOString();
      this.store.saveEvent(event);
      this.store.saveFeedback({
        eventId,
        userId,
        kind: 'deferred',
        at: at.toISOString(),
      });
      return event;
    });
  }

  resolve(
    userId: string,
    eventId: string,
    resolution: EventResolution,
    reason: string | null,
    at = this.clock(),
  ): AccountabilityEvent {
    return this.store.withTransaction(() => {
      const event = this.requireEvent(userId, eventId);
      event.status = 'resolved';
      event.resolution = resolution;
      event.reason = reason;
      this.store.saveEvent(event);
      this.store.saveFeedback({ eventId, userId, kind: 'resolved', at: at.toISOString() });
      const counters = this.store.getCounters(userId, event.goalId);
      if (counters) {
        counters.skipStreak = 0;
        counters.rejectStreak = 0;
        counters.lastActivityAt = at.toISOString();
        this.store.saveCounters(counters);
      }
      return event;
    });
  }

  private evaluate(counters: AccountabilityCounters, at: Date): AccountabilityEvent | null {
    if (counters.paused) return null;
    const triggers: EventTrigger[] = [];
    if (counters.skipStreak >= 3) triggers.push('skip_threshold');
    if (counters.rejectStreak >= 2) triggers.push('reject_threshold');
    if (
      counters.lastActivityAt !== null &&
      at.getTime() - Date.parse(counters.lastActivityAt) >= SEVEN_DAYS_MS
    ) {
      triggers.push('no_record_7d');
    }
    if (triggers.length === 0) return null;

    const open = this.store.getOpenEvent(counters.userId, counters.goalId);
    if (open) {
      for (const trigger of triggers) {
        if (!open.triggers.includes(trigger)) open.triggers.push(trigger);
      }
      this.store.saveEvent(open);
      return open;
    }
    const event: AccountabilityEvent = {
      id: `evt_${randomUUID()}`,
      userId: counters.userId,
      goalId: counters.goalId,
      triggers,
      status: 'pending',
      createdAt: at.toISOString(),
      deferredUntil: null,
      promptedAt: null,
      resolution: null,
      reason: null,
    };
    this.store.saveEvent(event);
    return event;
  }

  private counterFor(userId: string, goalId: string, at: Date): AccountabilityCounters {
    return this.store.getCounters(userId, goalId) ?? this.registerGoal(userId, goalId, at);
  }

  private requireEvent(userId: string, eventId: string): AccountabilityEvent {
    const event = this.store.getEvent(userId, eventId);
    if (!event) throw new DomainError('NOT_FOUND', '事件不存在');
    return event;
  }
}
