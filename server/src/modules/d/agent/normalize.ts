import type { PlanTemplate } from '@wellloop/contracts/types';
import { DomainError } from '../errors.ts';
import type { ContentLibrary } from '../content.ts';

function asInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

/**
 * Never trust model-authored titles, durations, sources or review dates.
 * The model may only choose an approved actionId/version plus schedule and
 * rationale; all content fields are filled from the reviewed library.
 */
export function normalizeTemplates(raw: unknown, content: ContentLibrary): PlanTemplate[] {
  const items = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { templates?: unknown }).templates)
      ? (raw as { templates: unknown[] }).templates
      : null;
  if (!items) throw new DomainError('VALIDATION_ERROR', '模型输出缺少 templates 数组');
  if (items.length < 3 || items.length > 7) {
    throw new DomainError('VALIDATION_ERROR', '初始计划必须包含 3–7 个模板');
  }

  const templates: PlanTemplate[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      throw new DomainError('VALIDATION_ERROR', '模板必须是对象');
    }
    const value = item as Record<string, unknown>;
    if (typeof value.actionId !== 'string' || !value.actionId.trim()) {
      throw new DomainError('VALIDATION_ERROR', '模板缺少 actionId');
    }
    const actionVersion = asInt(value.actionVersion);
    const action = content.findApprovedAction(value.actionId, actionVersion);
    if (!action) {
      throw new DomainError('CONTENT_NOT_APPROVED', `行动 ${value.actionId} 未审核或未生效`);
    }
    const weekdays = Array.isArray(value.weekdays)
      ? [...new Set(value.weekdays.filter((d): d is number => asInt(d) !== undefined))].sort()
      : [];
    if (weekdays.length === 0) throw new DomainError('VALIDATION_ERROR', '模板缺少星期安排');
    if (typeof value.startTime !== 'string') {
      throw new DomainError('VALIDATION_ERROR', '模板缺少开始时间');
    }
    const rationale = typeof value.rationale === 'string' ? value.rationale.trim() : '';
    if (!rationale) throw new DomainError('VALIDATION_ERROR', '模板缺少选择理由');
    templates.push({
      actionId: action.actionId,
      actionVersion: action.actionVersion,
      title: action.title,
      durationMinutes: action.durationMinutes,
      source: { ...action.source },
      reviewedAt: action.reviewedAt,
      weekdays,
      startTime: value.startTime,
      rationale,
    });
  }
  return templates;
}
