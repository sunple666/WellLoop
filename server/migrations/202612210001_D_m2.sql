-- D M2 tables: autonomy revision, barrier analyses/summary, adjustment options,
-- event presentation mapping and change metadata.

ALTER TABLE d_autonomy ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;

ALTER TABLE d_plan_change ADD COLUMN source TEXT NOT NULL DEFAULT 'rule_template';
ALTER TABLE d_plan_change ADD COLUMN reason TEXT NOT NULL DEFAULT '';
ALTER TABLE d_plan_change ADD COLUMN created_at TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS d_barrier_analysis (
  analysis_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  goal_id TEXT NOT NULL,
  week_start TEXT NOT NULL,
  evidence_revision INTEGER NOT NULL CHECK (evidence_revision >= 0),
  source TEXT NOT NULL CHECK (source IN ('agent', 'rule_template', 'raw_stats')),
  sample_count INTEGER NOT NULL CHECK (sample_count >= 0),
  hypotheses_json TEXT NOT NULL CHECK (json_valid(hypotheses_json)),
  questions_json TEXT NOT NULL CHECK (json_valid(questions_json)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS d_barrier_analysis_user
  ON d_barrier_analysis (user_id, created_at);

CREATE TABLE IF NOT EXISTS d_barrier_summary (
  user_id TEXT NOT NULL,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  goal_id TEXT NOT NULL,
  analysis_id TEXT NOT NULL,
  reason_code TEXT,
  note TEXT,
  is_correction INTEGER NOT NULL DEFAULT 0 CHECK (is_correction IN (0, 1)),
  confirmed_at TEXT NOT NULL,
  evidence_revision INTEGER NOT NULL CHECK (evidence_revision >= 0),
  PRIMARY KEY (user_id, data_generation, goal_id)
);

CREATE TABLE IF NOT EXISTS d_adjustment_option (
  option_id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  evidence_revision INTEGER NOT NULL CHECK (evidence_revision >= 0),
  goal_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL,
  label TEXT NOT NULL,
  rationale TEXT NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('low', 'medium', 'high', 'unknown')),
  templates_json TEXT NOT NULL CHECK (json_valid(templates_json)),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS d_adjustment_option_user
  ON d_adjustment_option (user_id, expires_at);

CREATE TABLE IF NOT EXISTS d_event_presentation (
  event_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  presentation_id TEXT NOT NULL UNIQUE
);
