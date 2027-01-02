import { createHash, randomUUID } from 'node:crypto'
import {
  DIAGNOSTIC_REPORT_FLUSH_INTERVAL_MS,
  DIAGNOSTIC_REPORT_MAX_JSON_BYTES,
  DIAGNOSTIC_REPORT_PREVIEW_TTL_MS,
  DIAGNOSTIC_REPORT_QUEUE_LIMIT,
  DIAGNOSTIC_REPORT_RETRY_BASE_MS,
  DIAGNOSTIC_REPORT_RETRY_MAX_MS,
  DIAGNOSTIC_REPORT_TTL_MS,
  diagnosticReportUtf8Bytes,
  sanitizeDiagnosticReportDiagnostics,
  sanitizeDiagnosticReportText,
  type DiagnosticReportActionResult,
  type DiagnosticReportCategory,
  type DiagnosticReportDiagnostics,
  type DiagnosticReportManualSubmission,
  type DiagnosticReportPayload,
  type DiagnosticReportPreview,
  type DiagnosticReportServiceOptions,
  type DiagnosticReportStatus
} from '@shared/diagnosticReports'
import {
  DiagnosticReportStore,
  reportVersion,
  type DiagnosticReportHistory,
  type QueuedDiagnosticReport
} from './reportStore'
import {
  DiagnosticTransportError,
  isDiagnosticReportIssueUrl,
  sendDiagnosticReport
} from './reportTransport'

export type { DiagnosticReportServiceOptions } from '@shared/diagnosticReports'

type Cancellation = 'blocked' | 'revoked' | 'cleared' | 'stopped'
interface InFlightReport {
  entry: QueuedDiagnosticReport
  controller: AbortController
  cancellation?: Cancellation
}

function frozenClone<Value>(value: Value): Value {
  const clone = JSON.parse(JSON.stringify(value)) as Value
  const freeze = (item: unknown): void => {
    if (typeof item !== 'object' || item === null) return
    Object.values(item).forEach(freeze)
    Object.freeze(item)
  }
  freeze(clone)
  return clone
}

export function diagnosticReportFingerprint(
  category: DiagnosticReportCategory,
  reason?: unknown
): string {
  let message = ''
  try {
    if (reason instanceof Error) message = reason.name + ': ' + reason.message
    else if (typeof reason === 'string') message = reason
    message = sanitizeDiagnosticReportText(message, 4000)
      .replace(/\b\d{4}-\d{2}-\d{2}[T ][\d:.+-]+Z?\b/g, '<time>')
      .replace(/\b0x[\da-f]+\b/gi, '<address>')
      .replace(/\d+/g, '#')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  } catch {
    message = ''
  }
  return createHash('sha256')
    .update(category + '\n' + message)
    .digest('hex')
}

const SYSTEM_BOOT_MARGIN_MS = 5_000
/** Minimum wall-clock minus awake-clock gap indicating Windows Fast Startup / hibernation / OS power-off. */
const SYSTEM_OFFLINE_GAP_MS = 30_000

export class DiagnosticReportService {
  private store: DiagnosticReportStore | null = null
  private ready = false
  private stopped = false
  private suspended = false
  private initialization: Promise<void> | null = null
  private automaticConsent = false
  private lifecycle = 0
  private consentRevision = 0
  private previewRevision = 0
  private currentVersion = '0.0.0'
  private queue: QueuedDiagnosticReport[] = []
  private snapshot = sanitizeDiagnosticReportDiagnostics({})
  private session: QueuedDiagnosticReport | null = null
  private history: DiagnosticReportHistory = {}
  private lastError: string | undefined
  private previewEntry: { payload: DiagnosticReportPayload; expiresAt: number } | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private snapshotRefresh: Promise<void> | null = null
  private flushPromise: Promise<DiagnosticReportActionResult> | null = null
  private inFlight: InFlightReport | null = null
  private completed = new Map<string, DiagnosticReportActionResult>()

