import type { PlanTemplate, PreferencesView } from '@wellloop/contracts/types';
import { DomainError } from '../errors.ts';
import { isTimeString } from '../time.ts';
import type { ContentLibrary } from '../content.ts';

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function fitsSlot(template: PlanTemplate, preferences: PreferencesView): boolean {
  const start = minutesOf(template.startTime);
  const end = start + template.durationMinutes;
  return preferences.availableSlots.some((slot) => {
    if (!template.weekdays.every((day) => slot.weekdays.includes(day))) return false;
    return start >= minutesOf(slot.start) && end <= minutesOf(slot.end);
  });
}

function overlaps(a: PlanTemplate, b: PlanTemplate): boolean {
  if (!a.weekdays.some((day) => b.weekdays.includes(day))) return false;
  const aStart = minutesOf(a.startTime);
  const aEnd = aStart + a.durationMinutes;
  const bStart = minutesOf(b.startTime);
  const bEnd = bStart + b.durationMinutes;
  return aStart < bEnd && bStart < aEnd;
}

/** Validate approved content, 3–7 unique templates, slots and non-overlap. */
export function validatePlanTemplates(
  templates: PlanTemplate[],
  content: ContentLibrary,
  preferences: PreferencesView,
  goalCode?: string,
): void {
  if (templates.length < 3 || templates.length > 7) {
    throw new DomainError('VALIDATION_ERROR', '初始计划必须包含 3–7 个不同微行动');
  }
  const ids = new Set<string>();
  for (const template of templates) {
    if (ids.has(template.actionId)) {
      throw new DomainError('VALIDATION_ERROR', `重复行动 ${template.actionId}`);
    }
    ids.add(template.actionId);
    if (!Number.isInteger(template.durationMinutes) || template.durationMinutes <= 0) {
      throw new DomainError('VALIDATION_ERROR', '行动时长必须是正整数');
    }
    if (!isTimeString(template.startTime)) {
      throw new DomainError('VALIDATION_ERROR', `非法时间 ${template.startTime}`);
    }
    if (template.weekdays.length === 0 || template.weekdays.some((d) => d < 1 || d > 7)) {
      throw new DomainError('VALIDATION_ERROR', '星期必须在 1–7 之间');
    }
    if (new Set(template.weekdays).size !== template.weekdays.length) {
      throw new DomainError('VALIDATION_ERROR', '星期安排不能重复');
    }
    if (!template.rationale.trim()) {
      throw new DomainError('VALIDATION_ERROR', '行动缺少选择理由');
    }
    const approved = content.assertApproved(template.actionId, template.actionVersion);
    if (goalCode && approved.topicCode !== goalCode) {
      throw new DomainError('VALIDATION_ERROR', `行动 ${template.actionId} 不属于当前目标`);
    }
    if (approved.durationMinutes !== template.durationMinutes) {
      throw new DomainError('VALIDATION_ERROR', '行动时长与审核内容不一致');
    }
    if (!fitsSlot(template, preferences)) {
      throw new DomainError('VALIDATION_ERROR', `行动 ${template.actionId} 不在可用时段内`);
    }
  }
  for (let i = 0; i < templates.length; i += 1) {
    for (let j = i + 1; j < templates.length; j += 1) {
      if (overlaps(templates[i], templates[j])) {
        throw new DomainError('VALIDATION_ERROR', '行动时间重叠');
      }
    }
  }
}
