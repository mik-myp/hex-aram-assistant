export const DIAGNOSTIC_REPORT_ENDPOINT = 'https://hex.vectio.cc/api/v1/diagnostics/issues'
export const DIAGNOSTIC_REPORT_MAX_JSON_BYTES = 96 * 1024
export const DIAGNOSTIC_REPORT_QUEUE_LIMIT = 10
export const DIAGNOSTIC_REPORT_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const DIAGNOSTIC_REPORT_PREVIEW_TTL_MS = 15 * 60 * 1000
export const DIAGNOSTIC_REPORT_FLUSH_INTERVAL_MS = 60 * 1000
export const DIAGNOSTIC_REPORT_REQUEST_TIMEOUT_MS = 45_000
export const DIAGNOSTIC_REPORT_RETRY_BASE_MS = 60 * 1000
export const DIAGNOSTIC_REPORT_RETRY_MAX_MS = 6 * 60 * 60 * 1000
export const DIAGNOSTIC_REPORT_ISSUE_URL_PATTERN =
  /^https:\/\/github\.com\/mik-myp\/hex-aram-assistant\/issues\/[1-9]\d*$/

export type DiagnosticReportKind = 'automatic' | 'manual'
export type DiagnosticReportCategory =
  | 'unclean-exit'
  | 'renderer-crash'
  | 'uncaught-exception'
  | 'unhandled-rejection'
  | 'user-report'
export interface DiagnosticReportEnvironment {
  platform?: string
  arch?: string
  distribution?: string
  displaysSummary?: string
  memoryRssMb?: number
}
export interface DiagnosticReportRuntime {
  isSelfElevated?: boolean
  leagueElevatedMismatch?: boolean
  exclusiveFullscreenSuspected?: boolean
  connectionMode?: string
  trackedWindowSummary?: string
  ocrEngineSummary?: string
  datasetSummary?: string
  cnSkillTimelineSummary?: string
}
export interface DiagnosticReportSummary {
  fingerprint?: string
}
export interface DiagnosticReportDiagnostics {
  environment: DiagnosticReportEnvironment
  runtime: DiagnosticReportRuntime
  summary: DiagnosticReportSummary
  ocrTelemetry: Record<string, number | string>
  perfTelemetry: Record<string, number>
  preferences?: Record<string, string | number | boolean>
  recentLogs: string[]
  logsTruncated?: boolean
}
export interface DiagnosticReportPayload {
  reportId: string
  installationId: string
  kind: DiagnosticReportKind
  category: DiagnosticReportCategory
  version: string
  description?: string
  diagnostics: DiagnosticReportDiagnostics
}
export interface DiagnosticReportPreview {
  reportId: string
  description: string
  diagnostics: Record<string, unknown>
  expiresAt: number
}
export interface DiagnosticReportStatus {
  pendingCount: number
  automaticPendingCount: number
  lastIssueUrl?: string
  lastError?: string
  lastSubmittedAt?: number
  logsTruncated?: boolean
  isSending: boolean
}
export interface DiagnosticReportActionResult {
  ok: boolean
  message: string
  issueUrl?: string
  queued?: boolean
}
export interface DiagnosticReportReceipt {
  ok: true
  reportId: string
  issueUrl?: string
  archived?: boolean
  duplicate: boolean
  logsTruncated: boolean
}

export interface DiagnosticReportManualSubmission {
  reportId: string
  consent: true
}

export interface DiagnosticReportServiceOptions {
  directory: () => string
  version: () => string
  automaticEnabled: () => boolean
  networkBlocked: () => boolean
  buildDiagnostics: () => Promise<Record<string, unknown>>
  log: (message: string) => void
  fetcher?: typeof fetch
  now?: () => number
  systemBootAt?: () => number | null
  /** Awake-only OS uptime in ms (excludes sleep/hibernate/Windows Fast Startup). */
  unbiasedUptimeMs?: () => number | null
}

export function diagnosticReportUtf8Bytes(input: string): number {
  let bytes = 0
  for (const character of input) {
    const codePoint = character.codePointAt(0) ?? 0
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4
  }
  return bytes
}

