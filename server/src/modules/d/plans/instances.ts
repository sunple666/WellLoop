import type { Instance, Plan, PlanTemplate } from '@wellloop/contracts/types';
import { addDaysKey, localDateKey, weekdayOf, zonedDateTimeToUtc } from '../time.ts';

export function expandInstances(
  plan: Plan,
  fromDate: string,
  days: number,
  now: Date,
): Instance[] {
  if (plan.status === 'paused') return [];
  const out: Instance[] = [];
  const nowMs = now.getTime();
  for (let offset = 0; offset < days; offset += 1) {
    const dateKey = addDaysKey(fromDate, offset);
    const weekday = weekdayOf(dateKey);
    for (const template of plan.templates) {
      if (!template.weekdays.includes(weekday)) continue;
      const scheduledAt = zonedDateTimeToUtc(dateKey, template.startTime, plan.timezone);
      if (Date.parse(scheduledAt) < nowMs) continue;
      const dueAt = new Date(Date.parse(scheduledAt) + template.durationMinutes * 60_000).toISOString();
      out.push({
        id: instanceId(plan, dateKey, template),
        planId: plan.id,
        planVersion: plan.version,
        action: {
          actionId: template.actionId,
          actionVersion: template.actionVersion,
          title: template.title,
          durationMinutes: template.durationMinutes,
          source: template.source,
          reviewedAt: template.reviewedAt,
        },
        scheduledAt,
        dueAt,
        recordRevision: 0,
        record: null,
      });
    }
  }
  return out.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

export function instanceId(plan: Plan, dateKey: string, template: PlanTemplate): string {
  return `inst_${plan.id}_v${plan.version}_${dateKey}_${template.actionId}`;
}

/** C's /today uses this; dates are within the 7-day rolling window. */
export function expandToday(plan: Plan, now: Date, days = 7): Instance[] {
  const fromDate = localDateKey(now, plan.timezone);
  return expandInstances(plan, fromDate, days, now);
}