  constructor(private readonly options: DiagnosticReportServiceOptions) {}

  async init(): Promise<void> {
    if (this.ready || this.stopped) return
    if (this.initialization) return this.initialization
    this.initialization = this.initialize().finally(() => {
      this.initialization = null
    })
    return this.initialization
  }

  private async initialize(): Promise<void> {
    const lifecycle = this.lifecycle
    try {
      const store = new DiagnosticReportStore(this.options.directory(), (message) =>
        this.log(message)
      )
      const saved = store.load(this.now())
      this.store = store
      this.currentVersion = reportVersion(this.options.version())
      this.automaticConsent = this.enabled()
      this.queue = saved.queue.filter(
        (entry) => entry.payload.kind === 'manual' || this.automaticConsent
      )
      const interruptedReport =
        this.automaticConsent &&
        saved.marker &&
        !this.shouldIgnoreStaleUncleanExit(
          saved.marker,
          saved.markerUpdatedAt,
          saved.markerUnbiasedUptimeMs
        )
          ? saved.marker
          : null
      if (isDiagnosticReportIssueUrl(saved.history.lastIssueUrl))
        this.history.lastIssueUrl = saved.history.lastIssueUrl
      if (
        typeof saved.history.lastSubmittedAt === 'number' &&
        Number.isFinite(saved.history.lastSubmittedAt) &&
        saved.history.lastSubmittedAt >= 0 &&
        saved.history.lastSubmittedAt <= this.now()
      ) {
        this.history.lastSubmittedAt = saved.history.lastSubmittedAt
      }
      if (typeof saved.history.logsTruncated === 'boolean')
        this.history.logsTruncated = saved.history.logsTruncated
      if (
        interruptedReport &&
        !this.queue.some((entry) => entry.payload.reportId === interruptedReport.payload.reportId)
      ) {
        this.queue.push(interruptedReport)
      }
      this.prune()
      store.save(this.queue, this.history)
      store.removeMarker()
      if (this.automaticConsent) {
        this.session = this.makeEntry('automatic', 'unclean-exit', this.snapshot)
        store.saveMarker(this.session, this.now(), this.unbiasedUptimeMs())
      }
      await this.refreshSnapshot()
      if (this.stopped || lifecycle !== this.lifecycle) return
      if (
        interruptedReport &&
        interruptedReport.payload.category === 'unclean-exit' &&
        this.snapshot.recentLogs.length > 0 &&
        this.queue.includes(interruptedReport)
      ) {
        const merged = [...interruptedReport.payload.diagnostics.recentLogs]
        const seen = new Set(merged)
        for (const line of this.snapshot.recentLogs) {
          if (!seen.has(line)) {
            seen.add(line)
            merged.push(line)
          }
        }
        interruptedReport.payload.diagnostics.recentLogs = merged
        this.trimPayloadToByteLimit(interruptedReport.payload)
        this.persist()
      }
      this.applyPreferences()
      this.ready = true
      this.timer = setInterval(() => {
        this.suspendIfBlocked()
        void this.refreshSnapshot()
        void this.flush()
      }, DIAGNOSTIC_REPORT_FLUSH_INTERVAL_MS)
      this.timer.unref?.()
    } catch {
      this.ready = false
      this.store = null
      this.lastError = '本地诊断队列初始化失败，上报保持暂停。'
      this.log(this.lastError)
      throw new Error(this.lastError)
    }
  }

  status(): DiagnosticReportStatus {
    if (this.previewEntry && this.previewEntry.expiresAt <= this.now()) this.previewEntry = null
    const pending = this.queue.filter(
      (entry) =>
        this.now() - entry.createdAt < DIAGNOSTIC_REPORT_TTL_MS &&
        (entry.payload.kind === 'manual' || this.enabled())
    )
    return {
      ...this.history,
      pendingCount: pending.length,
      automaticPendingCount: pending.filter((entry) => entry.payload.kind === 'automatic').length,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      isSending: this.inFlight !== null
    }
  }

