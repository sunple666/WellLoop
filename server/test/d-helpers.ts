import type {
  CommitContext,
  PlanTemplate,
  PreferencesView,
} from '@wellloop/contracts/types';
import type { Clock } from '../src/modules/d/time.ts';
import type { StatsProvider, WeekStats } from '../src/modules/d/stats.ts';

export interface MutableClock {
  clock: Clock;
  now(): Date;
  advance(ms: number): void;
  set(iso: string): void;
}

export function mutableClock(start = '2026-12-08T08:00:00.000Z'): MutableClock {
  let current = new Date(start);
  return {
    clock: () => new Date(current),
    now: () => new Date(current),
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
    set(iso: string) {
      current = new Date(iso);
    },
  };
}

export function preferences(overrides: Partial<PreferencesView> = {}): PreferencesView {
  return {
    revision: 1,
    timezone: 'Asia/Shanghai',
    availableSlots: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start: '18:00', end: '20:00' }],
    reminderLimit: 3,
    quietHours: null,
    ...overrides,
  };
}

export function context(overrides: Partial<CommitContext> = {}): CommitContext {
  return {
    goal: {
      id: 'goal_1',
      goalCode: 'reduce_sedentary',
      status: 'active',
      revision: 1,
    },
    preferences: preferences(),
    evidenceRevision: 1,
    dataGeneration: 0,
    autonomy: {
      level: 'conservative',
      allowTimeShift: false,
      allowReminderConflictFix: false,
      allowEquivalentSubstitution: false,
    },
    ...overrides,
  };
}

export function stats(overrides: Partial<WeekStats> = {}): WeekStats {
  return {
    weekStart: '2026-12-07',
    timezone: 'Asia/Shanghai',
    dueCount: 0,
    completedCount: 0,
    completionRate: null,
    validRecordCount: 0,
    reasonCounts: [],
    evidenceRevision: 1,
    ...overrides,
  };
}

export function statsProvider(value: WeekStats | (() => WeekStats)): StatsProvider {
  return {
    getWeekStats: () => (typeof value === 'function' ? value() : value),
  };
}

export function rawTemplates(): Array<Omit<PlanTemplate, 'title' | 'source' | 'reviewedAt' | 'durationMinutes'>> {
  return [
    {
      actionId: 'stand_desk_2m',
      actionVersion: 1,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      startTime: '18:00',
      rationale: '课间容易执行',
    },
    {
      actionId: 'shoulder_2m',
      actionVersion: 1,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      startTime: '18:10',
      rationale: '睡前放松肩颈',
    },
    {
      actionId: 'stretch_3m',
      actionVersion: 1,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      startTime: '18:20',
      rationale: '久坐后活动',
    },
  ];
}

export function shiftStartTimes(templates: PlanTemplate[], minutes: number): PlanTemplate[] {
  return templates.map((template) => {
    const [h, m] = template.startTime.split(':').map(Number);
    const total = h * 60 + m + minutes;
    return {
      ...template,
      startTime: `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`,
    };
  });
}
