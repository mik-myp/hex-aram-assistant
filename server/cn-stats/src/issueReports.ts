import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  buildIssueContent,
  ISSUE_REPOSITORY,
  record,
  reportSignature,
  type IssueReport
} from './issueContent.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const API = 'https://api.github.com/repos/' + ISSUE_REPOSITORY
const ISSUE_URL = 'https://github.com/' + ISSUE_REPOSITORY + '/issues/'

export interface IssueReportConfig {
  token?: string
}
export interface IssueSubmitResult {
  issueUrl: string
  duplicate: boolean
  logsTruncated: boolean
}
export class IssueReportError extends Error {
  readonly status: number
  readonly retryAfter: number
  constructor(status: number, retryAfter = 300) {
    super('Diagnostic reporting unavailable')
    this.status = status
    this.retryAfter = retryAfter
  }
}

export function initIssueReportStore(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS diagnostic_receipts (
    report_id TEXT PRIMARY KEY, client_hash TEXT NOT NULL, kind TEXT NOT NULL, signature TEXT,
    issue_number INTEGER NOT NULL, logs_truncated INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS diagnostic_signature ON diagnostic_receipts(signature, created_at);
    CREATE TABLE IF NOT EXISTS diagnostic_attempts (
      report_id TEXT PRIMARY KEY, client_hash TEXT NOT NULL, kind TEXT NOT NULL, signature TEXT,
      logs_truncated INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS diagnostic_active_signature ON diagnostic_attempts(signature) WHERE signature IS NOT NULL;
    CREATE TABLE IF NOT EXISTS diagnostic_quota (
      client_hash TEXT NOT NULL, kind TEXT NOT NULL, day_key TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY(client_hash, kind, day_key));
    CREATE TABLE IF NOT EXISTS diagnostic_requests (created_at INTEGER NOT NULL);`)
}

async function responseJson(response: Response, limit: number): Promise<unknown> {
  if (Number(response.headers.get('content-length') ?? 0) > limit) {
    await response.body?.cancel()
    throw new IssueReportError(503)
  }
  if (!response.body) throw new IssueReportError(503)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > limit) throw new IssueReportError(503)
      chunks.push(chunk.value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function clientHash(id: string): string {
  return createHash('sha256')
    .update('hexbuddy-diagnostics\n' + id)
    .digest('hex')
}

export class IssueReportGateway {
  private queue: Promise<void> = Promise.resolve()
  private pending = 0
  private cooldownUntil = 0

  private db: DatabaseSync
  private config: IssueReportConfig
  private fetcher: typeof fetch
  private now: () => number
  constructor(
    db: DatabaseSync,
    config: IssueReportConfig,
    fetcher: typeof fetch = fetch,
    now: () => number = Date.now
  ) {
    this.db = db
    this.config = config
    this.fetcher = fetcher
    this.now = now
    initIssueReportStore(db)
  }

  submit(report: IssueReport): Promise<IssueSubmitResult> {
    if (!this.config.token?.trim()) return Promise.reject(new IssueReportError(503, 3600))
    if (this.pending >= 2) return Promise.reject(new IssueReportError(429, 60))
    this.pending++
    const task = this.queue.then(() => this.deliver(report))
    this.queue = task.then(
      () => {},
      () => {}
    )
    return task.finally(() => {
      this.pending--
    })
  }

  async close(): Promise<void> {
    await this.queue
  }

  private receipt(reportId: string, hash: string): IssueSubmitResult | null {
    const stored = this.db
      .prepare('SELECT * FROM diagnostic_receipts WHERE report_id=?')
      .get(reportId)
    if (!stored) return null
    if (stored.client_hash !== hash) throw new IssueReportError(400)
    return {
      issueUrl: ISSUE_URL + Number(stored.issue_number),
      duplicate: true,
      logsTruncated: Boolean(stored.logs_truncated)
    }
  }

  private saveReceipt(
    reportId: string,
    hash: string,
    kind: string,
    signature: string | null,
    issueNumber: number,
    logsTruncated: boolean
  ): void {
    this.transaction(() => {
      this.db
        .prepare('INSERT INTO diagnostic_receipts VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(reportId, hash, kind, signature, issueNumber, Number(logsTruncated), this.now())
      this.db.prepare('DELETE FROM diagnostic_attempts WHERE report_id=?').run(reportId)
    })
  }

  private transaction(action: () => void): void {
    const synchronous = Number(this.db.prepare('PRAGMA synchronous').get()?.synchronous ?? 2)
    this.db.exec('PRAGMA synchronous=FULL')
    try {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        action()
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    } finally {
      this.db.exec('PRAGMA synchronous=' + synchronous)
    }
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await this.fetcher(API + path, {
      ...init,
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + this.config.token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'HexBuddy-Diagnostics',
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(10_000)
    })
    if (response.status === 429 || response.status === 403 || response.status === 422) {
      const seconds = Number(response.headers.get('retry-after') ?? 3600)
      const wait = Number.isFinite(seconds) ? Math.max(60, Math.min(seconds, 86_400)) : 3600
      this.cooldownUntil = this.now() + wait * 1000
    }
    return response
  }

  private reserve(
    report: IssueReport,
    hash: string,
    signature: string | null,
    truncated: boolean
  ): void {
    const now = this.now(),
      day = new Date(now).toISOString().slice(0, 10)
    try {
      this.transaction(() => {
        const client = this.db
          .prepare(
            'SELECT count FROM diagnostic_quota WHERE client_hash=? AND kind=? AND day_key=?'
          )
          .get(hash, report.kind, day)
        const hourCount = Number(
          this.db
            .prepare('SELECT count(*) n FROM diagnostic_requests WHERE created_at>?')
            .get(now - HOUR)?.n ?? 0
        )
        const dayCount = Number(
          this.db
            .prepare('SELECT count(*) n FROM diagnostic_requests WHERE created_at>?')
            .get(now - DAY)?.n ?? 0
        )
        if (Number(client?.count ?? 0) >= 3) throw new IssueReportError(429, 3600)
        if (hourCount >= 30 || dayCount >= 100) throw new IssueReportError(429, 3600)
        this.db
          .prepare('INSERT INTO diagnostic_attempts VALUES (?, ?, ?, ?, ?, ?)')
          .run(report.reportId, hash, report.kind, signature, Number(truncated), now)
        this.db
          .prepare(
            'INSERT INTO diagnostic_quota VALUES (?, ?, ?, 1) ON CONFLICT(client_hash, kind, day_key) DO UPDATE SET count=count+1'
          )
          .run(hash, report.kind, day)
        this.db.prepare('INSERT INTO diagnostic_requests VALUES (?)').run(now)
      })
    } catch (error) {
      if (
        error instanceof Error &&
        /UNIQUE constraint failed: diagnostic_attempts\.(?:signature|report_id)/.test(error.message)
      ) {
        throw new IssueReportError(503, 60)
      }
      throw error
    }
  }

  private async recover(attempt: Record<string, unknown>): Promise<void> {
    const created = Number(attempt.created_at)
    const marker = '<!-- hexbuddy-report:' + String(attempt.report_id) + ' -->'
    for (let page = 1; page <= 5; page++) {
      const response = await this.request(
        '/issues?state=all&sort=created&direction=desc&per_page=100&page=' +
          page +
          '&since=' +
          encodeURIComponent(new Date(created - 60_000).toISOString())
      )
      if (!response.ok) {
        await response.body?.cancel()
        throw new IssueReportError(503)
      }
      const payload = await responseJson(response, 1024 * 1024)
      if (!Array.isArray(payload)) throw new IssueReportError(503)
      for (const item of payload) {
        const issue = record(item)
        if (
          typeof issue?.body === 'string' &&
          issue.body.startsWith(marker) &&
          !issue.pull_request &&
          Number.isSafeInteger(issue.number) &&
          Number(issue.number) > 0 &&
          issue.html_url === ISSUE_URL + issue.number
        ) {
          this.saveReceipt(
            String(attempt.report_id),
            String(attempt.client_hash),
            String(attempt.kind),
            typeof attempt.signature === 'string' ? attempt.signature : null,
            Number(issue.number),
            Boolean(attempt.logs_truncated)
          )
          return
        }
      }
      if (!/rel="?next"?/i.test(response.headers.get('link') ?? '')) break
    }
    throw new IssueReportError(503, 3600)
  }

  private async deliver(report: IssueReport): Promise<IssueSubmitResult> {
    const now = this.now(),
      hash = clientHash(report.installationId),
      signature = reportSignature(report)
    this.db.prepare('DELETE FROM diagnostic_receipts WHERE created_at<?').run(now - 30 * DAY)
    this.db.prepare('DELETE FROM diagnostic_attempts WHERE created_at<?').run(now - 30 * DAY)
    this.db
      .prepare('DELETE FROM diagnostic_quota WHERE day_key<?')
      .run(new Date(now - 7 * DAY).toISOString().slice(0, 10))
    this.db.prepare('DELETE FROM diagnostic_requests WHERE created_at<?').run(now - DAY)
    const existing = this.receipt(report.reportId, hash)
    if (existing) return existing
    if (this.cooldownUntil > now)
      throw new IssueReportError(429, Math.ceil((this.cooldownUntil - now) / 1000))
    const attempt = this.db
      .prepare(
        'SELECT * FROM diagnostic_attempts WHERE report_id=? OR (? IS NOT NULL AND signature=?) ORDER BY (report_id=?) DESC, created_at LIMIT 1'
      )
      .get(report.reportId, signature, signature, report.reportId)
    if (attempt) {
      if (attempt.report_id === report.reportId && attempt.client_hash !== hash)
        throw new IssueReportError(400)
      await this.recover(attempt)
      const recovered = this.receipt(report.reportId, hash)
      if (recovered) return recovered
    }
    if (signature) {
      const active = this.db
        .prepare('SELECT report_id FROM diagnostic_attempts WHERE signature=? LIMIT 1')
        .get(signature)
      if (active) throw new IssueReportError(503, 60)
    }
    if (signature) {
      const grouped = this.db
        .prepare(
          'SELECT issue_number FROM diagnostic_receipts WHERE signature=? AND created_at>? ORDER BY created_at LIMIT 1'
        )
        .get(signature, now - 7 * DAY)
      if (grouped) {
        const number = Number(grouped.issue_number)
        this.reserve(report, hash, signature, true)
        this.saveReceipt(report.reportId, hash, report.kind, signature, number, true)
        return { issueUrl: ISSUE_URL + number, duplicate: true, logsTruncated: true }
      }
    }
    const content = buildIssueContent(report)
    this.reserve(report, hash, signature, content.logsTruncated)
    const response = await this.request('/issues', {
      method: 'POST',
      body: JSON.stringify({ title: content.title, body: content.body })
    })
    if (response.status !== 201) {
      await response.body?.cancel()
      if (response.status >= 400 && response.status < 500)
        this.db.prepare('DELETE FROM diagnostic_attempts WHERE report_id=?').run(report.reportId)
      throw new IssueReportError(
        response.status === 429 ? 429 : 503,
        this.cooldownUntil > now ? Math.ceil((this.cooldownUntil - now) / 1000) : 300
      )
    }
    const payload = record(await responseJson(response, 256 * 1024))
    if (
      !payload ||
      !Number.isSafeInteger(payload.number) ||
      Number(payload.number) < 1 ||
      payload.html_url !== ISSUE_URL + payload.number
    )
      throw new IssueReportError(503)
    const issueNumber = Number(payload.number)
    this.saveReceipt(
      report.reportId,
      hash,
      report.kind,
      signature,
      issueNumber,
      content.logsTruncated
    )
    return {
      issueUrl: ISSUE_URL + issueNumber,
      duplicate: false,
      logsTruncated: content.logsTruncated
    }
  }
}