  async preview(description: string): Promise<DiagnosticReportPreview> {
    if (!this.ready || this.stopped) throw new Error('诊断服务尚未就绪，请稍后重试。')
    const revision = ++this.previewRevision
    this.previewEntry = null
    const lifecycle = this.lifecycle
    const createdAt = this.now()
    let diagnostics: DiagnosticReportDiagnostics
    try {
      diagnostics = sanitizeDiagnosticReportDiagnostics(await this.options.buildDiagnostics())
    } catch {
      throw new Error('无法生成诊断预览，请稍后重试。')
    }
    if (
      !this.ready ||
      this.stopped ||
      lifecycle !== this.lifecycle ||
      revision !== this.previewRevision
    ) {
      throw new Error('诊断预览已失效，请重新预览。')
    }
    const entry = this.makeEntry(
      'manual',
      'user-report',
      diagnostics,
      typeof description === 'string' ? sanitizeDiagnosticReportText(description, 2000) : ''
    )
    const expiresAt = createdAt + DIAGNOSTIC_REPORT_PREVIEW_TTL_MS
    this.previewEntry = { payload: frozenClone(entry.payload), expiresAt }
    return frozenClone({
      reportId: entry.payload.reportId,
      description: entry.payload.description ?? '',
      diagnostics: { ...entry.payload.diagnostics },
      expiresAt
    })
  }

  async submitManual(
    input: DiagnosticReportManualSubmission
  ): Promise<DiagnosticReportActionResult> {
    if (!this.ready || this.stopped) return { ok: false, message: '诊断服务尚未就绪，请稍后重试。' }
    if (!input || input.consent !== true)
      return { ok: false, message: '请明确同意提交本次脱敏诊断后再发送。' }
    const preview = this.previewEntry
    if (
      !preview ||
      preview.payload.reportId !== input.reportId ||
      preview.expiresAt <= this.now()
    ) {
      return { ok: false, message: '诊断预览已失效，请重新预览并确认。' }
    }
    this.previewEntry = null
    const entry = {
      payload: JSON.parse(JSON.stringify(preview.payload)) as DiagnosticReportPayload,
      createdAt: this.now(),
      attempts: 0,
      nextAttemptAt: 0
    }
    this.enqueue(entry)
    if (!this.persist())
      return { ok: false, message: '诊断未能保存，请重新预览后重试。', queued: true }
    const result = await this.flush()
    return (
      this.completed.get(input.reportId) ?? {
        ok: result.ok,
        queued: this.queue.some((pending) => pending.payload.reportId === input.reportId),
        message: this.queue.some((pending) => pending.payload.reportId === input.reportId)
          ? '本次诊断已保存在本地，待允许联网时自动重试。'
          : result.message
      }
    )
  }

  capture(category: DiagnosticReportCategory, reason?: unknown): void {
    if (
      !this.ready ||
      this.stopped ||
      !this.enabled() ||
      category === 'user-report' ||
      !['unclean-exit', 'renderer-crash', 'uncaught-exception', 'unhandled-rejection'].includes(
        category
      )
    )
      return
    try {
      this.applyPreferences()
      this.prune()
      const diagnostics = sanitizeDiagnosticReportDiagnostics(this.snapshot)
      diagnostics.summary = { fingerprint: diagnosticReportFingerprint(category, reason) }
      const duplicate = this.queue.find(
        (entry) =>
          entry.payload.kind === 'automatic' &&
          entry.payload.category === category &&
          entry.payload.version === this.currentVersion &&
          entry.payload.diagnostics.summary.fingerprint === diagnostics.summary.fingerprint
      )
      if (duplicate) {
        this.session = duplicate
        this.saveMarker()
        this.persist()
        return
      }
      let detail = category as string
      if (reason instanceof Error) detail += ': ' + (reason.stack || reason.message)
      else if (typeof reason === 'string') detail += ': ' + reason
      diagnostics.recentLogs.push(sanitizeDiagnosticReportText(detail, 1600))
      const entry = this.makeEntry('automatic', category, diagnostics)
      this.enqueue(entry)
      this.session = entry
      this.saveMarker()
      if (this.persist()) void this.flush()
    } catch {
      this.lastError = '自动诊断未能保存，将保留已有本地记录。'
      this.log(this.lastError)
    }
  }

