import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import {
  DIAGNOSTIC_REPORT_MAX_JSON_BYTES,
  DIAGNOSTIC_REPORT_QUEUE_LIMIT,
  DIAGNOSTIC_REPORT_RETRY_MAX_MS,
  DIAGNOSTIC_REPORT_TTL_MS,
  diagnosticReportUtf8Bytes,
  sanitizeDiagnosticReportDiagnostics,
  sanitizeDiagnosticReportText,
  type DiagnosticReportCategory,
  type DiagnosticReportPayload
} from '@shared/diagnosticReports'

export const REPORT_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const VERSION_PATTERN = /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:[-+][a-zA-Z0-9.-]{1,48})?$/
const CATEGORIES = new Set<unknown>([
  'unclean-exit',
  'renderer-crash',
  'uncaught-exception',
  'unhandled-rejection',
  'user-report'
])

export interface QueuedDiagnosticReport {
  payload: DiagnosticReportPayload
  createdAt: number
  attempts: number
  nextAttemptAt: number
}

export interface DiagnosticReportHistory {
  lastIssueUrl?: string
  lastSubmittedAt?: number
  logsTruncated?: boolean
}

export function reportRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function reportVersion(value: unknown): string {
  return typeof value === 'string' && VERSION_PATTERN.test(value) ? value : '0.0.0'
}

export function parseQueuedReport(
  value: unknown,
  installationId: string,
  now: number
): QueuedDiagnosticReport | null {
  const source = reportRecord(value)
  const payload = reportRecord(source.payload)
  if (
    typeof source.createdAt !== 'number' ||
    !Number.isFinite(source.createdAt) ||
    source.createdAt < 0 ||
    source.createdAt > now ||
    now - source.createdAt >= DIAGNOSTIC_REPORT_TTL_MS ||
    typeof payload.reportId !== 'string' ||
    !REPORT_UUID_PATTERN.test(payload.reportId) ||
    payload.installationId !== installationId ||
    !CATEGORIES.has(payload.category) ||
    (payload.kind !== 'automatic' && payload.kind !== 'manual') ||
    (payload.kind === 'manual' && payload.category !== 'user-report') ||
    (payload.kind === 'automatic' && payload.category === 'user-report') ||
    typeof payload.version !== 'string' ||
    !VERSION_PATTERN.test(payload.version)
  )
    return null
  const parsed: DiagnosticReportPayload = {
    reportId: payload.reportId,
    installationId,
    kind: payload.kind,
    category: payload.category as DiagnosticReportCategory,
    version: payload.version,
    diagnostics: sanitizeDiagnosticReportDiagnostics(payload.diagnostics),
    ...(typeof payload.description === 'string'
      ? { description: sanitizeDiagnosticReportText(payload.description, 2000) }
      : {})
  }
  if (diagnosticReportUtf8Bytes(JSON.stringify(parsed)) >= DIAGNOSTIC_REPORT_MAX_JSON_BYTES)
    return null
  return {
    payload: parsed,
    createdAt: source.createdAt,
    attempts:
      typeof source.attempts === 'number' && Number.isInteger(source.attempts)
        ? Math.max(0, Math.min(20, source.attempts))
        : 0,
    nextAttemptAt:
      typeof source.nextAttemptAt === 'number' && Number.isFinite(source.nextAttemptAt)
        ? Math.max(0, Math.min(now + DIAGNOSTIC_REPORT_RETRY_MAX_MS, source.nextAttemptAt))
        : 0
  }
}

export class DiagnosticReportStore {
  readonly installationId: string
  private readonly queuePath: string
  private readonly markerPath: string

