export const DIAGNOSTIC_REPORT_ENDPOINT = 'https://hex.000328.xyz/api/v1/diagnostics/issues'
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
  memoryRssMb?: number
}
export interface DiagnosticReportRuntime {
  connectionMode?: string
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
  issueUrl: string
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

function selectedText(sourceValue: unknown, keys: string[]): Record<string, string> {
  const source = asRecord(sourceValue)
  const result: Record<string, string> = {}
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string') result[key] = sanitizeDiagnosticReportText(value, 500)
  }
  return result
}

export function sanitizeDiagnosticReportDiagnostics(value: unknown): DiagnosticReportDiagnostics {
  const source = asRecord(value)
  const environment = {
    ...selectedText(source.environment, ['platform', 'arch']),
    ...selectedNumbers(source.environment, ['memoryRssMb'])
  }
  const runtime = selectedText(source.runtime, [
    'connectionMode',
    'ocrEngineSummary',
    'datasetSummary',
    'cnSkillTimelineSummary'
  ])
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
  const rawLogs = Array.isArray(source.recentLogs) ? source.recentLogs : []
  let truncated = source.logsTruncated === true || rawLogs.length > 80
  const recentLogs: string[] = []
  for (const line of rawLogs.slice(-80)) {
    if (
      typeof line !== 'string' ||
      /raw[\s_-]*(?:ocr|text)|ocr[\s_-]*(?:raw|text|result)|screenshot|image[\s_-]*base64|data:image|识别原文|OCR原文/i.test(
        line
      )
    ) {
      truncated = true
      continue
    }
    const clean = sanitizeDiagnosticReportText(line, Number.MAX_SAFE_INTEGER)
    const limited = truncateDiagnosticReportText(clean, 1600)
    if (limited !== clean) truncated = true
    if (limited) recentLogs.push(limited)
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