  async refreshNow(): Promise<void> {
    if (!this.ready || this.stopped) return
    await this.refreshSnapshot()
  }

  async preferencesChanged(): Promise<void> {
    if (!this.ready || this.stopped) return
    this.applyPreferences()
    if (this.automaticConsent) await this.refreshSnapshot()
  }

  suspendIfBlocked(): void {
    if (!this.inFlight || this.inFlight.controller.signal.aborted) return
    if (this.inFlight.entry.payload.kind === 'automatic' && !this.enabled()) this.cancel('revoked')
    else if (this.blocked()) this.cancel('blocked')
  }

  async flush(): Promise<DiagnosticReportActionResult> {
    if (!this.ready || this.stopped) return { ok: false, message: '诊断服务尚未就绪，上报已暂停。' }
    if (this.flushPromise) return this.flushPromise
    this.flushPromise = this.flushQueue().finally(() => {
      this.flushPromise = null
    })
    return this.flushPromise
  }

  async clear(): Promise<DiagnosticReportActionResult> {
    if (!this.ready || this.stopped) return { ok: false, message: '诊断服务尚未就绪，请稍后重试。' }
    this.lifecycle++
    this.previewRevision++
    this.cancel('cleared')
    this.queue = []
    this.previewEntry = null
    this.session = null
    this.history = {}
    this.lastError = undefined
    this.completed.clear()
    const saved = this.persist()
    this.removeMarker()
    if (this.enabled()) {
      this.session = this.makeEntry('automatic', 'unclean-exit', this.snapshot)
      this.saveMarker()
    }
    if (!saved || this.lastError !== undefined)
      return { ok: false, message: '本地诊断记录未能完全清理，请检查目录权限后重试。' }
    return {
      ok: true,
      message: '本地待发队列已清空，已归档至服务器的记录不受影响。',
      queued: false
    }
  }

  suspendMarker(): void {
    if (!this.ready || this.stopped) return
    this.suspended = true
    if (this.session?.payload.category === 'unclean-exit' && !this.queue.includes(this.session)) {
      this.removeMarker()
    }
  }

  resumeMarker(): void {
    if (!this.ready || this.stopped) return
    this.suspended = false
    if (!this.automaticConsent || !this.enabled() || !this.store) return
    if (!this.session) this.session = this.makeEntry('automatic', 'unclean-exit', this.snapshot)
    this.saveMarker()
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    this.suspended = false
    this.ready = false
    this.lifecycle++
    this.previewRevision++
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.cancel('stopped')
    this.previewEntry = null
    this.session = null
    this.removeMarker()
  }