  constructor(
    private readonly directory: string,
    private readonly log: (message: string) => void
  ) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.queuePath = join(directory, 'reports.json')
    this.markerPath = join(directory, 'session.json')
    const identityPath = join(directory, 'installation.json')
    const identity = reportRecord(this.read(identityPath, 1024)).installationId
    this.installationId =
      typeof identity === 'string' && REPORT_UUID_PATTERN.test(identity)
        ? identity.toLowerCase()
        : randomUUID()
    if (identity !== this.installationId)
      this.write(identityPath, { installationId: this.installationId })
  }

  load(now: number): {
    queue: QueuedDiagnosticReport[]
    history: Record<string, unknown>
    marker: QueuedDiagnosticReport | null
    markerUpdatedAt: number | null
    markerUnbiasedUptimeMs: number | null
  } {
    const saved = reportRecord(
      this.read(
        this.queuePath,
        DIAGNOSTIC_REPORT_MAX_JSON_BYTES * DIAGNOSTIC_REPORT_QUEUE_LIMIT + 8192
      )
    )
    const items = saved.schemaVersion === 1 && Array.isArray(saved.queue) ? saved.queue : []
    const queue: QueuedDiagnosticReport[] = []
    const seen = new Set<string>()
    for (const value of items.slice(-DIAGNOSTIC_REPORT_QUEUE_LIMIT)) {
      const entry = parseQueuedReport(value, this.installationId, now)
      if (entry && !seen.has(entry.payload.reportId)) {
        queue.push(entry)
        seen.add(entry.payload.reportId)
      }
    }
    const markerValue = reportRecord(
      this.read(this.markerPath, DIAGNOSTIC_REPORT_MAX_JSON_BYTES + 4096)
    )
    const marker =
      markerValue.schemaVersion === 1 && markerValue.automaticConsent === true
        ? parseQueuedReport(markerValue.entry, this.installationId, now)
        : null
    const validMarker = marker?.payload.kind === 'automatic' ? marker : null
    const rawUpdatedAt = markerValue.updatedAt
    const markerUpdatedAt = validMarker
      ? typeof rawUpdatedAt === 'number' &&
        Number.isFinite(rawUpdatedAt) &&
        rawUpdatedAt >= validMarker.createdAt &&
        rawUpdatedAt <= now
        ? rawUpdatedAt
        : validMarker.createdAt
      : null
    const rawUnbiased = markerValue.unbiasedUptimeMs
    const markerUnbiasedUptimeMs =
      validMarker &&
      typeof rawUnbiased === 'number' &&
      Number.isFinite(rawUnbiased) &&
      rawUnbiased >= 0
        ? rawUnbiased
        : null
    return {
      queue,
      history: reportRecord(saved.history),
      marker: validMarker,
      markerUpdatedAt,
      markerUnbiasedUptimeMs
    }
  }

  save(queue: QueuedDiagnosticReport[], history: DiagnosticReportHistory): void {
    this.write(this.queuePath, { schemaVersion: 1, queue, history })
  }

  saveMarker(
    entry: QueuedDiagnosticReport,
    updatedAt = entry.createdAt,
    unbiasedUptimeMs: number | null = null
  ): void {
    this.write(this.markerPath, {
      schemaVersion: 1,
      automaticConsent: true,
      updatedAt,
      ...(unbiasedUptimeMs !== null ? { unbiasedUptimeMs } : {}),
      entry
    })
  }

  removeMarker(): void {
    if (existsSync(this.markerPath)) unlinkSync(this.markerPath)
    const temporaryPath = join(this.directory, 'session.json.tmp')
    if (existsSync(temporaryPath)) unlinkSync(temporaryPath)
  }

  private read(path: string, maxBytes: number): unknown {
    if (!existsSync(path)) return null
    try {
      if (statSync(path).size > maxBytes) throw new Error('oversized')
      return JSON.parse(readFileSync(path, 'utf8')) as unknown
    } catch {
      this.log('本地诊断记录损坏或超限，已忽略该记录。')
      return null
    }
  }

  private write(path: string, value: unknown): void {
    const temporaryPath = path + '.tmp'
    try {
      writeFileSync(temporaryPath, JSON.stringify(value), {
        encoding: 'utf8',
        mode: 0o600,
        flush: true
      })
      renameSync(temporaryPath, path)
    } finally {
      if (existsSync(temporaryPath)) unlinkSync(temporaryPath)
    }
  }
}
