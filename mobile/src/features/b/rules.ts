/**
 * B 的纯规则与校验函数（不依赖 React Native / 网络）。
 *
 * 只做界面侧的即时校验与状态判定；服务端门禁（内容审核、版本、预算、风险、授权）
 * 不能被页面确认绕过，最终以服务端结果为准（分工说明 B1/B4、D5/D6）。
 */
import type { AvailableSlot, AutonomyLevel, QuietHours } from '@wellloop/contracts/types';
import type { AutonomyView, ReviewView } from './viewmodels';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function toMinutes(time: string): number | null {
  if (!TIME_RE.test(time)) return null;
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** 时段合法性：非空、星期 1–7、start<end；跨日拆成两条。 */
export function validateSlots(slots: AvailableSlot[]): string | null {
  if (!Array.isArray(slots) || slots.length === 0) return '至少添加一个可用时段';
  const sorted: string[] = [];
  for (const slot of slots) {
    const start = toMinutes(slot.start);
    const end = toMinutes(slot.end);
    if (start === null || end === null) return '时段格式须为 HH:mm';
    if (start >= end) return '同一时段结束时间须晚于开始时间（跨日请拆成两条）';
    if (!Array.isArray(slot.weekdays) || !slot.weekdays.length || slot.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
      return '星期须为 1（周一）到 7（周日）';
    }
    if (new Set(slot.weekdays).size !== slot.weekdays.length) return "星期不能重复";
    sorted.push(`${slot.start}-${slot.end}:${[...slot.weekdays].sort().join(',')}`);
  }
  // 同星期时段不得重叠。
  for (let day = 1; day <= 7; day += 1) {
    const ranges = slots
      .filter((slot) => slot.weekdays.includes(day))
      .map((slot) => [toMinutes(slot.start) as number, toMinutes(slot.end) as number])
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < ranges.length; i += 1) {
      if (ranges[i][0] < ranges[i - 1][1]) return '同一天的可用时段不能重叠';
    }
  }
  if (new Set(sorted).size !== sorted.length) return '存在重复时段';
  return null;
}

export function validateQuietHours(quietHours: QuietHours | null): string | null {
  if (!quietHours) return null;
  const start = toMinutes(quietHours.start);
  const end = toMinutes(quietHours.end);
  if (start === null || end === null) return '免打扰时间格式须为 HH:mm';
  if (start === end) return '免打扰开始与结束时间不能相同；关闭请留空';
  return null;
}

/** 时区校验：使用 Intl 检测 IANA 名称。 */
export function validateTimezone(timezone: string): string | null {
  if (!timezone || timezone.trim() === '') return '请选择时区';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return null;
  } catch {
    return '时区无效，请使用 IANA 名称（如 Asia/Shanghai）';
  }
}

export interface PreferencesDraft {
  timezone: string;
  availableSlots: AvailableSlot[];
  reminderLimit: number;
  quietHours: QuietHours | null;
}

/** 返回字段级错误，校验失败时页面保留全部输入。 */
export function validatePreferencesDraft(draft: PreferencesDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  const timezoneError = validateTimezone(draft.timezone);
  if (timezoneError) errors.timezone = timezoneError;
  const slotsError = validateSlots(draft.availableSlots);
  if (slotsError) errors.availableSlots = slotsError;
  const quietError = validateQuietHours(draft.quietHours);
  if (quietError) errors.quietHours = quietError;
  if (!Number.isInteger(draft.reminderLimit) || draft.reminderLimit < 0 || draft.reminderLimit > 10) {
    errors.reminderLimit = '提醒上限须为 0 到 10 的整数';
  }
  return errors;
}

export function toPreferencesUpdate(
  draft: PreferencesDraft,
  baseRevision: number,
) {
  return {
    timezone: draft.timezone,
    availableSlots: draft.availableSlots,
    reminderLimit: draft.reminderLimit,
    quietHours: draft.quietHours,
    baseRevision,
  };
}

/**
 * 样本门槛：0 条无数据；1–2 条只展示观察；≥3 条不同实例的有效记录
 * 才允许展示“可纠正的障碍假设”与确认/纠正入口（分工说明 B3）。
 */
export type SampleTier = 'none' | 'observation' | 'analysis';
export function sampleTier(validRecordCount: number): SampleTier {
  if (!Number.isSafeInteger(validRecordCount) || validRecordCount <= 0) return 'none';
  if (validRecordCount < 3) return 'observation';
  return 'analysis';
}