  private async flushQueue(): Promise<DiagnosticReportActionResult> {
    this.applyPreferences()
    this.prune()
    if (!this.persist())
      return {
        ok: false,
        message: '本地诊断队列无法保存，上报已暂停。',
        queued: this.queue.length > 0
      }
    let result: DiagnosticReportActionResult = {
      ok: true,
      message: this.queue.length ? '诊断已保存在本地，将按退避计划重试。' : '暂无待上报的诊断。',
      queued: this.queue.length > 0
    }
    for (const entry of [...this.queue]) {
      if (!this.ready || this.stopped) break
      if (!this.queue.includes(entry) || entry.nextAttemptAt > this.now()) continue
      if (this.blocked())
        return { ok: false, message: '选人或对局中已暂停诊断上报，报告保存在本地。', queued: true }
      if (entry.payload.kind === 'automatic' && !this.enabled()) {
        this.applyPreferences()
        continue
      }
      const request: InFlightReport = { entry, controller: new AbortController() }
      this.inFlight = request
      try {
        const receipt = await sendDiagnosticReport(
          this.options.fetcher ?? fetch,
          entry.payload,
          request.controller,
          this.now()
        )
        this.suspendIfBlocked()
        if (
          request.cancellation ||
          request.controller.signal.aborted ||
          !this.queue.includes(entry) ||
          !this.ready
        ) {
          return this.cancelledResult(request)
        }
        this.queue = this.queue.filter((pending) => pending !== entry)
        this.history = {
          ...(receipt.issueUrl
            ? { lastIssueUrl: receipt.issueUrl }
            : this.history.lastIssueUrl
              ? { lastIssueUrl: this.history.lastIssueUrl }
              : {}),
          lastSubmittedAt: this.now(),
          logsTruncated: receipt.logsTruncated || entry.payload.diagnostics.logsTruncated === true
        }
        this.lastError = undefined
        result = {
          ok: true,
          ...(receipt.issueUrl ? { issueUrl: receipt.issueUrl } : {}),
          queued: false,
          message: !receipt.issueUrl
            ? receipt.duplicate
              ? '该诊断报告已归档至服务器。'
              : this.history.logsTruncated
                ? '诊断已归档至服务器，日志已截断，已保留摘要与较新日志。'
                : '诊断已归档至服务器，感谢反馈。'
            : receipt.duplicate
              ? '已归并至已有 Issue，未追加本次日志。'
              : this.history.logsTruncated
                ? '诊断已提交，日志已截断，已保留摘要与较新日志。'
                : '诊断已提交至 GitHub Issue。'
        }
        this.completed.set(entry.payload.reportId, result)
        while (this.completed.size > DIAGNOSTIC_REPORT_QUEUE_LIMIT)
          this.completed.delete(this.completed.keys().next().value!)
        if (this.session?.payload.reportId === entry.payload.reportId && this.enabled()) {
          this.session = this.makeEntry('automatic', 'unclean-exit', this.snapshot)
          this.saveMarker()
        }
        this.persist()
      } catch (error) {
        if (request.cancellation || !this.queue.includes(entry) || !this.ready)
          return this.cancelledResult(request)
        entry.attempts = Math.min(20, entry.attempts + 1)
        const retryAfter = error instanceof DiagnosticTransportError ? error.retryAfterMs : 0
        const delay = Math.min(
          DIAGNOSTIC_REPORT_RETRY_MAX_MS,
          Math.max(
            retryAfter,
            DIAGNOSTIC_REPORT_RETRY_BASE_MS * 2 ** Math.min(16, entry.attempts - 1)
          )
        )
        entry.nextAttemptAt = this.now() + delay
        this.lastError =
          error instanceof DiagnosticTransportError ? error.feedback : '诊断上报失败，将稍后重试。'
        this.log(this.lastError)
        this.persist()
        return { ok: false, message: this.lastError, queued: true }
      } finally {
        if (this.inFlight === request) this.inFlight = null
      }
    }
    return { ...result, queued: this.queue.length > 0 }
  }

  private cancelledResult(request: InFlightReport): DiagnosticReportActionResult {
    const message =
      request.cancellation === 'revoked'
        ? '自动诊断授权已关闭，自动报告已删除。'
        : request.cancellation === 'cleared'
          ? '本地诊断报告已清除。'
          : request.cancellation === 'stopped'
            ? '诊断上报已停止，待发送报告保留在本地。'
            : '选人或对局中已暂停诊断上报。'
    return { ok: false, message, queued: this.queue.length > 0 }
  }

  private makeEntry(
    kind: DiagnosticReportPayload['kind'],
    category: DiagnosticReportCategory,
    diagnostics: DiagnosticReportDiagnostics,
    description?: string
  ): QueuedDiagnosticReport {
    if (!this.store) throw new Error('本地诊断队列尚未就绪。')
    const payload: DiagnosticReportPayload = {
      reportId: randomUUID(),
      installationId: this.store.installationId,
      kind,
      category,
      version: this.currentVersion,
      diagnostics: sanitizeDiagnosticReportDiagnostics(diagnostics),
      ...(description !== undefined ? { description } : {})
    }
    this.trimPayloadToByteLimit(payload)
    return { payload, createdAt: this.now(), attempts: 0, nextAttemptAt: 0 }
  }

