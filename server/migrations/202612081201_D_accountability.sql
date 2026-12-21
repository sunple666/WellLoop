-- D-owned accountability events. SQLite dialect.

CREATE TABLE IF NOT EXISTS d_accountability_counters (
  user_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  skip_streak INTEGER NOT NULL DEFAULT 0,
  reject_streak INTEGER NOT NULL DEFAULT 0,
  last_activity_at TEXT,
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  paused_at TEXT,
  PRIMARY KEY (user_id, goal_id)
);

CREATE TABLE IF NOT EXISTS d_accountability_event (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  triggers_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'deferred', 'resolved')),
  created_at TEXT NOT NULL,
  deferred_until TEXT,
  prompted_at TEXT,
  resolution TEXT CHECK (resolution IN ('adjust', 'pause', 'keep') OR resolution IS NULL),
  reason TEXT
);

CREATE INDEX IF NOT EXISTS d_accountability_event_user
  ON d_accountability_event (user_id, status, created_at);

CREATE TABLE IF NOT EXISTS d_accountability_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('shown', 'deferred', 'dismissed', 'resolved')),
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS d_accountability_feedback_event
  ON d_accountability_feedback (user_id, event_id, at);

CREATE TABLE IF NOT EXISTS d_accountability_operation (
  user_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  processed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, operation_id)
);
