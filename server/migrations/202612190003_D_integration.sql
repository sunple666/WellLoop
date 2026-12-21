-- D integration tables for C adapters: autonomy, postpone overrides, feedback projection.

CREATE TABLE IF NOT EXISTS d_autonomy (
  user_id TEXT PRIMARY KEY,
  level TEXT NOT NULL DEFAULT 'conservative'
    CHECK (level IN ('conservative', 'balanced', 'active')),
  allow_time_shift INTEGER NOT NULL DEFAULT 0 CHECK (allow_time_shift IN (0, 1)),
  allow_reminder_conflict_fix INTEGER NOT NULL DEFAULT 0 CHECK (allow_reminder_conflict_fix IN (0, 1)),
  allow_equivalent_substitution INTEGER NOT NULL DEFAULT 0 CHECK (allow_equivalent_substitution IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS d_instance_override (
  user_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  due_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, instance_id)
);

CREATE TABLE IF NOT EXISTS d_feedback_revision (
  user_id TEXT NOT NULL,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, data_generation)
);

CREATE TABLE IF NOT EXISTS d_feedback_presentation (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  shown_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS d_feedback_presentation_user
  ON d_feedback_presentation (user_id, data_generation, shown_at);

CREATE TABLE IF NOT EXISTS d_feedback_response (
  id TEXT PRIMARY KEY,
  presentation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('deferred', 'dismissed', 'reminders_disabled', 'accepted', 'undone')),
  occurred_at TEXT NOT NULL,
  related_acceptance_id TEXT
);

CREATE INDEX IF NOT EXISTS d_feedback_response_presentation
  ON d_feedback_response (presentation_id);

CREATE TABLE IF NOT EXISTS d_feedback_followup (
  presentation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  acceptance_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  PRIMARY KEY (presentation_id, acceptance_id, instance_id)
);