  private trimPayloadToByteLimit(payload: DiagnosticReportPayload): void {
    const isChampSelectLog = (line: string): boolean =>
      /\[HUD-CHAMP\]|\[LCU\] ChampSelect\b/.test(line)
    const champSelectLogs = payload.diagnostics.recentLogs.filter(isChampSelectLog)
    const ordinaryLogs = payload.diagnostics.recentLogs.filter((line) => !isChampSelectLog(line))
    payload.diagnostics.recentLogs = [...champSelectLogs, ...ordinaryLogs]
    while (
      diagnosticReportUtf8Bytes(JSON.stringify(payload)) >= DIAGNOSTIC_REPORT_MAX_JSON_BYTES &&
      (ordinaryLogs.length > 0 || champSelectLogs.length > 0)
    ) {
      if (ordinaryLogs.length) ordinaryLogs.shift()
      else champSelectLogs.shift()
      payload.diagnostics.recentLogs = [...champSelectLogs, ...ordinaryLogs]
      payload.diagnostics.logsTruncated = true
    }
  }

  private enqueue(entry: QueuedDiagnosticReport): void {
    this.prune()
    this.queue.push(entry)
    while (this.queue.length > DIAGNOSTIC_REPORT_QUEUE_LIMIT) {
      let index = this.queue.findIndex(
        (pending) => pending !== this.inFlight?.entry && pending.payload.kind === 'automatic'
      )
      if (index < 0) index = this.queue.findIndex((pending) => pending !== this.inFlight?.entry)
      this.queue.splice(Math.max(0, index), 1)
    }
  }

  private prune(): void {
    const now = this.now()
    this.queue = this.queue
      .filter((entry) => entry.createdAt <= now && now - entry.createdAt < DIAGNOSTIC_REPORT_TTL_MS)
      .slice(-DIAGNOSTIC_REPORT_QUEUE_LIMIT)
  }

  private applyPreferences(): void {
    const enabled = this.enabled()
    if (enabled === this.automaticConsent) return
    this.automaticConsent = enabled
    this.consentRevision++
    if (!enabled) {
      if (this.inFlight?.entry.payload.kind === 'automatic') this.cancel('revoked')
      this.queue = this.queue.filter((entry) => entry.payload.kind === 'manual')
      this.session = null
      this.removeMarker()
    } else if (this.store) {
      this.session = this.makeEntry('automatic', 'unclean-exit', this.snapshot)
      this.saveMarker()
    }
    this.persist()
  }

  private async refreshSnapshot(): Promise<void> {
    if (this.stopped || !this.store) return
    if (this.snapshotRefresh) return this.snapshotRefresh
    const lifecycle = this.lifecycle
    const consentRevision = this.consentRevision
    const refresh = async (): Promise<void> => {
      try {
        const diagnostics = sanitizeDiagnosticReportDiagnostics(
          await this.options.buildDiagnostics()
        )
        if (
          this.stopped ||
          lifecycle !== this.lifecycle ||
          consentRevision !== this.consentRevision
        )
          return
        this.snapshot = diagnostics
        if (this.automaticConsent && this.enabled()) {
          if (!this.session) this.session = this.makeEntry('automatic', 'unclean-exit', diagnostics)
          if (
            this.session.payload.category === 'unclean-exit' &&
            !this.queue.includes(this.session)
          ) {
            this.session.payload.diagnostics = sanitizeDiagnosticReportDiagnostics(diagnostics)
            this.session.payload.diagnostics.summary = {
              fingerprint: diagnosticReportFingerprint('unclean-exit')
            }
          }
          this.saveMarker()
        }
      } catch {
        this.log('诊断摘要暂不可用，将保留已有脱敏快照。')
      }
    }
    this.snapshotRefresh = refresh().finally(() => {
      this.snapshotRefresh = null
    })
    return this.snapshotRefresh
  }

