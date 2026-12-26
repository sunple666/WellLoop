export const topics = [
  '时间冲突',
  '精力不足',
  '忘记或提醒不足',
  '难度过高',
  '频率不合适',
  '环境限制',
  '临时情况',
  '个人偏好',
  '其他情况',
] as const;
export type ReasonTopic = (typeof topics)[number];
export interface ReasonDetail {
  note?: string;
  topic?: ReasonTopic;
}

export function suggestTopic(note: string): ReasonTopic {
  if (/频率|太频繁|次数|太密/.test(note)) return '频率不合适';
  if (/疲|累|困|精力|睡眠|不舒服/.test(note)) return '精力不足';
  if (/提醒|忘|记不住/.test(note)) return '忘记或提醒不足';
  if (/难|强度|做不到/.test(note)) return '难度过高';
  if (/临时|突发|出差|有事/.test(note)) return '临时情况';
  if (/时间|冲突|加班|上课|工作|开会|日程|忙/.test(note)) return '时间冲突';
  if (/环境|场地|空间|天气|下雨|地点|设备/.test(note)) return '环境限制';
  if (/偏好|喜欢|想换/.test(note)) return '个人偏好';
  return '其他情况';
}
