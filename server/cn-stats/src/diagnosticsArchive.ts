import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  cleanIssueText,
  record,
  reportSignature,
  truncateUtf8,
  type IssueReport
} from './issueContent.ts'

const ARCHIVE_RETENTION_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_ARCHIVE_LOG_LINES = 240
const MAX_ARCHIVE_LINE_BYTES = 1600
const MAX_SAMPLES_PER_GROUP = 25
export const UNCLEAN_EXIT_ISSUE_THRESHOLD = 3

export type DiagnosticGroupStatus = 'open' | 'resolved' | 'ignored'

export interface DiagnosticGroupRow {
  groupKey: string
  version: string
  category: string
  kind: string
  fingerprint: string
  sampleTitle: string
  issueUrl: string | null
  status: DiagnosticGroupStatus
  totalCount: number
  uniqueClients: number
  firstSeenAt: number
  lastSeenAt: number
}

export interface DiagnosticSampleRow {
  reportId: string
  groupKey: string
  version: string
  category: string
  kind: string
  description: string
  summary: Record<string, unknown>
  logs: string[]
  issueUrl: string | null
  createdAt: number
}

export function ensureDiagnosticsArchiveTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS diagnostic_groups (
      group_key TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      category TEXT NOT NULL,
      kind TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      sample_title TEXT NOT NULL,
      issue_url TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      total_count INTEGER NOT NULL DEFAULT 0,
      unique_clients INTEGER NOT NULL DEFAULT 0,
      first_seen_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_diag_groups_last_seen ON diagnostic_groups(last_seen_at DESC);
    CREATE TABLE IF NOT EXISTS diagnostic_samples (
      report_id TEXT PRIMARY KEY,
      group_key TEXT NOT NULL,
      client_hash TEXT NOT NULL,
      version TEXT NOT NULL,
      category TEXT NOT NULL,
      kind TEXT NOT NULL,
      description TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      logs_json TEXT NOT NULL,
      issue_url TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_diag_samples_group ON diagnostic_samples(group_key, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_diag_samples_created ON diagnostic_samples(created_at);
  `)
}

function archiveClientHash(installationId: string): string {
  return createHash('sha256')
    .update('hexbuddy-archive-client\n' + installationId)
    .digest('hex')
    .slice(0, 20)
}

export function archiveGroupKey(report: IssueReport): { groupKey: string; fingerprint: string } {
  const sig = reportSignature(report)
  if (sig) {
    const parts = sig.split(':')
    return { groupKey: sig, fingerprint: parts[2] ?? sig }
  }
  const desc = cleanIssueText(report.description ?? '')
    .trim()
    .slice(0, 120)
  const fp = createHash('sha256')
    .update(`${report.category}\n${desc || report.reportId}`)
    .digest('hex')
    .slice(0, 16)
  return {
    groupKey: `${report.category}:${report.version}:${fp}`,
    fingerprint: fp
  }
}

function sanitizeArchiveSummary(diagnostics: unknown): Record<string, unknown> {
  const root = record(diagnostics)
  if (!root) return {}
  const cleanFlat = (
    obj: Record<string, unknown> | null
  ): Record<string, string | number | boolean> => {
    if (!obj) return {}
    const out: Record<string, string | number | boolean> = {}
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v
      else if (typeof v === 'string' && v.trim()) {
        out[k] = truncateUtf8(cleanIssueText(v.trim()), 400)
      }
    }
    return out
  }
  return {
    environment: cleanFlat(record(root.environment)),
    runtime: cleanFlat(record(root.runtime)),
    ocrTelemetry: cleanFlat(record(root.ocrTelemetry)),
    perfTelemetry: cleanFlat(record(root.perfTelemetry)),
    preferences: cleanFlat(record(root.preferences))
  }
}

function sanitizeArchiveLogs(diagnostics: unknown): string[] {
  const root = record(diagnostics)
  const rawLogs = Array.isArray(root?.recentLogs) ? root.recentLogs : []
  const logs: string[] = []
  for (const item of rawLogs.slice(-MAX_ARCHIVE_LOG_LINES)) {
    if (typeof item !== 'string') continue
    if (
      /raw[\s_-]*(?:ocr|text)|ocr[\s_-]*(?:raw|text|result)|screenshot|image[\s_-]*base64|data:image|识别原文|OCR原文/i.test(
        item
      )
    ) {
      continue
    }
    const clean = truncateUtf8(cleanIssueText(item), MAX_ARCHIVE_LINE_BYTES).trim()
    if (clean) logs.push(clean)
  }
  return logs
}

function buildSampleTitle(report: IssueReport, logs: readonly string[]): string {
  const errorLine = [...logs]
    .reverse()
    .find((line) =>
      /(?:unhandled-rejection|uncaught-exception|renderer-crash|TypeError|ReferenceError|Error:)/i.test(
        line
      )
    )
  if (errorLine) {
    return truncateUtf8(errorLine.replace(/\s+/g, ' ').trim(), 140)
  }
  if (report.description?.trim()) {
    return truncateUtf8(cleanIssueText(report.description.trim()).replace(/\s+/g, ' '), 140)
  }
  return `[${report.category}] v${report.version}`
}

export function archiveDiagnosticReport(
  db: DatabaseSync,
  report: IssueReport,
  issueUrl: string | null = null,
  now = Date.now()
): { groupKey: string; uniqueClients: number; totalCount: number; issueUrl: string | null } {
  const { groupKey, fingerprint } = archiveGroupKey(report)
  const clientHash = archiveClientHash(report.installationId)
  const logs = sanitizeArchiveLogs(report.diagnostics)
  const summary = sanitizeArchiveSummary(report.diagnostics)
  const description = report.description
    ? truncateUtf8(cleanIssueText(report.description), 2000)
    : ''
  const sampleTitle = buildSampleTitle(report, logs)
  const cutoff = now - ARCHIVE_RETENTION_DAYS * DAY_MS

  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('DELETE FROM diagnostic_samples WHERE created_at < ?').run(cutoff)
    db.prepare('DELETE FROM diagnostic_groups WHERE last_seen_at < ?').run(cutoff)

    const existingSample = db
      .prepare('SELECT report_id, issue_url FROM diagnostic_samples WHERE report_id = ?')
      .get(report.reportId) as { report_id: string; issue_url: string | null } | undefined

    if (!existingSample) {
      db.prepare(
        `INSERT INTO diagnostic_samples
         (report_id, group_key, client_hash, version, category, kind, description, summary_json, logs_json, issue_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        report.reportId,
        groupKey,
        clientHash,
        report.version,
        report.category,
        report.kind,
        description,
        JSON.stringify(summary),
        JSON.stringify(logs),
        issueUrl,
        now
      )
      // Keep the newest MAX_SAMPLES_PER_GROUP samples per group to cap disk usage.
      db.prepare(
        `DELETE FROM diagnostic_samples
         WHERE group_key = ?
           AND report_id NOT IN (
             SELECT report_id FROM diagnostic_samples
             WHERE group_key = ?
             ORDER BY created_at DESC
             LIMIT ?
           )`
      ).run(groupKey, groupKey, MAX_SAMPLES_PER_GROUP)
    } else if (issueUrl && !existingSample.issue_url) {
      db.prepare('UPDATE diagnostic_samples SET issue_url = ? WHERE report_id = ?').run(
        issueUrl,
        report.reportId
      )
    }

    const stats = db
      .prepare(
        'SELECT count(*) AS total_samples, count(DISTINCT client_hash) AS uniq_clients FROM diagnostic_samples WHERE group_key = ?'
      )
      .get(groupKey) as { total_samples: number; uniq_clients: number }

    const existingGroup = db
      .prepare('SELECT total_count, issue_url FROM diagnostic_groups WHERE group_key = ?')
      .get(groupKey) as { total_count: number; issue_url: string | null } | undefined

    const nextTotal = existingSample
      ? Math.max(Number(existingGroup?.total_count ?? 1), Number(stats.total_samples))
      : Number(existingGroup?.total_count ?? 0) + 1
    const nextUnique = Math.max(1, Number(stats.uniq_clients))
    const resolvedIssueUrl = issueUrl || existingGroup?.issue_url || null

    db.prepare(
      `INSERT INTO diagnostic_groups
       (group_key, version, category, kind, fingerprint, sample_title, issue_url, status, total_count, unique_clients, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
       ON CONFLICT(group_key) DO UPDATE SET
         sample_title = excluded.sample_title,
         issue_url = COALESCE(excluded.issue_url, diagnostic_groups.issue_url),
         total_count = excluded.total_count,
         unique_clients = MAX(diagnostic_groups.unique_clients, excluded.unique_clients),
         last_seen_at = MAX(diagnostic_groups.last_seen_at, excluded.last_seen_at)`
    ).run(
      groupKey,
      report.version,
      report.category,
      report.kind,
      fingerprint,
      sampleTitle,
      resolvedIssueUrl,
      nextTotal,
      nextUnique,
      now,
      now
    )

    db.exec('COMMIT')
    return {
      groupKey,
      uniqueClients: nextUnique,
      totalCount: nextTotal,
      issueUrl: resolvedIssueUrl
    }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function attachIssueUrlToGroup(
  db: DatabaseSync,
  groupKey: string,
  reportId: string,
  issueUrl: string
): void {
  db.prepare('UPDATE diagnostic_groups SET issue_url = ? WHERE group_key = ?').run(
    issueUrl,
    groupKey
  )
  db.prepare('UPDATE diagnostic_samples SET issue_url = ? WHERE report_id = ?').run(
    issueUrl,
    reportId
  )
}

export function listDiagnosticGroups(
  db: DatabaseSync,
  filters: {
    status?: string
    category?: string
    version?: string
    search?: string
    limit?: number
  } = {}
): {
  groups: DiagnosticGroupRow[]
  availableVersions: string[]
  counts: { open: number; resolved: number; ignored: number; totalSamples30d: number }
} {
  const limit = Math.max(1, Math.min(200, Math.trunc(filters.limit ?? 80)))
  const where: string[] = []
  const args: Array<string | number> = []
  if (filters.status && ['open', 'resolved', 'ignored'].includes(filters.status)) {
    where.push('status = ?')
    args.push(filters.status)
  }
  if (
    filters.category &&
    [
      'unclean-exit',
      'renderer-crash',
      'uncaught-exception',
      'unhandled-rejection',
      'user-report'
    ].includes(filters.category)
  ) {
    where.push('category = ?')
    args.push(filters.category)
  }
  if (filters.version && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]{1,24})?$/.test(filters.version)) {
    where.push('version = ?')
    args.push(filters.version)
  }
  const search = filters.search?.trim()
  if (search) {
    const like = `%${search.slice(0, 64)}%`
    where.push('(sample_title LIKE ? OR fingerprint LIKE ? OR group_key LIKE ? OR version LIKE ?)')
    args.push(like, like, like, like)
  }
  const sql = `SELECT * FROM diagnostic_groups ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY last_seen_at DESC LIMIT ?`
  const rows = db.prepare(sql).all(...args, limit) as Array<Record<string, unknown>>

  const statusRows = db
    .prepare('SELECT status, count(*) AS n FROM diagnostic_groups GROUP BY status')
    .all() as Array<{ status: string; n: number }>
  const versionRows = db
    .prepare(
      'SELECT version, max(last_seen_at) AS latest FROM diagnostic_groups GROUP BY version ORDER BY latest DESC LIMIT 30'
    )
    .all() as Array<{ version: string }>
  const counts = {
    open: 0,
    resolved: 0,
    ignored: 0,
    totalSamples30d: Number(
      (
        db.prepare('SELECT count(*) AS n FROM diagnostic_samples').get() as
          | { n: number }
          | undefined
      )?.n ?? 0
    )
  }
  for (const row of statusRows) {
    if (row.status === 'open') counts.open = Number(row.n)
    else if (row.status === 'resolved') counts.resolved = Number(row.n)
    else if (row.status === 'ignored') counts.ignored = Number(row.n)
  }

  return {
    counts,
    availableVersions: versionRows.map((row) => String(row.version)),
    groups: rows.map((row) => ({
      groupKey: String(row.group_key),
      version: String(row.version),
      category: String(row.category),
      kind: String(row.kind),
      fingerprint: String(row.fingerprint),
      sampleTitle: String(row.sample_title),
      issueUrl: typeof row.issue_url === 'string' ? row.issue_url : null,
      status: (['open', 'resolved', 'ignored'].includes(String(row.status))
        ? String(row.status)
        : 'open') as DiagnosticGroupStatus,
      totalCount: Number(row.total_count),
      uniqueClients: Number(row.unique_clients),
      firstSeenAt: Number(row.first_seen_at),
      lastSeenAt: Number(row.last_seen_at)
    }))
  }
}

