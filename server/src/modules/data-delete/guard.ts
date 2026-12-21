import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CleanupScope } from '@wellloop/contracts/types';
import { serverDirectory, withTransaction } from '../../db/database.ts';

type Replay = (userId: string, scope: CleanupScope, generation: number) => void;

function blocked(): never {
  throw new Error('Cleanup protection unavailable or inconsistent. Restore the independent guard before serving.');
}

// The recovery journal is deliberately outside the restorable main database.
// No email, account ID, token, API request ID, timestamp or user content is logged.
export function createGuard(db: DatabaseSync, replay: Replay, guardPath?: string) {
  const location = db.location();
  if (!location) return { append() { } }; // In-memory unit tests have no restorable snapshots.
  const path = resolve(serverDirectory, guardPath?.trim() || location + '.guard.sqlite');
  if (path.toLowerCase() === location.toLowerCase()) blocked();

  function useJournal<T>(initialize: boolean, work: (guard: DatabaseSync) => T) {
    if (!initialize && !existsSync(path)) blocked();
    mkdirSync(dirname(path), { recursive: true });
    const guard = new DatabaseSync(path);
    try {
      guard.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
      return work(guard);
    } finally { guard.close(); }
  }
  function checkpoint() {
    return db.prepare('SELECT lineage,cursor FROM cleanup_checkpoint WHERE singleton=1').get();
  }
  function validate(guard: DatabaseSync) {
    const cp = checkpoint();
    const header = guard.prepare('SELECT lineage FROM identity').get();
    const { n, maxId } = guard.prepare('SELECT count(*) n,coalesce(max(seq),0) maxId FROM erasures').get()!;
    if (!cp || !header || header.lineage !== cp.lineage || n !== maxId || Number(cp.cursor) > Number(maxId)) blocked();
    return { cursor: Number(cp.cursor), last: Number(maxId) };
  }
  // Replay before any listener or background worker starts. A failed replay
  // leaves the old snapshot offline. Never silently create a missing journal.
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM users u LEFT JOIN recovery_handles h ON h.user_id=u.id WHERE h.user_id IS NULL LIMIT 1').get()) blocked();
    const initial = !checkpoint();
    if (initial && existsSync(path)) blocked();
    useJournal(initial, guard => {
      if (initial) {
        const lineage = randomUUID();
        withTransaction(guard, () => {
          guard.exec(`CREATE TABLE identity(lineage TEXT PRIMARY KEY) STRICT;
            CREATE TABLE erasures(seq INTEGER PRIMARY KEY,handle TEXT NOT NULL,
              scope TEXT NOT NULL CHECK(scope IN ('goal','preferences','records','all','account')),
              generation INTEGER NOT NULL CHECK(generation>0), UNIQUE(handle,generation)) STRICT;`);
          guard.prepare('INSERT INTO identity VALUES (?)').run(lineage);
        });
        db.prepare('INSERT INTO cleanup_checkpoint VALUES(1,?,0)').run(lineage);
      }
      const { cursor, last } = validate(guard);
      if (cursor === last) return;
      // Restoring a previous snapshot must never revive old proof or login material.
      db.exec('DELETE FROM cleanup_proofs; DELETE FROM sessions;');
      for (const entry of guard.prepare('SELECT * FROM erasures WHERE seq>? ORDER BY seq').iterate(cursor)) {
        const row = db.prepare('SELECT user_id FROM recovery_handles WHERE handle=?').get(entry.handle);
        if (row) replay(String(row.user_id), entry.scope as CleanupScope, Number(entry.generation));
      }
      db.prepare('UPDATE cleanup_checkpoint SET cursor=?').run(last);
    });
  });

  return {
    append(userId: string, scope: CleanupScope, generation: number) {
      if (!db.isTransaction) blocked();
      const row = db.prepare('SELECT handle FROM recovery_handles WHERE user_id=?').get(userId);
      if (!row) blocked();
      useJournal(false, guard => {
        withTransaction(guard, () => {
          const { cursor, last } = validate(guard);
          if (cursor !== last) blocked();
          guard.prepare('INSERT INTO erasures VALUES(?,?,?,?)').run(last + 1, row.handle, scope, generation);
          db.prepare('UPDATE cleanup_checkpoint SET cursor=?').run(last + 1);
        });
      });
      // The journal commits first. A crash before the main commit causes replay.
    },
  };
}