export function truncateDiagnosticReportText(input: string, maxCharacters: number): string {
  let result = ''
  let count = 0
  for (const character of input) {
    if (count >= maxCharacters) break
    result += character
    count++
  }
  return result
}

export function sanitizeDiagnosticReportText(input: string, maxCharacters = 1200): string {
  const sanitized = input
    .replace(/data:[^\s;,]+;base64,[^\s"'<>]*/gi, '<redacted-image>')
    .replace(/(?:https?|wss?|ftp|file):\/\/[^\s"'<>]+/gi, '<redacted-url>')
    // Preserve app-relative bundle paths and line numbers inside JS stack frames without leaking local directories.
    .replace(
      /(?:\\\\\?\\)?(?:[a-z]:[\\/]|\/)[^\r\n"'<>|]*?app\.asar[\\/]([^\r\n"'<>|)\s]+)/gi,
      (_match, rel: string) => `<app>/${rel.replace(/\\/g, '/')}`
    )
    .replace(
      /(?:\\\\\?\\)?[a-z]:[\\/][^\r\n"'<>|]*?(?=\s+(?:[\w-]+=|[a-z]:[\\/])|[\r\n"'<>|]|$)/gi,
      '<redacted-path>'
    )
    .replace(/\\\\[^\\/\s]+[\\/]+[^\r\n"'<>|]*/g, '<redacted-path>')
    .replace(/(^|[\s("'=])\/(?!\/)[^\s"'<>),;]+/gm, '$1<redacted-path>')
    .replace(
      /--(?:remoting-)?auth-token(?:=|\s+)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '<redacted-credential>'
    )
    .replace(
      /\b(?:authorization|proxy-authorization)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|(?:Bearer|Basic)\s+[^\s,;}]+|[^\s,;}]+)/gi,
      '<redacted-credential>'
    )
    .replace(/\b(?:bearer|basic)\s+[a-z\d._~+/-]+=*/gi, '<redacted-credential>')
    .replace(/\briot:[^\s"',;]+/gi, '<redacted-credential>')
    .replace(
      /\b(?:token|access[_-]?token|refresh[_-]?token|password|passwd|secret|api[_-]?key|client[_-]?secret|cookie|set-cookie|puuid|account[_-]?id|summoner[_-]?(?:name|id)|riot[_-]?id|install(?:ation)?[_-]?id|game[_-]?id|user[_-]?(?:name|id)|player[_-]?(?:name|id)|email)["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}"']+)/gi,
      '<redacted>'
    )
    .replace(/\b(?:[a-z0-9._%+-]+)@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '<redacted-account>')
    .replace(/\b(?:gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/g, '<redacted-token>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<redacted-ip>')
    .replace(/(?:\b[0-9a-f]{1,4}:){2,}[0-9a-f:]+|\[?::(?:1|ffff:[\da-f:.]+)?\]?/gi, '<redacted-ip>')
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
      '<redacted-id>'
    )
    .replace(/\b\d{7,}\b/g, '<redacted-id>')
    .replace(/\b[a-f0-9]{32,}\b/gi, '<redacted-id>')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  return truncateDiagnosticReportText(sanitized, maxCharacters)
}

const OCR_NUMBERS = [
  'iconFastHit',
  'iconFusionHit',
  'winrtAttempts',
  'winrtHits',
  'winrtEmpty',
  'winrtErrors',
  'tesseractTriggers',
  'tesseractHits',
  'tesseractEmpty',
  'tesseractFailures',
  'tesseractTimeouts'
]
const PERF_NUMBERS = [
  'elapsedSeconds',
  'gdiCaptureCount',
  'gdiAvgMs',
  'gdiP95Ms',
  'gdiMaxMs',
  'gdiBlackFrameCount',
  'desktopFallbackCount',
  'desktopFallbackAvgMs',
  'iconPassCount',
  'iconShortCircuitCount',
  'winrtOcrCount',
  'winrtAvgMs',
  'winrtP95Ms',
  'tesseractOcrCount',
  'ocrSkippedUnchangedCount',
  'hudBroadcastSentCount',
  'hudBroadcastSuppressedCount',
  'topmostRaiseCount',
  'hudBoundsResizeCount',
  'livePollCount',
  'livePollAvgMs',
  'lcuModePollCount',
  'lcuModeSkippedByLatchCount',
  'eventLoopLagP50Ms',
  'eventLoopLagP95Ms',
  'eventLoopLagMaxMs'
]
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/i
const MAX_REPORT_LOG_LINES = 240
const MAX_RETAINED_PERF_LOG_LINES = 2
const ALLOWED_DISTRIBUTIONS = new Set(['portable', 'setup-or-development'])
const ALLOWED_PREF_ENUMS: Record<string, ReadonlySet<string>> = {
  uiFontScale: new Set(['compact', 'comfortable', 'large']),
  overlayOpacity: new Set(['translucent', 'balanced', 'solid']),
  hudDensity: new Set(['compact', 'detailed']),
  ocrEngineMode: new Set(['auto', 'winrt', 'tesseract']),
  badgePosition: new Set(['top', 'bottom'])
}
const ALLOWED_PREF_BOOLS = [
  'enableBenchBadges',
  'enableThreePickBadges',
  'enableFountainStrip',
  'autoOcrOnMilestone',
  'minimizeToTray',
  'autoHideWhenUnfocused',
  'autoHideDuringCombat'
]

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function selectedNumbers(sourceValue: unknown, keys: string[]): Record<string, number> {
  const source = asRecord(sourceValue)
  const result: Record<string, number> = {}
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e12)
      result[key] = value
  }
  return result
}

function selectedBooleans(sourceValue: unknown, keys: string[]): Record<string, boolean> {
  const source = asRecord(sourceValue)
  const result: Record<string, boolean> = {}
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'boolean') result[key] = value
  }
  return result
}

function selectedText(sourceValue: unknown, keys: string[]): Record<string, string> {
  const source = asRecord(sourceValue)
  const result: Record<string, string> = {}
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string') result[key] = sanitizeDiagnosticReportText(value, 500)
  }
  return result
}

function formatSanitizedDisplays(envValue: unknown): string | undefined {
  const env = asRecord(envValue)
  if (typeof env.displaysSummary === 'string' && env.displaysSummary.trim()) {
    return sanitizeDiagnosticReportText(env.displaysSummary.trim(), 200)
  }
  if (!Array.isArray(env.displays) || env.displays.length === 0) return undefined
  const parts: string[] = []
  for (const item of env.displays.slice(0, 4)) {
    const d = asRecord(item)
    const width = d.width
    const height = d.height
    const scale = d.scalePercent
    const hz = d.displayFrequency
    if (
      typeof width === 'number' &&
      Number.isFinite(width) &&
      width > 0 &&
      width <= 32768 &&
      typeof height === 'number' &&
      Number.isFinite(height) &&
      height > 0 &&
      height <= 32768
    ) {
      const scaleText =
        typeof scale === 'number' && Number.isFinite(scale) && scale > 0 && scale <= 1000
          ? ` ${Math.round(scale)}%`
          : ''
      const hzText =
        typeof hz === 'number' && Number.isFinite(hz) && hz > 0 && hz <= 2000
          ? ` ${Math.round(hz)}Hz`
          : ''
      parts.push(`${Math.round(width)}x${Math.round(height)}${scaleText}${hzText}`)
    }
  }
  return parts.length ? parts.join(', ') : undefined
}

function sanitizeSafePreferences(
  value: unknown
): Record<string, string | number | boolean> | undefined {
  const source = asRecord(value)
  const result: Record<string, string | number | boolean> = {}
  for (const [key, allowed] of Object.entries(ALLOWED_PREF_ENUMS)) {
    const item = source[key]
    if (typeof item === 'string' && allowed.has(item)) result[key] = item
  }
  const hudScale = source.hudScale
  if (typeof hudScale === 'number' && Number.isFinite(hudScale) && hudScale >= 0.5 && hudScale <= 2)
    result.hudScale = Number(hudScale.toFixed(2))
  for (const key of ALLOWED_PREF_BOOLS) {
    const item = source[key]
    if (typeof item === 'boolean') result[key] = item
  }
  return Object.keys(result).length ? result : undefined
}

function isPerfLogLine(line: string): boolean {
  return /\[PERF\]\s/.test(line)
}

function compactPerfLogLine(line: string): string {
  const match = /^(\S+\s+\[PERF\])\s+(\{[\s\S]*\})$/.exec(line)
  if (!match) return line
  try {
    const parsed = asRecord(JSON.parse(match[2]))
    const num = (key: string): number | undefined => {
      const v = parsed[key]
      return typeof v === 'number' && Number.isFinite(v) ? v : undefined
    }
    const mode = typeof parsed.hudWindowMode === 'string' ? parsed.hudWindowMode : 'unknown'
    const recent = asRecord(parsed.recent60sCounts)
    const parts = [
      `elapsed=${num('elapsedSeconds') ?? 0}s`,
      `mode=${mode}`,
      `gdi=${num('gdiCaptureCount') ?? 0}(avg${num('gdiAvgMs') ?? 0}/p95=${num('gdiP95Ms') ?? 0}/max=${num('gdiMaxMs') ?? 0}ms)`,
      `ocr=${num('winrtOcrCount') ?? 0}(avg${num('winrtAvgMs') ?? 0}/p95=${num('winrtP95Ms') ?? 0}ms)`,
      `lag=p95:${num('eventLoopLagP95Ms') ?? 0}/max:${num('eventLoopLagMaxMs') ?? 0}ms`,
      `60s:gdi=${typeof recent.gdiCaptureCount === 'number' ? recent.gdiCaptureCount : 0},ocr=${typeof recent.winrtOcrCount === 'number' ? recent.winrtOcrCount : 0}`
    ]
    return `${match[1]} ${parts.join(' ')}`
  } catch {
    return line
  }
}

function collapseRepetitiveNoiseLogs(lines: readonly string[]): string[] {
  const collapsed: string[] = []
  let pendingTag = ''
  let pendingFirst = ''
  let pendingLastTs = ''
  let pendingCount = 0

  const flush = (): void => {
    if (!pendingCount) return
    collapsed.push(
      pendingCount === 1
        ? pendingFirst
        : `${pendingFirst} (x${pendingCount}${pendingLastTs ? `, last=${pendingLastTs}` : ''})`
    )
    pendingTag = ''
    pendingFirst = ''
    pendingLastTs = ''
    pendingCount = 0
  }

  for (const line of lines) {
    const noise = /^(\S+)\s+(\[OCR\] (?:not-foreground|mode-restricted))$/.exec(line)
    if (noise) {
      if (pendingTag === noise[2]) {
        pendingCount++
        pendingLastTs = noise[1].slice(11, 23) || noise[1]
      } else {
        flush()
        pendingTag = noise[2]
        pendingFirst = line
        pendingLastTs = ''
        pendingCount = 1
      }
      continue
    }
    flush()
    collapsed.push(line)
  }
  flush()
  return collapsed
}

export function sanitizeDiagnosticReportDiagnostics(value: unknown): DiagnosticReportDiagnostics {
  const source = asRecord(value)
  const rawEnv = asRecord(source.environment)
  const rawDist =
    typeof rawEnv.distribution === 'string'
      ? rawEnv.distribution
      : typeof source.distribution === 'string'
        ? source.distribution
        : undefined
  const displaysSummary = formatSanitizedDisplays(source.environment)
  const environment: DiagnosticReportEnvironment = {
    ...selectedText(source.environment, ['platform', 'arch']),
    ...(rawDist && ALLOWED_DISTRIBUTIONS.has(rawDist) ? { distribution: rawDist } : {}),
    ...(displaysSummary ? { displaysSummary } : {}),
    ...selectedNumbers(source.environment, ['memoryRssMb'])
  }
  const runtime: DiagnosticReportRuntime = {
    ...selectedBooleans(source.runtime, [
      'isSelfElevated',
      'leagueElevatedMismatch',
      'exclusiveFullscreenSuspected'
    ]),
    ...selectedText(source.runtime, [
      'connectionMode',
      'trackedWindowSummary',
      'ocrEngineSummary',
      'datasetSummary',
      'cnSkillTimelineSummary'
    ])
  }
  const fingerprint = asRecord(source.summary).fingerprint
  const summary =
    typeof fingerprint === 'string' && FINGERPRINT_PATTERN.test(fingerprint)
      ? { fingerprint: fingerprint.toLowerCase() }
      : {}
  const ocrTelemetry = {
    ...selectedNumbers(source.ocrTelemetry, OCR_NUMBERS),
    ...selectedText(source.ocrTelemetry, ['tesseractLangSource', 'lastIconShadow'])
  }
  const perfTelemetry = selectedNumbers(source.perfTelemetry, PERF_NUMBERS)
  const preferences = sanitizeSafePreferences(source.preferences)
  const rawLogs = Array.isArray(source.recentLogs) ? source.recentLogs : []
  const stringLogs = collapseRepetitiveNoiseLogs(
    rawLogs.filter((line): line is string => typeof line === 'string')
  )
  let truncated =
    source.logsTruncated === true ||
    stringLogs.length > MAX_REPORT_LOG_LINES ||
    (stringLogs.length < rawLogs.length && rawLogs.some((line) => typeof line !== 'string'))
  const recentLogs: string[] = []
  for (const line of stringLogs.slice(-MAX_REPORT_LOG_LINES)) {
    if (
      /raw[\s_-]*(?:ocr|text)|ocr[\s_-]*(?:raw|text|result)|screenshot|image[\s_-]*base64|data:image|识别原文|OCR原文/i.test(
        line
      )
    ) {
      truncated = true
      continue
    }
    const compacted = isPerfLogLine(line) ? compactPerfLogLine(line) : line
    const clean = sanitizeDiagnosticReportText(compacted, Number.MAX_SAFE_INTEGER)
    const limited = truncateDiagnosticReportText(clean, 1600)
    if (limited !== clean) truncated = true
    if (limited) recentLogs.push(limited)
  }
  const perfIndices: number[] = []
  recentLogs.forEach((line, index) => {
    if (isPerfLogLine(line)) perfIndices.push(index)
  })
  if (perfIndices.length > MAX_RETAINED_PERF_LOG_LINES) {
    const dropSet = new Set(perfIndices.slice(0, perfIndices.length - MAX_RETAINED_PERF_LOG_LINES))
    const filtered = recentLogs.filter((_line, index) => !dropSet.has(index))
    recentLogs.splice(0, recentLogs.length, ...filtered)
    truncated = true
  }
  const isChampSelectLog = (line: string): boolean =>
    /\[HUD-CHAMP\]|\[LCU\] ChampSelect\b/.test(line)
  const champSelectLogs = recentLogs.filter(isChampSelectLog)
  const ordinaryLogs = recentLogs.filter((line) => !isChampSelectLog(line))
  const result: DiagnosticReportDiagnostics = {
    environment,
    runtime,
    summary,
    ocrTelemetry,
    perfTelemetry,
    ...(preferences ? { preferences } : {}),
    recentLogs: [...champSelectLogs, ...ordinaryLogs]
  }
  if (truncated) result.logsTruncated = true
  while (
    diagnosticReportUtf8Bytes(JSON.stringify(result)) >=
      DIAGNOSTIC_REPORT_MAX_JSON_BYTES - 16 * 1024 &&
    (ordinaryLogs.length > 0 || champSelectLogs.length > 0)
  ) {
    if (ordinaryLogs.length) ordinaryLogs.shift()
    else champSelectLogs.shift()
    result.logsTruncated = true
    result.recentLogs = [...champSelectLogs, ...ordinaryLogs]
  }
  return result
}
