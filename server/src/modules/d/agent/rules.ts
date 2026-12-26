import type {
  AdjustmentOption,
  BarrierAnalysis,
  CommitContext,
  Plan,
  PlanTemplate,
  SkipReasonCode,
  WeeklyReview,
} from '@wellloop/contracts/types';
import { DomainError } from '../errors.ts';
import type { ContentLibrary } from '../content.ts';
import type { WeekStats } from '../stats.ts';
import { assessPlanChange } from '../plans/risk.ts';
import { validatePlanTemplates } from '../plans/validation.ts';
import type { BarrierSummary } from './input.ts';

const REASON_LABEL: Record<SkipReasonCode, string> = {
  time_conflict: '时间冲突',
  too_tired: '太累',
  forgot: '忘记',
  unsuitable: '不合适',
  other: '其他',
};

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function timeOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function fitsSlot(template: PlanTemplate, preferences: CommitContext['preferences']): boolean {
  const start = minutesOf(template.startTime);
  const end = start + template.durationMinutes;
  return preferences.availableSlots.some(
    (slot) =>
      template.weekdays.every((day) => slot.weekdays.includes(day)) &&
      start >= minutesOf(slot.start) &&
      end <= minutesOf(slot.end),
  );
}

/** Deterministic rule fallback for the initial plan; never invents actions. */
export function generateInitialTemplates(context: CommitContext, content: ContentLibrary): PlanTemplate[] {
  const topic = content.getTopic(context.goal.goalCode);
  const actions = content.searchApprovedActions({ topicCode: context.goal.goalCode });
  if (actions.length === 0) {
    throw new DomainError('NO_APPROVED_ACTIONS', '当前目标没有可用的已审核行动');
  }
  const sorted = [...actions].sort(
    (a, b) => a.durationMinutes - b.durationMinutes || a.actionId.localeCompare(b.actionId),
  );
  const slots = context.preferences.availableSlots.map((slot) => ({
    slot,
    cursor: minutesOf(slot.start),
  }));
  if (slots.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '请先设置可用的行动时段');
  }

  const templates: PlanTemplate[] = [];
  let slotIndex = 0;
  for (const action of sorted) {
    if (templates.length >= 5) break;
    for (let attempt = 0; attempt < slots.length; attempt += 1) {
      const index = (slotIndex + attempt) % slots.length;
      const allocation = slots[index];
      const slot = allocation.slot;
      if (allocation.cursor + action.durationMinutes > minutesOf(slot.end)) continue;
      const startTime = timeOf(allocation.cursor);
      templates.push({
        actionId: action.actionId,
        actionVersion: action.actionVersion,
        title: action.title,
        durationMinutes: action.durationMinutes,
        source: { ...action.source },
        reviewedAt: action.reviewedAt,
        weekdays: [...slot.weekdays].sort((a, b) => a - b),
        startTime,
        rationale: `${topic?.title ?? context.goal.goalCode}：${action.title}，时长 ${action.durationMinutes} 分钟，安排在可用时段 ${startTime}。`,
      });
      allocation.cursor += action.durationMinutes + 5;
      slotIndex = index + 1;
      break;
    }
  }

  if (templates.length < 3) {
    throw new DomainError('VALIDATION_ERROR', '可用时段不足以安排 3 个微行动，请增加时段或延长时间');
  }
  validatePlanTemplates(templates, content, context.preferences, context.goal.goalCode);
  return templates;
}

export const REASON_TEXT: Record<SkipReasonCode, string> = REASON_LABEL;

/** 0 → no data; 1–2 → observation only; ≥3 valid records → hypotheses. */
export function ruleBarrierAnalysis(stats: WeekStats): BarrierAnalysis {
  const questions: BarrierAnalysis['questions'] = [];
  if (stats.validRecordCount < 3) {
    if (stats.reasonCounts.length > 0) {
      questions.push({ id: 'q_main', text: '最近一次没完成时，最主要的原因是哪一个？' });
      questions.push({ id: 'q_plan', text: '如果把行动缩短或换到更晚，是否更容易执行？' });
    }
    return { source: 'rule_template', sampleCount: stats.validRecordCount, hypotheses: [], questions };
  }
  const hypotheses = stats.reasonCounts.slice(0, 2).map((reason, index) => ({
    id: `hyp_${index + 1}`,
    label: REASON_LABEL[reason.reasonCode],
    evidence: [`本周有 ${reason.count} 次跳过选择了这个原因。`],
    confidence: reason.count >= 5 ? ('high' as const) : ('medium' as const),
  }));
  if (hypotheses.length > 0) {
    questions.push({ id: 'q_confirm', text: `本周最影响执行的是「${hypotheses[0].label}」吗？` });
  } else {
    questions.push({ id: 'q_keep', text: '本周哪些时段最容易执行？可以把行动集中到这些时段。' });
  }
  return { source: 'rule_template', sampleCount: stats.validRecordCount, hypotheses, questions };
}

