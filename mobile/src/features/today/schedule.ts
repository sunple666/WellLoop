import type { Instance, Preferences, TodayResult } from '@wellloop/contracts/types';

export function localDate(at: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === name)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function localTime(at: string | number, timezone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(at));
}

export function postponeOptions(today: TodayResult, instance: Instance, prefs: Preferences, now = Date.now()) {
  const step = 15 * 60_000;
  const date = localDate(new Date(instance.scheduledAt), today.timezone);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  const slots = prefs.availableSlots.filter(slot => slot.weekdays.includes(weekday));
  const options: string[] = [];
  const earliest = Math.max(now, Date.parse(instance.scheduledAt));
  for (let start = (Math.floor(earliest / step) + 1) * step; start <= now + 25 * 60 * 60_000; start += step) {
    if (options.length === 8) break;
    if (localDate(new Date(start), today.timezone) !== date) break;
    const end = start + instance.action.durationMinutes * 60_000;
    const from = localTime(start, today.timezone);
    if (localDate(new Date(end), today.timezone) !== date) break;
    const to = localTime(end, today.timezone);
    if (!slots.some(slot => slot.start <= from && slot.end >= to)) continue;
    const overlaps = today.instances.some(other => other.id !== instance.id &&
      start < Date.parse(other.dueAt) && end > Date.parse(other.scheduledAt));
    if (!overlaps) options.push(new Date(start).toISOString());
  }
  return options;
}