  private shouldIgnoreStaleUncleanExit(
    marker: QueuedDiagnosticReport,
    markerUpdatedAt: number | null,
    markerUnbiasedUptimeMs: number | null
  ): boolean {
    if (marker.payload.category !== 'unclean-exit') return false
    const markerPlatform = marker.payload.diagnostics.environment?.platform
    if (
      typeof markerPlatform === 'string' &&
      markerPlatform.length > 0 &&
      markerPlatform !== 'win32'
    ) {
      this.log(
        `已忽略非 Windows 开发环境残留退出标记（platform=${markerPlatform}），不作为闪退上报。`
      )
      return true
    }
    if (marker.payload.version !== this.currentVersion) {
      this.log(
        `已忽略跨版本残留退出标记（${marker.payload.version} -> ${this.currentVersion}），不作为闪退上报。`
      )
      return true
    }
    const systemBootAt = this.systemBootAt()
    const lastObservedAt = markerUpdatedAt ?? marker.createdAt
    if (systemBootAt !== null && lastObservedAt + SYSTEM_BOOT_MARGIN_MS < systemBootAt) {
      this.log('已忽略上次系统重启或关机前的残留退出标记，不作为闪退上报。')
      return true
    }
    const currentUnbiased = this.unbiasedUptimeMs()
    if (currentUnbiased !== null && markerUnbiasedUptimeMs !== null) {
      if (currentUnbiased + SYSTEM_BOOT_MARGIN_MS < markerUnbiasedUptimeMs) {
        this.log('已忽略上次系统重启前的残留退出标记，不作为闪退上报。')
        return true
      }
      const wallElapsed = this.now() - lastObservedAt
      const awakeElapsed = currentUnbiased - markerUnbiasedUptimeMs
      if (wallElapsed >= 0 && wallElapsed - awakeElapsed >= SYSTEM_OFFLINE_GAP_MS) {
        this.log('已忽略系统休眠或 Windows 快速启动关机前的残留退出标记，不作为闪退上报。')
        return true
      }
    }
    return false
  }

  private systemBootAt(): number | null {
    try {
      const value = this.options.systemBootAt?.()
      return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= this.now()
        ? value
        : null
    } catch {
      return null
    }
  }

  private unbiasedUptimeMs(): number | null {
    try {
      const value = this.options.unbiasedUptimeMs?.()
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
    } catch {
      return null
    }
  }

  private saveMarker(): void {
    if (!this.session || !this.store || !this.enabled() || this.stopped) return
    if (this.suspended && this.session.payload.category === 'unclean-exit') return
    try {
      this.store.saveMarker(this.session, this.now(), this.unbiasedUptimeMs())
    } catch {
      this.lastError = '本地故障恢复标记无法保存。'
      this.log(this.lastError)
    }
  }

  private removeMarker(): void {
    try {
      this.store?.removeMarker()
    } catch {
      this.lastError = '本地故障恢复标记无法删除，请检查目录权限。'
      this.log(this.lastError)
    }
  }

  private persist(): boolean {
    if (!this.store) return false
    try {
      this.store.save(this.queue, this.history)
      return true
    } catch {
      this.lastError = '本地诊断队列无法保存，请检查目录权限。'
      this.log(this.lastError)
      return false
    }
  }

  private cancel(reason: Cancellation): void {
    if (!this.inFlight) return
    this.inFlight.cancellation = reason
    this.inFlight.controller.abort()
  }

  private enabled(): boolean {
    try {
      return this.options.automaticEnabled() === true
    } catch {
      return false
    }
  }

  private blocked(): boolean {
    try {
      return this.options.networkBlocked() !== false
    } catch {
      return true
    }
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private log(message: string): void {
    try {
      this.options.log(message)
    } catch {}
  }
}
