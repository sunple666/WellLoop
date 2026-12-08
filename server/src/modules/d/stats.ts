import type { SkipReasonCode } from '@wellloop/contracts/types';

/** Aggregates supplied by C; D never recomputes facts from raw records. */
export interface WeekStats {
  weekStart: string;
  timezone: string;
  dueCount: number;
  completedCount: number;
  completionRate: number | null;
  validRecordCount: number;
  reasonCounts: Array<{ reasonCode: SkipReasonCode; count: number }>;
  evidenceRevision: number;
}

export interface StatsProvider {
  getWeekStats(userId: string, weekStart?: string): WeekStats | Promise<WeekStats>;
}
