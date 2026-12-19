import type { DatabaseSync } from 'node:sqlite';
import type { ActionVersion, HealthContent, Topic } from '@wellloop/contracts/types';
import { ContentLibrary } from '../content.ts';
import { SEED_ACTIONS, SEED_HEALTH_CONTENT, SEED_TOPICS } from '../seed.ts';
import { systemClock, type Clock } from '../time.ts';

type Row = Record<string, unknown>;

/** Idempotent fixed-version seed into D-owned content tables. */
export function seedContentDatabase(db: DatabaseSync): void {
  const topic = db.prepare('INSERT OR IGNORE INTO d_content_topic (code, title) VALUES (?, ?)');
  const action = db.prepare(
    `INSERT OR IGNORE INTO d_action_version
      (action_id, action_version, topic_code, title, duration_minutes, conditions_json,
       source_title, source_url, review_status, reviewed_at, effective_at, equivalence_group)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const health = db.prepare(
    `INSERT OR IGNORE INTO d_health_content
      (id, version, topic_code, title, body, source_title, source_url, reviewed_at, review_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  for (const item of SEED_TOPICS) {
    topic.run(item.code, item.title);
  }
  for (const item of SEED_ACTIONS) {
    action.run(
      item.actionId,
      item.actionVersion,
      item.topicCode,
      item.title,
      item.durationMinutes,
      JSON.stringify(item.conditions),
      item.source.title,
      item.source.url,
      item.reviewStatus,
      item.reviewedAt,
      item.effectiveAt,
      item.equivalenceGroup,
    );
  }
  for (const item of SEED_HEALTH_CONTENT) {
    health.run(
      item.id,
      item.version,
      item.topicCode,
      item.title,
      item.body,
      item.source.title,
      item.source.url,
      item.reviewedAt,
      item.reviewStatus,
    );
  }
}

export function loadContentLibraryFromDb(
  db: DatabaseSync,
  clock: Clock = systemClock,
): ContentLibrary {
  const library = new ContentLibrary(clock);
  const topics = db
    .prepare('SELECT code, title FROM d_content_topic ORDER BY code')
    .all() as Row[];
  library.seedTopics(
    topics.map((row) => ({ code: String(row.code), title: String(row.title) }) satisfies Topic),
  );

  const actions = db
    .prepare(
      `SELECT action_id, action_version, topic_code, title, duration_minutes, conditions_json,
              source_title, source_url, review_status, reviewed_at, effective_at, equivalence_group
       FROM d_action_version ORDER BY action_id, action_version`,
    )
    .all() as Row[];
  library.seedActions(
    actions.map(
      (row): ActionVersion => ({
        actionId: String(row.action_id),
        actionVersion: Number(row.action_version),
        topicCode: String(row.topic_code),
        title: String(row.title),
        durationMinutes: Number(row.duration_minutes),
        conditions: JSON.parse(String(row.conditions_json)) as string[],
        source: { title: String(row.source_title), url: String(row.source_url) },
        reviewStatus: row.review_status as ActionVersion['reviewStatus'],
        reviewedAt: String(row.reviewed_at),
        effectiveAt: String(row.effective_at),
        equivalenceGroup: row.equivalence_group === null ? null : String(row.equivalence_group),
      }),
    ),
  );

  const health = db
    .prepare(
      `SELECT id, version, topic_code, title, body, source_title, source_url, reviewed_at, review_status
       FROM d_health_content ORDER BY id, version`,
    )
    .all() as Row[];
  library.seedHealthContent(
    health.map(
      (row): HealthContent => ({
        id: String(row.id),
        version: Number(row.version),
        topicCode: String(row.topic_code),
        title: String(row.title),
        body: String(row.body),
        source: { title: String(row.source_title), url: String(row.source_url) },
        reviewedAt: String(row.reviewed_at),
        reviewStatus: row.review_status as HealthContent['reviewStatus'],
      }),
    ),
  );
  return library;
}

/** Matches ContentLibrary.listTopics: approved effective action or approved health content. */
export function isApprovedGoalCode(
  db: DatabaseSync,
  goalCode: string,
  nowMs: number = Date.now(),
): boolean {
  if (!goalCode.trim()) return false;
  const nowIso = new Date(nowMs).toISOString();
  const row = db
    .prepare(
      `SELECT 1 FROM d_content_topic t
       WHERE t.code = ?
         AND (
           EXISTS (
             SELECT 1 FROM d_action_version a
             WHERE a.topic_code = t.code
               AND a.review_status = 'approved'
               AND a.effective_at <= ?
           )
           OR EXISTS (
             SELECT 1 FROM d_health_content h
             WHERE h.topic_code = t.code
               AND h.review_status = 'approved'
           )
         )
       LIMIT 1`,
    )
    .get(goalCode, nowIso);
  return Boolean(row);
}
