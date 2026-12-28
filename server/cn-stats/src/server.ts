import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { aggregate, CATALOG_PATCH, selectActivePatch } from './aggregator.ts'
import { loadConfig, type Config } from './config.ts'
import { ingest, latestPatches, openDatabase, pruneOldMatches } from './db.ts'
import { RateLimiter, requestIp } from './rateLimiter.ts'
import { validateMatch } from './validator.ts'
import { parseIssueReport } from './issueContent.ts'
import { IssueReportError, IssueReportGateway } from './issueReports.ts'
import {
  ingestUsageTelemetry,
  queryUsageTelemetrySummary,
  validateUsageTelemetryBatch
} from './telemetry.ts'
import {
  archiveDiagnosticReport,
  attachIssueUrlToGroup,
  getDiagnosticGroupDetail,
  getDiagnosticGroupIssueUrl,
  listDiagnosticGroups,
  UNCLEAN_EXIT_ISSUE_THRESHOLD,
  updateDiagnosticGroupStatus,
  type DiagnosticGroupStatus
} from './diagnosticsArchive.ts'
import {
  pushDiagnosticStatusToGitHub,
  syncDiagnosticStatusesFromGitHub,
  type IssueSyncResult
} from './issueStatusSync.ts'
import {
  changeAdminPassword,
  destroyAdminSession,
  ensureDefaultAdminUser,
  ensureReadOnlyAdminToken,
  formatSessionSetCookie,
  readSessionCookie,
  validateAdminSession,
  verifyAdminLogin
} from './adminAuth.ts'
import {
  buildAdminCnHeroDetail,
  buildAdminCnStatsExplorer,
  buildAdminOverview
} from './adminData.ts'

