import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { Match } from './types.ts'
const statements = new WeakMap<DatabaseSync, Record<'find' | 'quota' | 'insert' | 'increment' | 'cleanup', StatementSync>>()
function queries(db: DatabaseSync) {
  let prepared = statements.get(db)
  if (!prepared) {
    prepared = {
      find: db.prepare('SELECT 1 FROM matches WHERE match_hash=?'),
      quota: db.prepare('SELECT count FROM client_quota WHERE client_id=? AND day_key=?'),
      insert: db.prepare('INSERT INTO matches VALUES (?, ?, ?, ?, ?)'),
      increment: db.prepare('INSERT INTO client_quota VALUES (?, ?, 1) ON CONFLICT(client_id, day_key) DO UPDATE SET count=count+1'),
      cleanup: db.prepare('DELETE FROM client_quota WHERE day_key < ?') }
    statements.set(db, prepared)
  }
  return prepared
}

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;
    PRAGMA cache_size=-1024; PRAGMA temp_store=FILE;
    CREATE TABLE IF NOT EXISTS matches (
      match_hash TEXT PRIMARY KEY, patch TEXT NOT NULL, duration_sec INTEGER NOT NULL,
      ingested_at INTEGER NOT NULL, payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_matches_patch ON matches(patch, ingested_at);
    CREATE TABLE IF NOT EXISTS client_quota (
      client_id TEXT NOT NULL, day_key TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(client_id, day_key)
    );`)
  return db
}
export function ingest(db: DatabaseSync, match: Match, client: string, now = Date.now()): 'inserted' | 'duplicate' | 'quota' {
  const day = new Date(now).toISOString().slice(0, 10)
  const sql = queries(db)
  db.exec('BEGIN IMMEDIATE')
  try {
    if (sql.find.get(match.matchHash)) { db.exec('COMMIT'); return 'duplicate' }
    const quota = sql.quota.get(client, day)
    if (Number(quota?.count ?? 0) >= 40) { db.exec('COMMIT'); return 'quota' }
    sql.insert.run(match.matchHash, match.patch, match.gameDurationSec, now, JSON.stringify(match))
    sql.increment.run(client, day)
    sql.cleanup.run(new Date(now - 7 * 86_400_000).toISOString().slice(0, 10))
    db.exec('COMMIT')
    return 'inserted'
  } catch (err) { db.exec('ROLLBACK'); throw err }
}
export function latestPatches(db: DatabaseSync): string[] {
  return db.prepare('SELECT DISTINCT patch FROM matches').all().map(row => String(row.patch)).sort((a, b) => {
    const [am, an] = a.split('.').map(Number), [bm, bn] = b.split('.').map(Number)
    return bm - am || bn - an
  }).slice(0, 3)
}

/** Call only on the writer after successful publication; never mutate the aggregation snapshot. */
export function pruneOldMatches(db: DatabaseSync): number {
  const patches = latestPatches(db)
  if (patches.length === 0) return 0
  return Number(db.prepare(`DELETE FROM matches WHERE patch NOT IN (${patches.map(() => '?').join(',')})`)
    .run(...patches).changes)
}
