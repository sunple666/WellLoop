import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const serverDirectory = fileURLToPath(new URL('../../', import.meta.url));
export const migrationsDirectory = resolve(serverDirectory, 'migrations');

// Callbacks must be synchronous. D passes the same connection to its repositories.
export function withTransaction<T>(db: DatabaseSync, work: (tx: DatabaseSync) => T): T {
  if (db.isTransaction) throw new Error('Nested transactions are not supported');
  if (work.constructor.name === 'AsyncFunction') throw new Error('Transaction callback must be synchronous');
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work(db);
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      throw new Error('Transaction callback must be synchronous');
    }
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function runMigrations(db: DatabaseSync, directory = migrationsDirectory): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL
  ) STRICT`);
  const files = readdirSync(directory).filter(name => name.endsWith('.sql')).sort();
  if (files.some(name => !/^\d{12}_[CD]_[a-z0-9_]+\.sql$/.test(name))) {
    throw new Error('Invalid migration filename');
  }
  if (new Set(files.map(name => name.slice(0, 12))).size !== files.length) {
    throw new Error('Duplicate migration timestamp');
  }
  const sources = new Map(files.map(name => {
    const sql = readFileSync(resolve(directory, name), 'utf8');
    return [name, { sql, checksum: createHash('sha256').update(sql).digest('hex') }];
  }));
  for (const row of db.prepare('SELECT name, checksum FROM schema_migrations').all()) {
    if (sources.get(String(row.name))?.checksum !== row.checksum) {
      throw new Error(`Applied migration missing or modified: ${row.name}`);
    }
  }
  for (const [name, source] of sources) {
    withTransaction(db, tx => {
      const existing = tx.prepare('SELECT checksum FROM schema_migrations WHERE name = ?').get(name);
      if (existing) {
        if (existing.checksum !== source.checksum) throw new Error(`Applied migration modified: ${name}`);
        return;
      }
      tx.exec(source.sql);
      tx.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(name, source.checksum, new Date().toISOString());
    });
  }
}

export function openDatabase(path = process.env.DATABASE_PATH ?? 'data/wellloop.sqlite', directory = migrationsDirectory): DatabaseSync {
  if (!path.trim()) throw new Error('DATABASE_PATH cannot be empty');
  const location = path === ':memory:' ? path : resolve(serverDirectory, path);
  if (location !== ':memory:') mkdirSync(dirname(location), { recursive: true });
  const db = new DatabaseSync(location);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    runMigrations(db, directory);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
