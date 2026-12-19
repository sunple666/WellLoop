import type { AvailableSlot, PutGoalRequest, PutPreferencesRequest, QuietHours } from '@wellloop/contracts/types';
import { ApiError } from '../../lib/errors.ts';

function invalid(field: string): never {
  throw new ApiError(400, 'VALIDATION_ERROR', '设置字段不合法，请检查输入', { field });
}
function fields(input: unknown, names: string[], field: string, optional: string[] = []): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid(field);
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some(key => !names.includes(key) && !optional.includes(key)) || names.some(key => !Object.hasOwn(body, key))) {
    return invalid(field);
  }
  return body;
}
function revision(value: unknown, field = 'baseRevision'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid(field);
  return value;
}
function time(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return invalid(field);
  return value;
}
export function parseGoal(input: unknown): PutGoalRequest {
  const body = fields(input, ['goalCode', 'baseRevision'], 'goal', ['dataGeneration']);
  if (typeof body.goalCode !== 'string' || !body.goalCode || body.goalCode.trim() !== body.goalCode) {
    return invalid('goalCode');
  }
  return {
    dataGeneration: revision(body.dataGeneration === undefined ? 0 : body.dataGeneration, 'dataGeneration'),
    goalCode: body.goalCode, baseRevision: revision(body.baseRevision)
  };
}
export function parsePreferences(input: unknown): PutPreferencesRequest {
  const body = fields(input, ['timezone', 'availableSlots', 'reminderLimit', 'quietHours', 'baseRevision'], 'preferences', ['dataGeneration']);
  // Numeric offsets are accepted by some Intl versions but are not IANA names.
  if (typeof body.timezone !== 'string' || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(body.timezone)) {
    return invalid('timezone');
  }
  try { new Intl.DateTimeFormat('en', { timeZone: body.timezone }); } catch { return invalid('timezone'); }
  if (!Array.isArray(body.availableSlots) || body.availableSlots.length === 0) return invalid('availableSlots');
  const availableSlots: AvailableSlot[] = body.availableSlots.map((inputSlot: unknown) => {
    const slot = fields(inputSlot, ['weekdays', 'start', 'end'], 'availableSlots');
    if (!Array.isArray(slot.weekdays) || slot.weekdays.length === 0 || slot.weekdays.length > 7 ||
        slot.weekdays.some(day => typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 7) ||
        new Set(slot.weekdays).size !== slot.weekdays.length) return invalid('availableSlots.weekdays');
    const start = time(slot.start, 'availableSlots.start');
    const end = time(slot.end, 'availableSlots.end');
    if (start >= end) return invalid('availableSlots');
    return { weekdays: [...slot.weekdays], start, end };
  });
  for (let day = 1; day <= 7; day++) {
    const slots = availableSlots.filter(slot => slot.weekdays.includes(day)).sort((a, b) => a.start.localeCompare(b.start));
    if (slots.some((slot, index) => index > 0 && slot.start < slots[index - 1].end)) return invalid('availableSlots');
  }
  if (typeof body.reminderLimit !== 'number' || !Number.isInteger(body.reminderLimit) ||
      body.reminderLimit < 0 || body.reminderLimit > 10) return invalid('reminderLimit');
  let quietHours: QuietHours | null = null;
  if (body.quietHours !== null) {
    const quiet = fields(body.quietHours, ['start', 'end'], 'quietHours');
    const start = time(quiet.start, 'quietHours.start');
    const end = time(quiet.end, 'quietHours.end');
    if (start === end) return invalid('quietHours');
    quietHours = { start, end };
  }
  return {
    dataGeneration: revision(body.dataGeneration === undefined ? 0 : body.dataGeneration, 'dataGeneration'),
    timezone: body.timezone, availableSlots, reminderLimit: body.reminderLimit,
    quietHours, baseRevision: revision(body.baseRevision)
  };
}