export function queryDiagnosticAnalytics(
  db: DatabaseSync,
  rawDays = 14,
  now = Date.now()
): {
  daily: Array<{ dayKey: string; samples: number; uniqueClients: number; crashSamples: number }>
  byVersion: Array<{ version: string; openGroups: number; totalGroups: number; samples: number }>
  byCategory: Array<{ category: string; openGroups: number; samples: number }>
} {
  const days = Math.max(1, Math.min(30, Math.trunc(rawDays) || 14))
  const cutoff = now - days * DAY_MS
  const sampleRows = db
    .prepare(
      'SELECT created_at, client_hash, category, version FROM diagnostic_samples WHERE created_at >= ?'
    )
    .all(cutoff) as Array<{
    created_at: number
    client_hash: string
    category: string
    version: string
  }>

  const dayMap = new Map<string, { samples: number; clients: Set<string>; crashSamples: number }>()
  for (let i = days - 1; i >= 0; i--) {
    const dayKey = new Date(now - i * DAY_MS).toISOString().slice(0, 10)
    dayMap.set(dayKey, { samples: 0, clients: new Set(), crashSamples: 0 })
  }
  const versionSampleCounts = new Map<string, number>()
  const categorySampleCounts = new Map<string, number>()

  for (const row of sampleRows) {
    const dayKey = new Date(Number(row.created_at)).toISOString().slice(0, 10)
    const bucket = dayMap.get(dayKey)
    if (bucket) {
      bucket.samples++
      bucket.clients.add(String(row.client_hash))
      if (row.category !== 'unclean-exit' && row.category !== 'user-report') {
        bucket.crashSamples++
      }
    }
    const ver = String(row.version)
    versionSampleCounts.set(ver, (versionSampleCounts.get(ver) ?? 0) + 1)
    const cat = String(row.category)
    categorySampleCounts.set(cat, (categorySampleCounts.get(cat) ?? 0) + 1)
  }

  const groupVersionRows = db
    .prepare(
      `SELECT version,
              count(*) AS total_groups,
              sum(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_groups
       FROM diagnostic_groups
       GROUP BY version
       ORDER BY max(last_seen_at) DESC
       LIMIT 12`
    )
    .all() as Array<{ version: string; total_groups: number; open_groups: number }>

  const groupCategoryRows = db
    .prepare(
      `SELECT category,
              sum(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_groups
       FROM diagnostic_groups
       GROUP BY category`
    )
    .all() as Array<{ category: string; open_groups: number }>

  return {
    daily: [...dayMap.entries()].map(([dayKey, item]) => ({
      dayKey,
      samples: item.samples,
      uniqueClients: item.clients.size,
      crashSamples: item.crashSamples
    })),
    byVersion: groupVersionRows.map((row) => ({
      version: String(row.version),
      openGroups: Number(row.open_groups ?? 0),
      totalGroups: Number(row.total_groups ?? 0),
      samples: versionSampleCounts.get(String(row.version)) ?? 0
    })),
    byCategory: groupCategoryRows
      .map((row) => ({
        category: String(row.category),
        openGroups: Number(row.open_groups ?? 0),
        samples: categorySampleCounts.get(String(row.category)) ?? 0
      }))
      .sort((a, b) => b.samples - a.samples)
  }
}

