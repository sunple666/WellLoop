CREATE TABLE records (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  instance_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  status TEXT NOT NULL CHECK (status IN ('completed', 'postponed', 'skipped')),
  reason_code TEXT CHECK (reason_code IN ('time_conflict', 'too_tired', 'forgot', 'unsuitable', 'other')),
  postponed_to TEXT,
  recorded_at TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, data_generation, instance_id),
  CHECK (reason_code IS NULL OR status = 'skipped'),
  CHECK ((status = 'postponed' AND postponed_to IS NOT NULL) OR (status != 'postponed' AND postponed_to IS NULL))
) STRICT;

CREATE TABLE record_operations (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  operation_id TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  received_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, data_generation, operation_id)
) STRICT;

CREATE TABLE evidence_revisions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data_generation INTEGER NOT NULL CHECK (data_generation >= 0),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (user_id, data_generation)
) STRICT;
