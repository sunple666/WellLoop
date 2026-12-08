import type { ActionVersion, HealthContent, Topic } from '@wellloop/contracts/types';

const SOURCE = {
  title: 'WHO Guidelines on Physical Activity and Sedentary Behaviour',
  url: 'https://www.who.int/publications/i/item/9789240015128',
};

const REVIEWED_AT = '2026-12-01T00:00:00.000Z';
const EFFECTIVE_AT = '2026-12-01T00:00:00.000Z';

export const SEED_TOPICS: Topic[] = [
  { code: 'reduce_sedentary', title: '减少久坐' },
  { code: 'regular_breaks', title: '规律休息' },
  { code: 'bedtime_prep', title: '睡前准备' },
];

function action(
  actionId: string,
  topicCode: string,
  title: string,
  durationMinutes: number,
  conditions: string[],
  equivalenceGroup: string,
): ActionVersion {
  return {
    actionId,
    actionVersion: 1,
    topicCode,
    title,
    durationMinutes,
    conditions,
    source: SOURCE,
    reviewStatus: 'approved',
    reviewedAt: REVIEWED_AT,
    effectiveAt: EFFECTIVE_AT,
    equivalenceGroup,
  };
}

export const SEED_ACTIONS: ActionVersion[] = [
  action('stand_desk_2m', 'reduce_sedentary', '桌边站立一会儿', 2, ['桌面', '课间'], 'sedentary_2m'),
  action('walk_hall_5m', 'reduce_sedentary', '午后走一小圈', 5, ['午休', '通勤'], 'sedentary_5m'),
  action('shoulder_2m', 'reduce_sedentary', '轻柔活动肩颈', 2, ['桌面', '睡前'], 'sedentary_2m'),
  action('stretch_3m', 'reduce_sedentary', '起身做三次伸展', 3, ['桌面', '课间'], 'sedentary_3m'),
  action('eye_break_1m', 'regular_breaks', '看向远处放松眼睛', 1, ['桌面', '课间'], 'break_1m'),
  action('water_break_2m', 'regular_breaks', '起身接一杯水', 2, ['桌面', '课间'], 'break_2m'),
  action('breath_3m', 'regular_breaks', '做三次缓慢深呼吸', 3, ['桌面', '通勤'], 'break_3m'),
  action('walk_break_5m', 'regular_breaks', '离开座位走五分钟', 5, ['午休', '课间'], 'break_5m'),
  action('screen_off_2m', 'bedtime_prep', '睡前两分钟放下屏幕', 2, ['睡前'], 'bedtime_2m'),
  action('shoulder_bed_3m', 'bedtime_prep', '睡前轻柔活动肩颈', 3, ['睡前'], 'bedtime_3m'),
  action('breath_bed_5m', 'bedtime_prep', '睡前做五分钟慢呼吸', 5, ['睡前'], 'bedtime_5m'),
  action('tidy_bed_3m', 'bedtime_prep', '整理床铺和桌面', 3, ['睡前'], 'bedtime_3m'),
];

export const SEED_HEALTH_CONTENT: HealthContent[] = [
  {
    id: 'hc_sedentary',
    version: 1,
    topicCode: 'reduce_sedentary',
    title: '久坐与短时活动',
    body: '减少连续久坐，间隔起身活动。具体行动以审核行动库为准，本内容不构成诊断或治疗建议。',
    source: SOURCE,
    reviewedAt: REVIEWED_AT,
    reviewStatus: 'approved',
  },
  {
    id: 'hc_breaks',
    version: 1,
    topicCode: 'regular_breaks',
    title: '把休息放进日常',
    body: '在课间、午休或工作间隙安排短时休息，优先选择可以立即开始的小动作。',
    source: SOURCE,
    reviewedAt: REVIEWED_AT,
    reviewStatus: 'approved',
  },
  {
    id: 'hc_bedtime',
    version: 1,
    topicCode: 'bedtime_prep',
    title: '睡前准备',
    body: '睡前减少屏幕刺激并安排固定的小仪式。若存在持续睡眠问题，请咨询专业人员。',
    source: SOURCE,
    reviewedAt: REVIEWED_AT,
    reviewStatus: 'approved',
  },
];
