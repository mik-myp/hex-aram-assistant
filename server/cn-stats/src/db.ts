import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { Match } from './types.ts'
import { ensureAdminAuthTables } from './adminAuth.ts'
import { ensureDiagnosticsArchiveTables } from './diagnosticsArchive.ts'
import { ensureTelemetryTables } from './telemetry.ts'
import { CATALOG_PATCH, isAcceptedPatch, isValidPatch } from './validator.ts'

export const MIN_RETAINED_MATCHES = 30
interface PatchSamples {
  patch: string
  order: number
  matchesCount: number
}
function patchOrder(patch: string): number {
  const [major, minor] = patch.split('.').map(Number)
  return major * 100 + minor
}
function storedPatches(
  db: DatabaseSync,
  referencePatch = process.env.CN_STATS_REFERENCE_PATCH ?? CATALOG_PATCH
): PatchSamples[] {
  if (!isValidPatch(referencePatch)) return []
  const referenceOrder = patchOrder(referencePatch),
    unique = new Map<number, PatchSamples>()
  for (const row of db
    .prepare('SELECT patch, count(*) AS matches_count FROM matches GROUP BY patch')
    .all()) {
    const patch = String(row.patch)
    if (!isValidPatch(patch)) continue
    const order = patchOrder(patch)
    // Historical canonical data remains usable; implausible future rows never control retention.
    if ((order > referenceOrder && !isAcceptedPatch(patch, referencePatch)) || unique.has(order))
      continue
    unique.set(order, { patch, order, matchesCount: Number(row.matches_count) })
  }
  return [...unique.values()].sort((a, b) => b.order - a.order)
}
function retainedPatches(rows: readonly PatchSamples[], minimum: number): PatchSamples[] {
  const selected = new Set(
    rows
      .filter((row) => row.matchesCount >= minimum)
      .slice(0, 3)
      .map((row) => row.order)
  )
  for (const row of rows) if (selected.size < 3) selected.add(row.order)
  return rows.filter((row) => selected.has(row.order))
}

const statements = new WeakMap<
  DatabaseSync,
  Record<'find' | 'enrich' | 'quota' | 'insert' | 'increment' | 'cleanup', StatementSync>
>()
function queries(db: DatabaseSync) {
  let prepared = statements.get(db)
  if (!prepared) {
    prepared = {
      find: db.prepare('SELECT payload_json FROM matches WHERE match_hash=?'),
      enrich: db.prepare('UPDATE matches SET payload_json=? WHERE match_hash=?'),
      quota: db.prepare('SELECT count FROM client_quota WHERE client_id=? AND day_key=?'),
      insert: db.prepare('INSERT INTO matches VALUES (?, ?, ?, ?, ?)'),
      increment: db.prepare(
        'INSERT INTO client_quota VALUES (?, ?, 1) ON CONFLICT(client_id, day_key) DO UPDATE SET count=count+1'
      ),
      cleanup: db.prepare('DELETE FROM client_quota WHERE day_key < ?')
    }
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
  ensureTelemetryTables(db)
  ensureDiagnosticsArchiveTables(db)
  ensureAdminAuthTables(db)
  return db
}
export function ingest(
  db: DatabaseSync,
  match: Match,
  client: string,
  now = Date.now()
): 'inserted' | 'duplicate' | 'quota' {
  const day = new Date(now).toISOString().slice(0, 10)
  const sql = queries(db)
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = sql.find.get(match.matchHash)
    if (existing) {
      const stored = JSON.parse(String(existing.payload_json)) as Match
      let changed = false
      for (const player of stored.participants) {
        const incoming = match.participants.find(
          (row) => row.teamId === player.teamId && row.championId === player.championId
        )
        const incomingPath = incoming?.decisionPath
        const prior = player.decisionPath
        if (
          incomingPath &&
          (!prior ||
            (!prior.picks.length &&
              incomingPath.picks.length > 0 &&
              prior.items.join(',') === incomingPath.items.join(',')))
        ) {
          player.decisionPath = incomingPath
          changed = true
        }
        if (!player.skillOrder && incoming?.skillOrder) {
          player.skillOrder = incoming.skillOrder
          changed = true
        }
      }
      if (changed) sql.enrich.run(JSON.stringify(stored), match.matchHash)
      db.exec('COMMIT')
      return 'duplicate'
    }
    const quota = sql.quota.get(client, day)
    if (Number(quota?.count ?? 0) >= 40) {
      db.exec('COMMIT')
      return 'quota'
    }
    sql.insert.run(match.matchHash, match.patch, match.gameDurationSec, now, JSON.stringify(match))
    sql.increment.run(client, day)
    sql.cleanup.run(new Date(now - 7 * 86_400_000).toISOString().slice(0, 10))
    db.exec('COMMIT')
    return 'inserted'
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
export function latestPatches(
  db: DatabaseSync,
  referencePatch?: string,
  minimum = MIN_RETAINED_MATCHES
): string[] {
  return retainedPatches(storedPatches(db, referencePatch), minimum).map((row) => row.patch)
}

/** Call only on the writer after successful publication; never mutate the aggregation snapshot. */
export function pruneOldMatches(
  db: DatabaseSync,
  referencePatch?: string,
  minimum = MIN_RETAINED_MATCHES
): number {
  db.exec('BEGIN IMMEDIATE')
  try {
    const rows = storedPatches(db, referencePatch),
      retained = retainedPatches(rows, minimum)
    let deleted = 0
    // Only three established pools justify deleting history. Newer accumulating pools stay intact.
    if (retained.length === 3 && retained.every((row) => row.matchesCount >= minimum)) {
      const cutoff = retained[retained.length - 1].order
      const remove = db.prepare('DELETE FROM matches WHERE patch=?')
      for (const row of rows)
        if (row.order < cutoff) deleted += Number(remove.run(row.patch).changes)
    }
    db.exec('COMMIT')
    return deleted
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
