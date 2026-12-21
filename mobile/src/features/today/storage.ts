import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

let database: SQLiteDatabase | undefined;
function db() {
  if (!database) {
    const connection = openDatabaseSync('wellloop.db');
    connection.execSync('CREATE TABLE IF NOT EXISTS account_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    database = connection;
  }
  return database;
}

// One atomic write keeps the confirmed revision and the remaining operations consistent.
export function readCache(key: string) {
  return db().getFirstSync<{ value: string }>('SELECT value FROM account_cache WHERE key = ?', key)?.value ?? null;
}
export function writeCache(key: string, value: string) {
  db().runSync('INSERT OR REPLACE INTO account_cache (key,value) VALUES (?,?)', key, value);
}
export function removeCache(key: string) {
  db().runSync('DELETE FROM account_cache WHERE key = ?', key);
}
