// 审核内容与行动引用。字段定义来自 docs/api-contract.md 第 2 节。
export type OutputSource = 'agent' | 'rule_template' | 'raw_stats';

export interface ContentSource {
  title: string;
  url: string;
}

/** 已审核行动的可执行引用；计划保存所用版本 */
export interface ActionRef {
  actionId: string;
  actionVersion: string;
  title: string;
  /** 正整数分钟 */
  durationMinutes: number;
  source: ContentSource;
  reviewedAt: string;
}

/** 一般健康信息的审核正文，与可执行 ActionRef 分开维护。body 为纯文本 */
export interface HealthContent {
  id: string;
  version: string;
  topicCode: string;
  title: string;
  body: string;
  source: ContentSource;
  reviewedAt: string;
}

export interface ContentTopic {
  code: string;
  title: string;
}
