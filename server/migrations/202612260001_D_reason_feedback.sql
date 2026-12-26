CREATE TABLE d_reason_feedback (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data_generation INTEGER NOT NULL,
  goal_id TEXT NOT NULL,
  source TEXT NOT NULL,
  reason TEXT NOT NULL,
  category TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX feedback_by_goal ON d_reason_feedback(user_id,data_generation,goal_id,created_at);