export function ruleWeeklyReview(stats: WeekStats): WeeklyReview {
  const rate = stats.completionRate === null ? '暂无完成率' : `${Math.round(stats.completionRate * 100)}%`;
  const evidence = [
    `到期行动 ${stats.dueCount} 个`,
    `完成 ${stats.completedCount} 个`,
    `完成率 ${rate}`,
    `有效记录 ${stats.validRecordCount} 条`,
  ];
  for (const reason of stats.reasonCounts) {
    evidence.push(`${REASON_LABEL[reason.reasonCode]} ${reason.count} 次`);
  }
  if (stats.dueCount === 0) {
    return { source: 'rule_template', narrative: '本周的行动还未到期。可以先回顾已经记录的情况。', evidence };
  }
  if (stats.validRecordCount < 3) {
    return {
      source: 'rule_template',
      narrative: `本周已记录 ${stats.validRecordCount} 条有效记录，样本较少，先只做观察，不下结论。`,
      evidence,
    };
  }
  const topReason = stats.reasonCounts[0];
  const suffix = topReason ? ` 跳过原因中「${REASON_LABEL[topReason.reasonCode]}」出现最多。` : '';
  return {
    source: 'rule_template',
    narrative: `本周到期 ${stats.dueCount} 个，完成 ${stats.completedCount} 个，完成率 ${rate}。${suffix}`,
    evidence,
  };
}

function shiftOption(
  plan: Plan,
  context: CommitContext,
  content: ContentLibrary,
  deltaMinutes: number,
  onlyIndex?: number,
): PlanTemplate[] | null {
  const shifted = plan.templates.map((template, index) =>
    onlyIndex !== undefined && index !== onlyIndex
      ? template
      : {
          ...template,
          startTime: timeOf(minutesOf(template.startTime) + deltaMinutes),
        },
  );
  if (shifted.some((template) => !fitsSlot(template, context.preferences))) return null;
  try {
    validatePlanTemplates(shifted, content, context.preferences, context.goal.goalCode);
    return shifted;
  } catch {
    return null;
  }
}

function reduceOption(plan: Plan, context: CommitContext, content: ContentLibrary): PlanTemplate[] | null {
  const candidate = [...plan.templates].sort((a, b) => b.weekdays.length - a.weekdays.length)[0];
  if (!candidate || candidate.weekdays.length <= 1) return null;
  const reduced = plan.templates.map((template) =>
    template.actionId === candidate.actionId
      ? { ...template, weekdays: template.weekdays.slice(0, -1) }
      : template,
  );
  try {
    validatePlanTemplates(reduced, content, context.preferences, context.goal.goalCode);
    return reduced;
  } catch {
    return null;
  }
}

function substituteOption(
  plan: Plan,
  context: CommitContext,
  content: ContentLibrary,
): PlanTemplate[] | null {
  const used = new Set(plan.templates.map((template) => template.actionId));
  for (const template of plan.templates) {
    const current = content.findApprovedAction(template.actionId, template.actionVersion);
    if (!current || current.equivalenceGroup === null) continue;
    const replacement = content
      .searchApprovedActions({
        topicCode: context.goal.goalCode,
        maxDurationMinutes: template.durationMinutes,
        equivalenceGroup: current.equivalenceGroup ?? undefined,
      })
      .find((action) => !used.has(action.actionId) && action.durationMinutes === template.durationMinutes);
    if (!replacement) continue;
    const replaced = plan.templates.map((item) =>
      item.actionId === template.actionId
        ? {
            ...item,
            actionId: replacement.actionId,
            actionVersion: replacement.actionVersion,
            title: replacement.title,
            durationMinutes: replacement.durationMinutes,
            source: { ...replacement.source },
            reviewedAt: replacement.reviewedAt,
          }
        : item,
    );
    try {
      validatePlanTemplates(replaced, content, context.preferences, context.goal.goalCode);
      return replaced;
    } catch {
      // Try the next template.
    }
  }
  return null;
}