const LIMIT = 16 * 1024
const TELEMETRY_LIMIT = 4 * 1024
function constantTimeTokenEquals(actual: string, expected: string): boolean {
  const left = createHash('sha256').update(actual).digest()
  const right = createHash('sha256').update(expected).digest()
  return timingSafeEqual(left, right)
}
const uuid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
class HttpError extends Error {
  status: number
  constructor(status: number) {
    super('Request rejected')
    this.status = status
  }
}
function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}
function json(res: ServerResponse, status: number, payload: object): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(JSON.stringify(payload))
}
async function body(req: IncomingMessage, limit = LIMIT): Promise<unknown> {
  const raw = await new Promise<Buffer>((resolveBody, reject) => {
    let bytes = 0,
      oversized = Number(req.headers['content-length'] ?? 0) > limit
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      if (oversized) return
      bytes += chunk.length
      if (bytes > limit) {
        oversized = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () =>
      oversized ? reject(new HttpError(413)) : resolveBody(Buffer.concat(chunks))
    )
    req.on('error', () => reject(new HttpError(oversized ? 413 : 400)))
    req.on('aborted', () => reject(new HttpError(oversized ? 413 : 400)))
  })
  try {
    return JSON.parse(raw.toString('utf-8')) as unknown
  } catch {
    throw new HttpError(400)
  }
}
export function createCnStatsServer(
  config: Config,
  dependencies: { githubFetch?: typeof fetch } = {}
) {
  const db = openDatabase(config.dbPath),
    limiter = new RateLimiter()
  const diagnosticLimiter = new RateLimiter(10)
  const telemetryLimiter = new RateLimiter(60)
  const adminLoginLimiter = new RateLimiter(12)
  const adminBootstrap = ensureDefaultAdminUser(db, {
    dbPath: config.dbPath,
    defaultUsername: config.adminUsername,
    bootstrapFilePath: config.adminBootstrapFile
  })
  const adminReadOnly = ensureReadOnlyAdminToken(config.dbPath, config.adminReadToken)
  const uncleanExitThreshold = config.uncleanExitIssueThreshold ?? UNCLEAN_EXIT_ISSUE_THRESHOLD
  const diagnosticGateway = new IssueReportGateway(
    db,
    { token: config.diagnosticGithubToken },
    dependencies.githubFetch
  )
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 5000, maxHeaderSize: 8192 },
    (req, res) => {
      void route(req, res).catch((error) => {
        if (res.headersSent || res.destroyed) return
        const code =
          error instanceof HttpError || error instanceof IssueReportError ? error.status : 500
        if (error instanceof IssueReportError)
          res.setHeader('Retry-After', String(error.retryAfter))
        if (code === 413) res.setHeader('Connection', 'close')
        json(res, code, {
          ok: false,
          error: code === 500 ? 'Service unavailable' : 'Request rejected'
        })
      })
    }
  )
  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/api/v1/admin' || url.pathname === '/api/v1/admin/') {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405)
      res.writeHead(302, {
        Location: '/admin/',
        'Cache-Control': 'no-store'
      })
      res.end()
      return
    }
    if (url.pathname.startsWith('/api/v1/admin/')) {
      const adminSub = url.pathname.slice('/api/v1/admin/'.length)
      const isHttps =
        config.trustProxy &&
        String(req.headers['x-forwarded-proto'] ?? '')
          .toLowerCase()
          .startsWith('https')
      if (req.method === 'POST' && adminSub === 'login') {
        if (!adminLoginLimiter.allow(requestIp(req, config.trustProxy))) {
          res.setHeader('Retry-After', '3600')
          throw new HttpError(429)
        }
        const raw = await body(req, 2048)
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400)
        const payload = raw as Record<string, unknown>
        const username = typeof payload.username === 'string' ? payload.username.trim() : ''
        const password = typeof payload.password === 'string' ? payload.password : ''
        const verified = verifyAdminLogin(db, username, password)
        if (!verified) {
          json(res, 401, { ok: false, error: '账号或密码错误' })
          return
        }
        res.setHeader('Set-Cookie', formatSessionSetCookie(verified.token, isHttps))
        json(res, 200, { ok: true, session: verified.session })
        return
      }
      if (req.method === 'POST' && adminSub === 'logout') {
        destroyAdminSession(db, readSessionCookie(req.headers.cookie))
        res.setHeader('Set-Cookie', formatSessionSetCookie(null, isHttps))
        json(res, 200, { ok: true })
        return
      }
      const token = readSessionCookie(req.headers.cookie)
      const session = validateAdminSession(db, token)
      const authHeader = req.headers.authorization ?? ''
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
      const hasReadOnlyBearer = Boolean(
        req.method === 'GET' &&
        bearer &&
        adminReadOnly.token &&
        constantTimeTokenEquals(bearer, adminReadOnly.token)
      )
      if (!session && !hasReadOnlyBearer) {
        json(res, 401, { ok: false, error: '请先登录管理员账号' })
        return
      }
      if (req.method === 'GET' && adminSub === 'me') {
        if (!session) {
          json(res, 401, { ok: false, error: '只读 Token 不支持会话端点' })
          return
        }
        json(res, 200, { ok: true, session })
        return
      }
      if (req.method === 'POST' && adminSub === 'change-password') {
        if (!session) {
          json(res, 403, { ok: false, error: '只读 Token 禁止修改密码' })
          return
        }
        const raw = await body(req, 2048)
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400)
        const payload = raw as Record<string, unknown>
        const result = changeAdminPassword(
          db,
          session.username,
          typeof payload.currentPassword === 'string' ? payload.currentPassword : '',
          typeof payload.newPassword === 'string' ? payload.newPassword : '',
          adminBootstrap.bootstrapFilePath,
          token
        )
        if (!result.ok) {
          json(res, 400, { ok: false, error: result.error })
          return
        }
        json(res, 200, { ok: true })
        return
      }
      if (req.method === 'GET' && adminSub === 'overview') {
        const days = Number(url.searchParams.get('days') ?? 14)
        json(res, 200, buildAdminOverview(db, config.dbPath, days, config.minLatestMatches))
        return
      }
      if (req.method === 'GET' && adminSub === 'diagnostics') {
        json(
          res,
          200,
          listDiagnosticGroups(db, {
            status: url.searchParams.get('status') || undefined,
            category: url.searchParams.get('category') || undefined,
            version: url.searchParams.get('version') || undefined,
            search: url.searchParams.get('search') || undefined,
            limit: Number(url.searchParams.get('limit') ?? 80)
          })
        )
        return
      }
      if (req.method === 'GET' && adminSub === 'diagnostics/detail') {
        const groupKey = url.searchParams.get('groupKey') ?? ''
        const detail = groupKey ? getDiagnosticGroupDetail(db, groupKey) : null
        if (!detail) throw new HttpError(404)
        json(res, 200, detail)
        return
      }
      if (req.method === 'POST' && adminSub === 'diagnostics/status') {
        if (!session) {
          json(res, 403, { ok: false, error: '只读 Token 禁止修改状态' })
          return
        }
        const raw = await body(req, 2048)
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400)
        const payload = raw as Record<string, unknown>
        const groupKey = typeof payload.groupKey === 'string' ? payload.groupKey : ''
        const status = typeof payload.status === 'string' ? payload.status : ''
        if (!groupKey || !['open', 'resolved', 'ignored'].includes(status)) throw new HttpError(400)
        const nextStatus = status as DiagnosticGroupStatus
        const updated = updateDiagnosticGroupStatus(db, groupKey, nextStatus)
        if (!updated) throw new HttpError(404)
        const issueUrl = getDiagnosticGroupIssueUrl(db, groupKey)
        const pushResult = await pushDiagnosticStatusToGitHub(issueUrl, nextStatus, {
          token: config.diagnosticGithubToken,
          fetcher: dependencies.githubFetch
        })
        json(res, 200, {
          ok: true,
          githubSynced: pushResult.synced,
          ...(pushResult.issueNumber !== undefined ? { issueNumber: pushResult.issueNumber } : {})
        })
        return
      }
      if (req.method === 'POST' && adminSub === 'diagnostics/sync-issues') {
        if (!session) {
          json(res, 403, { ok: false, error: '只读 Token 禁止触发同步' })
          return
        }
        const result = await runIssueStatusSync()
        json(res, 200, {
          ok: result.ok,
          checked: result.checked,
          updated: result.updated,
          ...(result.skipped ? { skipped: result.skipped } : {})
        })
        return
      }
      if (req.method === 'GET' && adminSub === 'telemetry') {
        const days = Number(url.searchParams.get('days') ?? 14)
        json(res, 200, queryUsageTelemetrySummary(db, days))
        return
      }
      if (req.method === 'GET' && adminSub === 'cn-stats') {
        json(
          res,
          200,
          buildAdminCnStatsExplorer(
            db,
            config.outDir,
            url.searchParams.get('patch') || undefined,
            url.searchParams.get('hero') || undefined,
            config.minLatestMatches
          )
        )
        return
      }
      if (req.method === 'GET' && adminSub === 'cn-stats/hero') {
        const heroId = url.searchParams.get('heroId') ?? ''
        const detail = buildAdminCnHeroDetail(
          db,
          config.outDir,
          heroId,
          url.searchParams.get('patch') || undefined
        )
        if (!detail) throw new HttpError(404)
        json(res, 200, detail)
        return
      }
      throw new HttpError(404)
    }
    if (req.method === 'POST' && url.pathname === '/api/v1/diagnostics/issues') {
      if (!diagnosticLimiter.allow(requestIp(req, config.trustProxy))) {
        res.setHeader('Retry-After', '3600')
        throw new HttpError(429)
      }
      if (
        !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '') ||
        req.headers['content-encoding']
      )
        throw new HttpError(400)
      const report = parseIssueReport(await body(req, 128 * 1024))
      if (!report) throw new HttpError(400)
      const archived = archiveDiagnosticReport(db, report)
      const supportsArchiveReceipt = req.headers['x-hexbuddy-diag-archive'] === '1'
      if (
        supportsArchiveReceipt &&
        report.kind === 'automatic' &&
        report.category === 'unclean-exit' &&
        !archived.issueUrl &&
        archived.uniqueClients < uncleanExitThreshold
      ) {
        json(res, 200, {
          ok: true,
          reportId: report.reportId,
          archived: true,
          duplicate: false,
          logsTruncated: false
        })
        return
      }
      const result = await diagnosticGateway.submit(report)
      attachIssueUrlToGroup(db, archived.groupKey, report.reportId, result.issueUrl)
      json(res, 200, {
        ok: true,
        reportId: report.reportId,
        ...(supportsArchiveReceipt ? { archived: true } : {}),
        ...result
      })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/v1/telemetry/events') {
      if (!telemetryLimiter.allow(requestIp(req, config.trustProxy))) {
        res.setHeader('Retry-After', '3600')
        throw new HttpError(429)
      }
      if (!uuid(req.headers['x-hexbuddy-client'])) throw new HttpError(400)
      if (
        !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '') ||
        req.headers['content-encoding']
      )
        throw new HttpError(400)
      const batch = validateUsageTelemetryBatch(await body(req, TELEMETRY_LIMIT))
      if (!batch) throw new HttpError(400)
      const result = ingestUsageTelemetry(db, batch, req.headers['x-hexbuddy-client'])
      if (result === 'quota') {
        res.setHeader('Retry-After', '86400')
        throw new HttpError(429)
      }
      json(res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/v1/matches/ingest') {
      if (!limiter.allow(requestIp(req, config.trustProxy))) {
        res.setHeader('Retry-After', '3600')
        throw new HttpError(429)
      }
      if (!uuid(req.headers['x-hexbuddy-client'])) throw new HttpError(400)
      if (
        !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '') ||
        req.headers['content-encoding']
      )
        throw new HttpError(400)
      const match = validateMatch(await body(req))
      if (!match) throw new HttpError(400)
      const result = ingest(db, match, req.headers['x-hexbuddy-client'])
      if (result === 'quota') {
        res.setHeader('Retry-After', '86400')
        throw new HttpError(429)
      }
      json(res, 200, { ok: true, deduplicated: result === 'duplicate' })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405)
    if (url.pathname === '/api/v1/telemetry/summary') {
      if (!config.telemetryReadToken) throw new HttpError(404)
      const authHeader = req.headers.authorization ?? ''
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
      if (!bearer || !constantTimeTokenEquals(bearer, config.telemetryReadToken)) {
        res.setHeader('WWW-Authenticate', 'Bearer')
        throw new HttpError(401)
      }
      const daysParam = Number(url.searchParams.get('days') ?? 14)
      json(res, 200, queryUsageTelemetrySummary(db, daysParam))
      return
    }
    if (url.pathname === '/api/v1/health') {
      const patches = latestPatches(db, undefined, config.minLatestMatches).map((patch) => ({
        patch,
        matchesCount: Number(
          db.prepare('SELECT count(*) AS n FROM matches WHERE patch=?').get(patch)?.n ?? 0
        )
      }))
      const active = selectActivePatch(patches, config.minLatestMatches)
      json(res, 200, {
        ok: true,
        schemaVersion: 1,
        patch: active?.patch ?? null,
        matchesCount: active?.matchesCount ?? 0,
        activePatch: active?.patch ?? null,
        latestPatch: patches[0]?.patch ?? null,
        catalogPatch: CATALOG_PATCH,
        totalMatchesCount: patches.reduce((total, row) => total + row.matchesCount, 0),
        patches,
        ingestFeatures: ['skillOrder', 'decisionPath'],
        overlayFeatures: [
          'styleAugmentItems',
          'heroSkillOrders',
          'heroStyleBuilds',
          'heroDecisions'
        ]
      })
      return
    }
    const name = url.pathname.slice('/api/v1/stats/'.length)
    if (
      !url.pathname.startsWith('/api/v1/stats/') ||
      !(
        name === 'latest.json' ||
        name === 'summary.json' ||
        name === 'index.json' ||
        /^\d{2}\.\d{1,2}\/(?:cn-overlay|summary)\.json$/.test(name)
      )
    )
      throw new HttpError(404)
    const useGzip = (req.headers['accept-encoding'] ?? '').split(',').some((encoding) => {
      const match = encoding.trim().match(/^gzip(?:\s*;\s*q=(0(?:\.\d{1,3})?|1(?:\.0{1,3})?))?$/i)
      return Boolean(match && Number(match[1] ?? 1) > 0)
    })
    let bytes: Buffer
    const overlay = name === 'latest.json' || name.endsWith('cn-overlay.json')
    const extended = req.headers['x-hexbuddy-stats-features'] === 'styleAugmentItems'
    const skillOrders = req.headers['x-hexbuddy-stats-features-v2'] === 'heroSkillOrders'
    const decisions = req.headers['x-hexbuddy-stats-features-v4'] === 'heroDecisions'
    const styleBuilds =
      decisions || req.headers['x-hexbuddy-stats-features-v3'] === 'heroStyleBuilds'
    const representation = overlay
      ? decisions
        ? '.v4'
        : styleBuilds
          ? '.v3'
          : skillOrders
            ? '.v2'
            : extended
              ? '.v1'
              : '.legacy'
      : ''
    const suffix = useGzip ? '.gz' : ''
    try {
      bytes = await readFile(join(config.outDir, `${name}${representation}${suffix}`))
    } catch (error) {
      if (!overlay || !hasErrorCode(error, 'ENOENT')) throw new HttpError(404)
      // During a rolling upgrade before the first .v4 aggregation finishes, fall back to the
      // highest available representation (.v3 -> .v2 -> .v1 -> base) before stripping fields.
      const fallbackOrder = ['.v4', '.v3', '.v2', '.v1', '']
      const startIndex = Math.max(0, fallbackOrder.indexOf(representation) + 1)
      let fallbackBytes: Buffer | null = null
      for (const candidate of fallbackOrder.slice(startIndex)) {
        try {
          fallbackBytes = await readFile(join(config.outDir, `${name}${candidate}${suffix}`))
          break
        } catch {}
      }
      if (!fallbackBytes) throw new HttpError(404)
      try {
        const payload = JSON.parse(
          (useGzip ? gunzipSync(fallbackBytes) : fallbackBytes).toString('utf8')
        ) as Record<string, unknown>
        if (!decisions) delete payload.heroDecisions
        if (!styleBuilds) delete payload.heroStyleBuilds
        if (!skillOrders && !styleBuilds) delete payload.heroSkillOrders
        if (!extended && !skillOrders && !styleBuilds) delete payload.styleAugmentItems
        const compatible = Buffer.from(JSON.stringify(payload))
        bytes = useGzip ? gzipSync(compatible) : compatible
      } catch {
        throw new HttpError(404)
      }
    }
    const etag = `"${createHash('sha256').update(bytes).digest('hex')}"`
    res.setHeader('ETag', etag)
    res.setHeader(
      'Cache-Control',
      `public, max-age=${name.endsWith('summary.json') || name === 'index.json' ? 300 : 1800}`
    )
    res.setHeader(
      'Vary',
      `Accept-Encoding${overlay ? ', X-HexBuddy-Stats-Features, X-HexBuddy-Stats-Features-V2, X-HexBuddy-Stats-Features-V3, X-HexBuddy-Stats-Features-V4' : ''}`
    )
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (useGzip) res.setHeader('Content-Encoding', 'gzip')
    if (
      req.headers['if-none-match']
        ?.split(',')
        .map((x) => x.trim().replace(/^W\//, ''))
        .includes(etag)
    ) {
      res.writeHead(304)
      res.end()
      return
    }
    res.setHeader('Content-Length', bytes.length)
    res.writeHead(200)
    res.end(req.method === 'HEAD' ? undefined : bytes)
  }
  let aggregation: Promise<void> | null = null
  let issueSync: Promise<IssueSyncResult> | null = null
  let stopping = false
  const runAggregation = (): Promise<void> => {
    if (aggregation || stopping) return aggregation ?? Promise.resolve()
    aggregation = (async () => {
      const reader = new DatabaseSync(config.dbPath, { readOnly: true })
      reader.exec('PRAGMA busy_timeout=3000; PRAGMA cache_size=-512; PRAGMA temp_store=FILE; BEGIN')
      reader.prepare('SELECT 1 FROM matches LIMIT 1').get()
      try {
        await aggregate(reader, config.outDir, () => stopping, config.minLatestMatches)
      } finally {
        reader.exec('ROLLBACK')
        reader.close()
      }
      // Recompute retention from the writer: newer patches can arrive while the reader yields.
      if (!stopping) pruneOldMatches(db, undefined, config.minLatestMatches)
    })().finally(() => {
      aggregation = null
    })
    return aggregation
  }
  const backgroundAggregate = () =>
    void runAggregation().catch(() =>
      console.error('[cn-stats] Aggregation unavailable; previous snapshot retained')
    )
  const runIssueStatusSync = (): Promise<IssueSyncResult> => {
    if (stopping) {
      return Promise.resolve({ ok: false, checked: 0, updated: 0, changes: [] })
    }
    if (issueSync) return issueSync
    issueSync = syncDiagnosticStatusesFromGitHub(db, {
      token: config.diagnosticGithubToken,
      fetcher: dependencies.githubFetch
    }).finally(() => {
      issueSync = null
    })
    return issueSync
  }
  const backgroundIssueSync = () =>
    void runIssueStatusSync()
      .then((result) => {
        if (result.updated > 0) {
          console.log(
            JSON.stringify({
              issueStatusSync: { checked: result.checked, updated: result.updated }
            })
          )
        }
      })
      .catch(() =>
        console.error('[cn-stats] GitHub issue status sync unavailable; will retry next interval')
      )
  const timer = setInterval(backgroundAggregate, config.aggregateIntervalMs)
  timer.unref()
  const issueSyncTimer = setInterval(backgroundIssueSync, config.issueSyncIntervalMs ?? 600_000)
  issueSyncTimer.unref()
  async function close(): Promise<void> {
    stopping = true
    clearInterval(timer)
    clearInterval(issueSyncTimer)
    server.closeIdleConnections()
    await new Promise<void>((resolveClose, reject) =>
      server.close((error) => (error ? reject(error) : resolveClose()))
    )
    await aggregation?.catch(() => {})
    await issueSync?.catch(() => {})
    limiter.clear()
    diagnosticLimiter.clear()
    telemetryLimiter.clear()
    adminLoginLimiter.clear()
    await diagnosticGateway.close()
    db.close()
  }
  return {
    server,
    db,
    close,
    runAggregation,
    backgroundAggregate,
    runIssueStatusSync,
    backgroundIssueSync
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.umask(0o077)
  const config = loadConfig(),
    service = createCnStatsServer(config)
  service.server.listen(config.port, config.host, () => {
    const address = service.server.address()
    console.log(
      JSON.stringify({ listening: typeof address === 'object' ? address?.port : config.port })
    )
    service.backgroundAggregate()
    const initialIssueSync = setTimeout(() => service.backgroundIssueSync(), 5_000)
    initialIssueSync.unref()
  })
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.once(signal, () => {
      void service.close().then(() => process.exit(0))
    })
}
