CREATE TABLE record_outbox (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  operation_id TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  last_error_code TEXT CHECK (last_error_code IS NULL OR last_error_code = 'CONSUMER_FAILED'),
  UNIQUE (user_id, data_generation, operation_id)
) STRICT;
CREATE INDEX record_outbox_pending ON record_outbox(state, sequence);
CREATE INDEX record_outbox_user_order ON record_outbox(user_id, data_generation, state, sequence);
CREATE TABLE record_event_receipts (
  event_id TEXT PRIMARY KEY REFERENCES record_outbox(event_id) ON DELETE CASCADE,
  consumed_at INTEGER NOT NULL
) STRICT;
CREATE TABLE evidence_invalidations (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  change_id TEXT NOT NULL,
  cause TEXT NOT NULL CHECK (cause IN ('plan_changed', 'barrier_corrected')),
  evidence_revision INTEGER NOT NULL CHECK (evidence_revision > 0),
  PRIMARY KEY (user_id, data_generation, change_id)
) STRICT;
