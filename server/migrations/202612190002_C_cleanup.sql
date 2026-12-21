CREATE TABLE cleanup_proofs (
  request_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK(scope IN ('goal','preferences','records','all','account')),
  generation INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

-- Keep only an opaque, expiring receipt once the cleanup succeeds.
CREATE TABLE cleanup_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK(scope IN ('goal','preferences','records','all','account')),
  generation INTEGER NOT NULL,
  requested_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  completed_at INTEGER,
  CHECK(completed_at IS NULL OR user_id IS NULL)
) STRICT;
CREATE INDEX cleanup_due ON cleanup_jobs(next_at) WHERE completed_at IS NULL;

-- A random recovery handle is independent of email, user ID and request ID.
CREATE TABLE recovery_handles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  handle TEXT NOT NULL UNIQUE
) STRICT;
INSERT INTO recovery_handles SELECT id,hex(randomblob(32)) FROM users;
CREATE TRIGGER assign_recovery_handle AFTER INSERT ON users BEGIN
  INSERT INTO recovery_handles VALUES(new.id,hex(randomblob(32)));
END;
CREATE TABLE cleanup_checkpoint (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  lineage TEXT NOT NULL,
  cursor INTEGER NOT NULL
) STRICT;
