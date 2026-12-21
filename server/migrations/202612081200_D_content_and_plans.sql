-- D-owned content, drafts, plans and audit tables.
-- The migration runner is established by C01; this file must not be edited
-- after it has been executed. SQLite dialect.

CREATE TABLE IF NOT EXISTS d_content_topic (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS d_action_version (
  action_id TEXT NOT NULL,
  action_version INTEGER NOT NULL,
  topic_code TEXT NOT NULL,
  title TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  conditions_json TEXT NOT NULL,
  source_title TEXT NOT NULL,
  source_url TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK (review_status IN ('draft', 'approved', 'retired')),
  reviewed_at TEXT NOT NULL,
  effective_at TEXT NOT NULL,
  equivalence_group TEXT,
  PRIMARY KEY (action_id, action_version)
);

CREATE INDEX IF NOT EXISTS d_action_version_topic
  ON d_action_version (topic_code, review_status, effective_at);

CREATE TABLE IF NOT EXISTS d_health_content (
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  topic_code TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source_title TEXT NOT NULL,
  source_url TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK (review_status IN ('draft', 'approved', 'retired')),
  PRIMARY KEY (id, version)
);

CREATE INDEX IF NOT EXISTS d_health_content_topic
  ON d_health_content (topic_code, review_status);

CREATE TABLE IF NOT EXISTS d_plan_draft (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ready', 'committed', 'stale', 'expired')),
  source TEXT NOT NULL CHECK (source IN ('agent', 'rule_template', 'raw_stats')),
  goal_id TEXT NOT NULL,
  goal_revision INTEGER NOT NULL,
  preferences_revision INTEGER NOT NULL,
  evidence_revision INTEGER NOT NULL,
  base_plan_version INTEGER NOT NULL,
  data_generation INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  templates_json TEXT NOT NULL,
  committed_plan_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS d_plan_draft_user
  ON d_plan_draft (user_id, expires_at);

CREATE TABLE IF NOT EXISTS d_plan (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'paused')),
  goal_id TEXT NOT NULL,
  timezone TEXT NOT NULL,
  templates_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id, version)
);

CREATE INDEX IF NOT EXISTS d_plan_user
  ON d_plan (user_id, id, version);

CREATE TABLE IF NOT EXISTS d_plan_request (
  user_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('commit_plan', 'decide_plan', 'change_plan', 'undo_plan')),
  payload_hash TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, request_id)
);

CREATE TABLE IF NOT EXISTS d_plan_decision (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL,
  decision TEXT NOT NULL CHECK (
    decision IN ('accept', 'modify', 'reject', 'keep', 'pause', 'resume', 'undo')
  ),
  reason TEXT,
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS d_plan_decision_plan
  ON d_plan_decision (user_id, plan_id, at);

CREATE TABLE IF NOT EXISTS d_plan_audit (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  plan_id TEXT,
  plan_version INTEGER,
  detail_json TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS d_plan_audit_user
  ON d_plan_audit (user_id, at);

CREATE TABLE IF NOT EXISTS d_plan_change (
  user_id TEXT NOT NULL,
  change_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('low', 'medium', 'high', 'unknown')),
  undo_deadline TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  PRIMARY KEY (user_id, change_id)
);

CREATE INDEX IF NOT EXISTS d_plan_change_plan
  ON d_plan_change (user_id, plan_id, plan_version);

CREATE TABLE IF NOT EXISTS d_plan_undo_window (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  change_id TEXT NOT NULL,
  before_version INTEGER NOT NULL,
  after_version INTEGER NOT NULL,
  deadline TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'undone')),
  PRIMARY KEY (user_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS d_plan_undo_one_open
  ON d_plan_undo_window (user_id, plan_id)
  WHERE status = 'open';
