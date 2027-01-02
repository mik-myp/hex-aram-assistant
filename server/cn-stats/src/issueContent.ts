import { createHash } from 'node:crypto'
import { isIP } from 'node:net'

export const REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:[-+][a-zA-Z0-9.-]{1,48})?$/
const CATEGORIES = new Set([
  'unclean-exit',
  'renderer-crash',
  'uncaught-exception',
  'unhandled-rejection',
  'user-report'
])

export interface IssueReport {
  reportId: string
  installationId: string
  kind: 'automatic' | 'manual'
  category: string
  version: string
  description?: string
  diagnostics: unknown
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
