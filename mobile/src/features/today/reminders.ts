import type { Preferences, TodayResult } from '@wellloop/contracts/types';
import { localDate, localTime } from './schedule.ts';

export interface Alarm {
  id: string;
  title: string;
  at: string;
}
export function remindersFor(day: TodayResult, prefs: Preferences, spent: number, now = Date.now()) {
  const alarms: Alarm[] = [];
  const skipped: Record<string, string> = {};
  const quiet = prefs.quietHours;
  for (const item of [...day.instances].sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))) {
    const time = localTime(item.scheduledAt, day.timezone);
    const silent = quiet && (quiet.start < quiet.end
      ? time >= quiet.start && time < quiet.end
      : time >= quiet.start || time < quiet.end);
    let reason = '';
    if (day.plan?.status !== 'active') reason = '计划未启用';
    else if (day.plan.id !== item.planId || day.plan.version !== item.planVersion ||
      day.timezone !== prefs.timezone || localDate(new Date(item.scheduledAt), day.timezone) !== day.date) reason = '安排已变更';
    else if (item.record && item.record.status !== 'postponed') reason = '已记录';
    else if (Date.parse(item.scheduledAt) <= now) reason = '时间已过';
    else if (silent) reason = '免打扰时段';
    else if (spent + alarms.length >= prefs.reminderLimit) reason = '达到每日上限';
    if (reason) skipped[item.id] = reason;
    else alarms.push({ id: item.id, title: item.action.title, at: item.scheduledAt });
  }
  return { alarms, skipped };
}
