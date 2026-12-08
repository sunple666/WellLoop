import type {
  AutonomyPolicy,
  PlanTemplate,
  PreferencesView,
  RiskLevel,
} from '@wellloop/contracts/types';
import type { ContentLibrary } from '../content.ts';

export type ChangeOperation =
  | 'time_shift'
  | 'equivalent_substitution'
  | 'reminder_conflict_fix'
  | 'material_change'
  | 'unknown';

export interface RiskAssessment {
  operation: ChangeOperation;
  risk: RiskLevel;
  autoAllowed: boolean;
  reasons: string[];
}

const SAME = (a: PlanTemplate[], b: PlanTemplate[]) =>
  a.length === b.length &&
  a.every((t) =>
    b.some(
      (u) =>
        u.actionId === t.actionId &&
        u.actionVersion === t.actionVersion &&
        u.startTime === t.startTime &&
        u.durationMinutes === t.durationMinutes &&
        u.weekdays.join(',') === t.weekdays.join(','),
    ),
  );

function weeklyInstances(templates: PlanTemplate[]): number {
  return templates.reduce((sum, t) => sum + t.weekdays.length, 0);
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function withinSlot(template: PlanTemplate, preferences: PreferencesView): boolean {
  const start = minutesOf(template.startTime);
  const end = start + template.durationMinutes;
  return preferences.availableSlots.some(
    (slot) =>
      template.weekdays.every((day) => slot.weekdays.includes(day)) &&
      start >= minutesOf(slot.start) &&
      end <= minutesOf(slot.end),
  );
}

function hasOverlap(templates: PlanTemplate[]): boolean {
  for (let i = 0; i < templates.length; i += 1) {
    for (let j = i + 1; j < templates.length; j += 1) {
      const a = templates[i];
      const b = templates[j];
      if (!a.weekdays.some((day) => b.weekdays.includes(day))) continue;
      const aStart = minutesOf(a.startTime);
      const bStart = minutesOf(b.startTime);
      if (aStart < bStart + b.durationMinutes && bStart < aStart + a.durationMinutes) return true;
    }
  }
  return false;
}

/** Only low-risk, policy-approved changes can bypass explicit confirmation. */
export function assessPlanChange(
  before: PlanTemplate[],
  after: PlanTemplate[],
  policy: AutonomyPolicy,
  preferences: PreferencesView,
  content: ContentLibrary,
): RiskAssessment {
  if (SAME(before, after)) {
    return { operation: 'unknown', risk: 'low', autoAllowed: false, reasons: ['没有可应用的变更'] };
  }
  if (weeklyInstances(before) !== weeklyInstances(after)) {
    return {
      operation: 'material_change',
      risk: 'high',
      autoAllowed: false,
      reasons: ['每周行动次数改变'],
    };
  }
  if (after.some((t) => !withinSlot(t, preferences))) {
    return {
      operation: 'material_change',
      risk: 'high',
      autoAllowed: false,
      reasons: ['新时间超出用户可用时段'],
    };
  }

  const byActionBefore = new Map(before.map((t) => [t.actionId, t]));
  const byActionAfter = new Map(after.map((t) => [t.actionId, t]));
  const sameActions =
    before.length === after.length && before.every((t) => byActionAfter.has(t.actionId));

  if (sameActions) {
    const onlyStartChanged = before.every((t) => {
      const u = byActionAfter.get(t.actionId)!;
      return (
        u.actionVersion === t.actionVersion &&
        u.durationMinutes === t.durationMinutes &&
        u.weekdays.join(',') === t.weekdays.join(',')
      );
    });
    if (onlyStartChanged) {
      if (hasOverlap(after)) {
        return {
          operation: 'reminder_conflict_fix',
          risk: 'medium',
          autoAllowed: false,
          reasons: ['调整后行动仍然重叠'],
        };
      }
      return {
        operation: 'time_shift',
        risk: 'low',
        autoAllowed: policy.allowTimeShift,
        reasons: ['只移动时间，不改变行动和频率'],
      };
    }
  }

  // One-for-one equivalent substitution at the same schedule.
  const removed = before.filter((t) => !byActionAfter.has(t.actionId));
  const added = after.filter((t) => !byActionBefore.has(t.actionId));
  if (
    removed.length > 0 &&
    removed.length === added.length &&
    before.length === after.length
  ) {
    const matched = removed.every((oldTemplate) => {
      const replacement = added.find(
        (candidate) =>
          candidate.startTime === oldTemplate.startTime &&
          candidate.durationMinutes === oldTemplate.durationMinutes &&
          candidate.weekdays.join(',') === oldTemplate.weekdays.join(','),
      );
      if (!replacement) return false;
      const oldAction = content.findApprovedAction(oldTemplate.actionId, oldTemplate.actionVersion);
      const newAction = content.findApprovedAction(replacement.actionId, replacement.actionVersion);
      return (
        oldAction !== undefined &&
        newAction !== undefined &&
        oldAction.equivalenceGroup !== null &&
        oldAction.equivalenceGroup === newAction.equivalenceGroup
      );
    });
    if (matched) {
      return {
        operation: 'equivalent_substitution',
        risk: policy.allowEquivalentSubstitution ? 'low' : 'medium',
        autoAllowed: policy.allowEquivalentSubstitution,
        reasons: ['同等时长、同等类型的行动替换'],
      };
    }
  }

  return {
    operation: 'material_change',
    risk: 'high',
    autoAllowed: false,
    reasons: ['改变行动结构、频率或可用时段'],
  };
}