export function getDiagnosticGroupDetail(
  db: DatabaseSync,
  groupKey: string
): { group: DiagnosticGroupRow; samples: DiagnosticSampleRow[] } | null {
  const row = db.prepare('SELECT * FROM diagnostic_groups WHERE group_key = ?').get(groupKey) as
    | Record<string, unknown>
    | undefined
  if (!row) return null
  const samples = db
    .prepare(
      'SELECT * FROM diagnostic_samples WHERE group_key = ? ORDER BY created_at DESC LIMIT ?'
    )
    .all(groupKey, MAX_SAMPLES_PER_GROUP) as Array<Record<string, unknown>>
  return {
    group: {
      groupKey: String(row.group_key),
      version: String(row.version),
      category: String(row.category),
      kind: String(row.kind),
      fingerprint: String(row.fingerprint),
      sampleTitle: String(row.sample_title),
      issueUrl: typeof row.issue_url === 'string' ? row.issue_url : null,
      status: (['open', 'resolved', 'ignored'].includes(String(row.status))
        ? String(row.status)
        : 'open') as DiagnosticGroupStatus,
      totalCount: Number(row.total_count),
      uniqueClients: Number(row.unique_clients),
      firstSeenAt: Number(row.first_seen_at),
      lastSeenAt: Number(row.last_seen_at)
    },
    samples: samples.map((s) => ({
      reportId: String(s.report_id),
      groupKey: String(s.group_key),
      version: String(s.version),
      category: String(s.category),
      kind: String(s.kind),
      description: String(s.description),
      summary: JSON.parse(String(s.summary_json || '{}')) as Record<string, unknown>,
      logs: JSON.parse(String(s.logs_json || '[]')) as string[],
      issueUrl: typeof s.issue_url === 'string' ? s.issue_url : null,
      createdAt: Number(s.created_at)
    }))
  }
}

export function updateDiagnosticGroupStatus(
  db: DatabaseSync,
  groupKey: string,
  status: DiagnosticGroupStatus
): boolean {
  const res = db
    .prepare('UPDATE diagnostic_groups SET status = ? WHERE group_key = ?')
    .run(status, groupKey)
  return Number(res.changes ?? 0) > 0
}

export function getDiagnosticGroupIssueUrl(db: DatabaseSync, groupKey: string): string | null {
  const row = db
    .prepare('SELECT issue_url FROM diagnostic_groups WHERE group_key = ?')
    .get(groupKey) as { issue_url?: unknown } | undefined
  return typeof row?.issue_url === 'string' && row.issue_url.trim() ? row.issue_url : null
}
