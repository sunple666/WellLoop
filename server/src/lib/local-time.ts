import { ApiError } from './errors.ts';

const DAY = 86400000;
const formatters = new Map<string, Intl.DateTimeFormat>();
function parts(instant: number, timezone: string) {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA-u-ca-iso8601-nu-latn', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    formatters.set(timezone, formatter);
  }
  return Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
}
export function localDate(instant: number, timezone: string): string {
  const p = parts(instant, timezone);
  return `${p.year.padStart(4, '0')}-${p.month}-${p.day}`;
}
export function localSeconds(instant: number, timezone: string): number {
  const p = parts(instant, timezone);
  return Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) + (instant % 1000) / 1000;
}
export function parseDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000') ||
      !Number.isFinite(Date.parse(value + 'T00:00:00.000Z')) ||
      new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) !== value) {
    throw new ApiError(400, 'VALIDATION_ERROR', '日期须为有效的 YYYY-MM-DD');
  }
  return value;
}
export function shiftDate(date: string, days: number): string {
  return parseDate(new Date(Date.parse(date + 'T00:00:00.000Z') + days * DAY).toISOString().slice(0, 10));
}
export function weekday(date: string): number {
  return (new Date(date + 'T00:00:00.000Z').getUTCDay() + 6) % 7 + 1;
}
/** Locate the date boundary using the zone's actual transitions, never a fixed UTC offset. */
export function dateStartUtc(date: string, timezone: string): number {
  const nominal = Date.parse(date + 'T00:00:00.000Z');
  let low = nominal - 2 * DAY;
  let high = nominal + 2 * DAY;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (localDate(middle, timezone) < date) low = middle + 1;
    else high = middle;
  }
  return low;
}
