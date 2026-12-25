import { createHash } from 'node:crypto'
import { isIP } from 'node:net'

export const ISSUE_BODY_LIMIT = 48 * 1024
export const REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const ISSUE_REPOSITORY = 'mik-myp/hex-aram-assistant'
const MAX_ISSUE_LOG_LINES = 120
const MAX_RETAINED_PERF_LOG_LINES = 2
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:[-+][a-zA-Z0-9.-]{1,48})?$/
const CATEGORIES = new Set([
  'unclean-exit',
  'renderer-crash',
  'uncaught-exception',
  'unhandled-rejection',
  'user-report'
])
const TEXT_KEYS = new Set([
  'platform',
  'arch',
  'distribution',
  'displaysSummary',
  'connectionMode',
  'trackedWindowSummary',
  'ocrEngineSummary',
  'datasetSummary',
  'cnSkillTimelineSummary',
  'tesseractLangSource',
  'lastIconShadow'
])
const BOOL_KEYS = new Set([
  'isSelfElevated',
  'leagueElevatedMismatch',
  'exclusiveFullscreenSuspected'
])
const NUMBER_KEYS = new Set([
  'memoryRssMb',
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
  'tesseractTimeouts',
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
])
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

export interface IssueReport {
  reportId: string
  installationId: string
  kind: 'automatic' | 'manual'
  category: string
  version: string
  description?: string
  diagnostics: unknown
}
export interface IssueContent {
  title: string
  body: string
  logsTruncated: boolean
}

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function truncateUtf8(value: string, maxBytes: number): string {
  let result = ''
  let size = 0
  for (const character of value) {
    const bytes = Buffer.byteLength(character, 'utf8')
    if (size + bytes > maxBytes) break
    result += character
    size += bytes
  }
  return result
}