/** 只有 source=agent 的叙述属于可纠正解释；raw_stats 仅用于降级。 */
export function hasCorrectableHypothesis(review: ReviewView): boolean {
  return (
    sampleTier(review.stats.validRecordCount) === 'analysis' &&
    !review.confirmedSummary &&
    review.narrative.some(
      (segment) =>
        segment.kind === 'barrier_hypothesis' &&
        (segment.source === 'agent' || segment.source === 'rule_template'),
    )
  );
}

/**
 * 自主权级别决定单项权限的上限，单项开关只能在此上限内收窄（分工说明 B4/D6）。
 * - conservative：默认保守，不自动维护，三项均关闭。
 * - balanced：允许时段内平移与提醒冲突修正。
 * - active：额外允许审核等价组内同目标、同时长替换。
 * 单项开关不能突破所属级别上限，页面确认也不能绕过服务端授权检查。
 */
const autonomyCeiling: Record<
  AutonomyLevel,
  Pick<AutonomyView, 'allowTimeShift' | 'allowReminderFix' | 'allowEquivalentSwap'>
> = {
  conservative: {
    allowTimeShift: false,
    allowReminderFix: false,
    allowEquivalentSwap: false,
  },
  balanced: {
    allowTimeShift: true,
    allowReminderFix: true,
    allowEquivalentSwap: false,
  },
  active: {
    allowTimeShift: true,
    allowReminderFix: true,
    allowEquivalentSwap: true,
  },
};

export function canEnableAutonomySwitch(
  level: AutonomyLevel,
  key: keyof Pick<AutonomyView, 'allowTimeShift' | 'allowReminderFix' | 'allowEquivalentSwap'>,
): boolean {
  return autonomyCeiling[level][key];
}

/** 切换级别时把单项权限收敛到新级别的上限内，禁止越权放大。 */
export function applyAutonomyLevel(current: AutonomyView, level: AutonomyLevel): AutonomyView {
  const ceiling = autonomyCeiling[level];
  return {
    level,
    allowTimeShift: current.allowTimeShift && ceiling.allowTimeShift,
    allowReminderFix: current.allowReminderFix && ceiling.allowReminderFix,
    allowEquivalentSwap: current.allowEquivalentSwap && ceiling.allowEquivalentSwap,
    revision: current.revision,
  };
}

/** 撤销期限以服务端计算值为准；客户端只做展示，不据此决定是否可撤销。 */
export function formatUndoDeadline(deadlineIso: string, serverTimeIso: string): string {
  const deadline = new Date(deadlineIso).getTime();
  const now = new Date(serverTimeIso).getTime();
  if (Number.isNaN(deadline) || Number.isNaN(now)) return '撤销期限以服务端为准';
  const diff = deadline - now;
  if (diff <= 0) return '撤销窗口已关闭';
  const hours = Math.floor(diff / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  return `可撤销，剩余约 ${hours} 小时 ${minutes} 分钟（以服务端时间为准）`;
}

/** completionRate 为 0–1 数值；百分比由前端格式化，零分母显示暂无统计。 */
export function formatCompletionRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '暂无统计（无已到期实例）';
  return `${Math.round(rate * 100)}%（已到期完成的比例）`;
}

export function minutesLabel(minutes: number): string {
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
    : `${minutes} 分钟`;
}

/** 校验草案模板满足 3–7 个不同 actionId（界面提示，最终由服务端门禁）。 */
export function draftTemplateWarning(actionIds: string[]): string | null {
  if (actionIds.some(id => !id?.trim())) return '行动编号不能为空';
  const unique = new Set(actionIds);
  if (unique.size < 3 || unique.size > 7) return '草案须包含 3 到 7 个不同行动';
  if (unique.size !== actionIds.length) return '草案包含重复行动';
  return null;
}

export function draftBlock(status: string, source: string, ids: string[]) {
  if (status !== 'ready') return '草案已失效或已提交，请刷新计划。';
  if (!['agent', 'rule_template'].includes(source)) return '此来源仅供参考，不能确认。';
  return draftTemplateWarning(ids);
}

// 演示中只编辑时段与时长，不推断服务端风险或授权。
export function previewSchedule(time: string, minutes: string): string | null {
  const start = toMinutes(time);
  if (start === null || !/^[1-9]\d*$/.test(minutes) || start + Number(minutes) > 1440) return null;
  return time + ' · ' + minutes + ' 分钟';
}

export function hasChoices(options: {id: string}[]) {
  return options.length >= 2 && options.every(o => o.id.trim()) &&
    new Set(options.map(o => o.id)).size === options.length;
}
