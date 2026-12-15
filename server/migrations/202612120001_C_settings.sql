CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  goal_code TEXT NOT NULL CHECK (length(goal_code) > 0),
  status TEXT NOT NULL CHECK (status IN ('active', 'paused')),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991)
) STRICT;

CREATE TABLE preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  timezone TEXT NOT NULL,
  available_slots TEXT NOT NULL CHECK (json_valid(available_slots) AND json_type(available_slots) = 'array'),
  reminder_limit INTEGER NOT NULL CHECK (reminder_limit BETWEEN 0 AND 10),
  quiet_hours TEXT CHECK (quiet_hours IS NULL OR (json_valid(quiet_hours) AND json_type(quiet_hours) = 'object'))
) STRICT;