export function cleanIssueText(value: string): string {
  return value
    .replace(/data:[^\s;,]+;base64,[^\s"'<>]*/gi, '<redacted-image>')
    .replace(/(?:https?|wss?|ftp|file):\/\/[^\s"'<>]+/gi, '<redacted-endpoint>')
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
      '--auth-token=<redacted>'
    )
    .replace(
      /\b(?:authorization|proxy-authorization)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|(?:Bearer|Basic)\s+[^\s,;}]+|[^\s,;}]+)/gi,
      '<redacted-credential>'
    )
    .replace(/\b(?:Basic|Bearer)\s+[a-z\d+/_=.-]+/gi, '<redacted-credential>')
    .replace(/\briot:[^\s"',;]+/gi, 'riot:<redacted>')
    .replace(/\b(?:github_pat_|gh[pousr]_)[a-z\d_]+/gi, '<redacted-credential>')
    .replace(
      /(["']?\b(?:[\w-]*(?:token|password|authorization|secret)|passwd|api[_-]?key|cookie|set-cookie|puuid|account[_-]?id|summoner[_-]?(?:name|id)|riot[_-]?id|install(?:ation)?[_-]?id|game[_-]?id|user[_-]?(?:name|id)|player[_-]?(?:name|id)|email)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}]+)/gi,
      '$1"<redacted>"'
    )
    .replace(/\b[a-z\d._%+-]+@[a-z\d.-]+\.[a-z]{2,}\b/gi, '<redacted-account>')
    .replace(
      /\[[a-f\d:.]+(?:%[\w.-]+)?\](?::\d+)?|(?<![\w])[a-f\d]*:[a-f\d:.]+(?:%[\w.-]+)?(?![\w])/gi,
      (address) => {
        const candidate = address.startsWith('[') ? address.slice(1, address.indexOf(']')) : address
        return isIP(candidate.split('%')[0]) === 6 ? '<redacted-address>' : address
      }
    )
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<redacted-address>')
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
      '<redacted-id>'
    )
    .replace(/\b(?:\d{7,}|[a-f0-9]{32,})\b/gi, '<redacted-id>')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

function htmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/@/g, '&#64;')
}

function formatSafeDisplays(envValue: Record<string, unknown>): string | undefined {
  if (!Array.isArray(envValue.displays) || envValue.displays.length === 0) return undefined
  const parts: string[] = []
  for (const item of envValue.displays.slice(0, 4)) {
    const d = record(item)
    if (!d) continue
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

function formatSafePreferences(prefValue: unknown): string | undefined {
  const prefs = record(prefValue)
  if (!prefs) return undefined
  const parts: string[] = []
  for (const [key, allowed] of Object.entries(ALLOWED_PREF_ENUMS)) {
    const item = prefs[key]
    if (typeof item === 'string' && allowed.has(item)) parts.push(`${key}=${item}`)
  }
  const hudScale = prefs.hudScale
  if (typeof hudScale === 'number' && Number.isFinite(hudScale) && hudScale >= 0.5 && hudScale <= 2)
    parts.push(`hudScale=${Number(hudScale.toFixed(2))}`)
  for (const key of ALLOWED_PREF_BOOLS) {
    const item = prefs[key]
    if (typeof item === 'boolean') parts.push(`${key}=${item}`)
  }
  return parts.length ? parts.join(' ') : undefined
}

function isPerfLogLine(line: string): boolean {
  return /\[PERF\]\s/.test(line)
}

function compactPerfLogLine(line: string): string {
  const match = /^(\S+\s+\[PERF\])\s+(\{[\s\S]*\})$/.exec(line)
  if (!match) return line
  try {
    const parsed = record(JSON.parse(match[2]))
    if (!parsed) return line
    const num = (key: string): number | undefined => {
      const v = parsed[key]
      return typeof v === 'number' && Number.isFinite(v) ? v : undefined
    }
    const mode = typeof parsed.hudWindowMode === 'string' ? parsed.hudWindowMode : 'unknown'
    const recent = record(parsed.recent60sCounts) ?? {}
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

function safeDiagnostics(value: unknown): {
  summary: Record<string, string | number>
  logs: string[]
  truncated: boolean
} {
  const source = record(value) ?? {}
  const summary: Record<string, string | number> = {}
  let truncated = source.logsTruncated === true
  if (typeof source.distribution === 'string' && ALLOWED_DISTRIBUTIONS.has(source.distribution)) {
    summary.distribution = source.distribution
  }
  const envRecord = record(source.environment) ?? {}
  const formattedDisplays = formatSafeDisplays(envRecord)
  if (formattedDisplays) summary.displaysSummary = formattedDisplays
  for (const section of ['environment', 'runtime', 'ocrTelemetry', 'perfTelemetry']) {
    for (const [key, item] of Object.entries(record(source[section]) ?? {})) {
      if (key === 'distribution') {
        if (typeof item === 'string' && ALLOWED_DISTRIBUTIONS.has(item)) summary[key] = item
      } else if (TEXT_KEYS.has(key) && typeof item === 'string') {
        const clean = cleanIssueText(item)
        summary[key] = truncateUtf8(clean, 300)
        if (summary[key] !== clean) truncated = true
      } else if (BOOL_KEYS.has(key) && typeof item === 'boolean') {
        summary[key] = item ? 'true' : 'false'
      } else if (
        NUMBER_KEYS.has(key) &&
        typeof item === 'number' &&
        Number.isFinite(item) &&
        item >= 0
      ) {
        summary[key] = Math.min(item, 1e12)
      }
    }
  }
  const safePrefs = formatSafePreferences(source.preferences)
  if (safePrefs) summary.preferences = safePrefs
  const rawLogs = Array.isArray(source.recentLogs) ? source.recentLogs : []
  if (rawLogs.length > MAX_ISSUE_LOG_LINES) truncated = true
  const logs = rawLogs
    .slice(-MAX_ISSUE_LOG_LINES)
    .filter((line): line is string => typeof line === 'string')
    .filter(
      (line) =>
        !/(?:raw[\s_-]*(?:ocr|text)|ocr[\s_-]*(?:raw|text|result)|screenshot|image[\s_-]*base64|data:image|识别原文|OCR原文)/i.test(
          line
        )
    )
    .map((line) => {
      const compacted = isPerfLogLine(line) ? compactPerfLogLine(line) : line
      const clean = cleanIssueText(compacted)
      const tail = truncateUtf8(clean, 1600)
      if (tail !== clean) truncated = true
      return tail
    })
  if (logs.length !== Math.min(rawLogs.length, MAX_ISSUE_LOG_LINES)) truncated = true
  const perfIndices: number[] = []
  logs.forEach((line, index) => {
    if (isPerfLogLine(line)) perfIndices.push(index)
  })
  if (perfIndices.length > MAX_RETAINED_PERF_LOG_LINES) {
    const dropSet = new Set(perfIndices.slice(0, perfIndices.length - MAX_RETAINED_PERF_LOG_LINES))
    const kept = logs.filter((_line, index) => !dropSet.has(index))
    logs.splice(0, logs.length, ...kept)
    truncated = true
  }
  return { summary, logs, truncated }
}

export function parseIssueReport(value: unknown): IssueReport | null {
  const source = record(value)
  if (
    !source ||
    typeof source.reportId !== 'string' ||
    !REPORT_ID.test(source.reportId) ||
    typeof source.installationId !== 'string' ||
    !REPORT_ID.test(source.installationId) ||
    (source.kind !== 'automatic' && source.kind !== 'manual') ||
    typeof source.category !== 'string' ||
    !CATEGORIES.has(source.category) ||
    typeof source.version !== 'string' ||
    !VERSION.test(source.version) ||
    !record(source.diagnostics)
  )
    return null
  if (
    (source.kind === 'manual' && source.category !== 'user-report') ||
    (source.kind === 'automatic' && source.category === 'user-report')
  )
    return null
  if (source.description !== undefined && typeof source.description !== 'string') return null
  return {
    reportId: source.reportId.toLowerCase(),
    installationId: source.installationId.toLowerCase(),
    kind: source.kind,
    category: source.category,
    version: source.version,
    ...(typeof source.description === 'string' ? { description: source.description } : {}),
    diagnostics: source.diagnostics
  }
}

export function reportSignature(report: IssueReport): string | null {
  if (report.kind !== 'automatic') return null
  const fingerprint = record(record(report.diagnostics)?.summary)?.fingerprint
  const safeFingerprint =
    typeof fingerprint === 'string' && /^[a-f0-9]{64}$/i.test(fingerprint)
      ? fingerprint.toLowerCase()
      : report.category
  return createHash('sha256')
    .update([report.category, report.version, safeFingerprint].join('\n'))
    .digest('hex')
}

export function buildIssueContent(report: IssueReport, maxBytes = ISSUE_BODY_LIMIT): IssueContent {
  const diagnostics = safeDiagnostics(report.diagnostics)
  const title =
    (report.kind === 'automatic' ? '[自动故障] ' : '[玩家反馈] ') +
    'HexBuddy ' +
    report.category +
    ' · v' +
    report.version
  const cleanDescription = cleanIssueText(report.description ?? '')
  const description = truncateUtf8(cleanDescription, 2000)
  let truncated = diagnostics.truncated || description !== cleanDescription
  const summary =
    Object.entries(diagnostics.summary)
      .map(([key, value]) => key + ': ' + value)
      .join('\n') || '未提供摘要'
  const base =
    '<!-- hexbuddy-report:' +
    report.reportId +
    ' -->\n## HexBuddy 诊断反馈\n\n- 版本：' +
    report.version +
    '\n- 类别：' +
    report.category +
    '\n- 提交编号：' +
    report.reportId +
    '\n\n' +
    (description
      ? '## 玩家描述\n\n<pre><code>' + htmlText(description) + '</code></pre>\n\n'
      : '') +
    '## 运行摘要\n\n<pre><code>' +
    htmlText(summary) +
    '</code></pre>\n\n'
  const logs = [...diagnostics.logs]
  const render = (): string =>
    base +
    '## 脱敏日志\n\n' +
    (truncated ? '**日志或描述已截断／省略：优先保留较新日志；这不是完整诊断包。**\n\n' : '') +
    (logs.length
      ? '<details><summary>展开最近日志</summary>\n\n<pre><code>' +
        logs.map(htmlText).join('\n') +
        '</code></pre>\n\n</details>\n'
      : '未附日志，故障摘要仍已保留。\n')
  const isChampSelectLog = (line: string): boolean =>
    /\[HUD-CHAMP\]|\[LCU\] ChampSelect\b/.test(line)
  const champSelectLogs = logs.filter(isChampSelectLog)
  const ordinaryLogs = logs.filter((line) => !isChampSelectLog(line))
  while (
    Buffer.byteLength(render()) > maxBytes &&
    (ordinaryLogs.length > 0 || champSelectLogs.length > 0)
  ) {
    if (ordinaryLogs.length) ordinaryLogs.shift()
    else champSelectLogs.shift()
    logs.splice(0, logs.length, ...champSelectLogs, ...ordinaryLogs)
    truncated = true
  }
  if (Buffer.byteLength(render()) <= maxBytes)
    return { title, body: render(), logsTruncated: truncated }
  const minimal =
    '<!-- hexbuddy-report:' +
    report.reportId +
    ' -->\n## HexBuddy 诊断反馈\n\n- 版本：' +
    report.version +
    '\n- 类别：' +
    report.category +
    '\n- 提交编号：' +
    report.reportId +
    '\n\n**日志或描述超过长度预算，已省略；故障信息仍已保留。**\n'
  return { title, body: truncateUtf8(minimal, maxBytes), logsTruncated: true }
}