/**
 * At least two candidates, each re-assessed with the server-side risk rules.
 * Risk labels from a model are ignored; this function reclassifies.
 */
export function ruleAdjustmentOptions(
  plan: Plan,
  context: CommitContext,
  content: ContentLibrary,
  barrierSummary: BarrierSummary[],
  feedback: import('../../reasons.ts').Signal[] = [],
): AdjustmentOption[] {
  const basis = barrierSummary.find((item) => item.confirmed);
  const latest = feedback[0];
  const preference = feedback.find(
    (item) => item.source === 'reject' || item.source === 'keep' || item.source === 'followup',
  );
  const scene = {
    skip: '跳过行动',
    confirm: '确认原因',
    correction: '纠正原因',
    keep: '保持原计划',
    reject: '拒绝方案',
    followup: '跟进提醒',
  };
  const evidence = latest
    ? '近 28 天，' + scene[latest.source] + '时反馈「' + latest.category + '」' + latest.count + ' 次'
    : basis
      ? '你提到「' + REASON_LABEL[basis.reasonCode] + '」'
      : '根据你的可用时间和每周安排';
  const raw: Array<{ label: string; rationale: string; templates: PlanTemplate[] }> = [];
  if (preference?.reason === 'too_many_changes') {
    for (const delta of [15, -15, 10, -10]) {
      for (let i = plan.templates.length - 1; i >= 0; i--) {
        const templates = shiftOption(plan, context, content, delta, i);
        if (!templates) continue;
        raw.push({
          label: '只调整「' + templates[i]!.title + '」',
          rationale:
            '近 28 天，你有 ' +
            preference.count +
            ' 次反馈「一次改动太多」。只把这一项从 ' +
            plan.templates[i]!.startTime +
            ' 移至 ' +
            templates[i]!.startTime +
            '，其余安排不变。',
          templates,
        });
        break;
      }
      if (raw.length === 2) break;
    }
  }
  for (const delta of [15, -15, 10, -10]) {
    if (raw.length >= 2) break;
    const templates = shiftOption(plan, context, content, delta);
    if (templates) {
      raw.push({
        label: delta > 0 ? `整体后移 ${delta} 分钟` : `整体提前 ${-delta} 分钟`,
        rationale: `${evidence}；在可用时段内错开原时间，保留行动和每周次数。`,
        templates,
      });
    }
  }
  // A second time shift is useful only if there is no other feasible alternative.
  const alternateShift = raw.splice(1, 1)[0];
  const reduced = reduceOption(plan, context, content);
  if (reduced && (preference?.reason !== 'keep_frequency' || (!alternateShift && !raw.length))) {
    raw.push({
      label: '每周少安排一次行动',
      rationale: `${evidence}；每周少安排一次「${reduced.find((t, i) => t.weekdays.length !== plan.templates[i]?.weekdays.length)?.title}」，减少时间投入。`,
      templates: reduced,
    });
  }
  const substituted = substituteOption(plan, context, content);
  if (substituted) {
    raw.push({
      label: '换成同等行动',
      rationale: `${evidence}；在审核等价组内同目标、同时长替换。`,
      templates: substituted,
    });
  }
  if (
    latest &&
    (latest.reason === 'too_demanding' || ['精力不足', '频率不合适', '难度过高'].includes(latest.category))
  ) {
    raw.sort((a, b) => Number(b.templates === reduced) - Number(a.templates === reduced));
  } else if (preference?.reason === 'wrong_action') {
    raw.sort((a, b) => Number(b.templates === substituted) - Number(a.templates === substituted));
  }
  if (raw.length < 2 && alternateShift) raw.push(alternateShift);
  if (raw.length < 2) {
    raw.push({
      label: '保持当前安排',
      rationale: '先不改变计划，继续观察一周记录。',
      templates: plan.templates,
    });
  }

  const seen = new Set<string>();
  const options: AdjustmentOption[] = [];
  for (const item of raw) {
    const key = JSON.stringify(item.templates);
    if (seen.has(key)) continue;
    seen.add(key);
    const assessment = assessPlanChange(
      plan.templates,
      item.templates,
      context.autonomy,
      context.preferences,
      content,
    );
    options.push({
      id: `opt_${options.length + 1}`,
      label: item.label,
      rationale: item.rationale,
      risk: assessment.risk,
      templates: item.templates,
    });
    if (options.length >= 3) break;
  }
  return options;
}
