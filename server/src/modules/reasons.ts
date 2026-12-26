import type { DatabaseSync } from 'node:sqlite';
import {
  topics,
  suggestTopic,
  keepReasons,
  rejectReasons,
  type DecisionReason,
  type ReasonTopic,
} from '@wellloop/contracts/types';
import { ApiError } from '../lib/errors.ts';

export type Source = 'skip' | 'reject' | 'keep' | 'correction' | 'confirm' | 'followup';
export type Signal = { source: Source; reason: DecisionReason; category: string; count: number };

export function otherDetail(body: Record<string, unknown>) {
  if (body.reasonCode !== 'other') return {};
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (
    !note ||
    note.length > 120 ||
    (body.topic !== undefined && !topics.includes(body.topic as ReasonTopic))
  ) {
    throw new ApiError(400, 'VALIDATION_ERROR', '请填写具体原因（1–120 字）并选择有效分类');
  }
  return { note, topic: (body.topic as ReasonTopic | undefined) ?? suggestTopic(note) };
}

export const reasonLabels: Record<DecisionReason, string> = {
  ...keepReasons,
  ...rejectReasons,
  time_conflict: '时间冲突',
  too_tired: '精力不足',
  forgot: '忘记或提醒不足',
  unsuitable: '安排不合适',
};

export function saveReason(
  db: DatabaseSync,
  userId: string,
  generation: number,
  goalId: string,
  source: Source,
  code: DecisionReason,
  now: number,
  note?: string,
  topic?: ReasonTopic,
) {
  const category =
    topic ??
    (source === 'correction' && note && suggestTopic(note) !== '其他情况'
      ? suggestTopic(note)
      : reasonLabels[code]);
  db.prepare(
    `INSERT INTO d_reason_feedback
    (user_id,data_generation,goal_id,source,reason,category,note,created_at) VALUES (?,?,?,?,?,?,?,?)`,
  ).run(userId, generation, goalId, source, code, category, code === 'other' ? (note ?? null) : null, now);
}

export function recentReasons(
  db: DatabaseSync,
  userId: string,
  generation: number,
  goalId: string,
  now: number,
): Signal[] {
  return db
    .prepare(
      `SELECT source,reason,category,count(*) AS count FROM d_reason_feedback
    WHERE user_id=? AND data_generation=? AND goal_id=? AND created_at BETWEEN ? AND ?
    GROUP BY source,reason,category ORDER BY max(id) DESC`,
    )
    .all(userId, generation, goalId, now - 28 * 86400000, now) as Signal[];
}
