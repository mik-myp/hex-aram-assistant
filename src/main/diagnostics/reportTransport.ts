import {
  DIAGNOSTIC_REPORT_ENDPOINT,
  DIAGNOSTIC_REPORT_ISSUE_URL_PATTERN,
  DIAGNOSTIC_REPORT_REQUEST_TIMEOUT_MS,
  type DiagnosticReportPayload,
  type DiagnosticReportReceipt
} from '@shared/diagnosticReports'
import { reportRecord } from './reportStore'

export function isDiagnosticReportIssueUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length < 256 &&
    value.trim() === value &&
    DIAGNOSTIC_REPORT_ISSUE_URL_PATTERN.test(value)
  )
}

export class DiagnosticTransportError extends Error {
  constructor(
    readonly feedback: string,
    readonly retryAfterMs = 0
  ) {
    super(feedback)
  }
}

async function readReceipt(response: Response, reportId: string): Promise<DiagnosticReportReceipt> {
  if (!response.body) throw new DiagnosticTransportError('服务端回执无效，报告仍保存在本地。')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > 8192) throw new DiagnosticTransportError('服务端回执无效，报告仍保存在本地。')
      chunks.push(chunk.value)
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  const value = reportRecord(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown)
  const hasIssueUrl = isDiagnosticReportIssueUrl(value.issueUrl)
  const archivedOnly = value.archived === true && value.issueUrl === undefined
  if (
    value.ok !== true ||
    value.reportId !== reportId ||
    (!hasIssueUrl && !archivedOnly) ||
    typeof value.duplicate !== 'boolean' ||
    typeof value.logsTruncated !== 'boolean'
  ) {
    throw new DiagnosticTransportError('服务端回执校验失败，报告仍保存在本地。')
  }
  return {
    ok: true,
    reportId,
    ...(hasIssueUrl ? { issueUrl: value.issueUrl as string } : {}),
    ...(value.archived === true ? { archived: true } : {}),
    duplicate: value.duplicate,
    logsTruncated: value.logsTruncated
  }
}

export async function sendDiagnosticReport(
  fetcher: typeof fetch,
  payload: DiagnosticReportPayload,
  controller: AbortController,
  now: number
): Promise<DiagnosticReportReceipt> {
  let abortListener = (): void => {}
  let timeout = false
  const aborted = new Promise<never>((_resolve, reject) => {
    abortListener = () =>
      reject(
        new DiagnosticTransportError(timeout ? '诊断上报超时，将稍后重试。' : '诊断上报已暂停。')
      )
    controller.signal.addEventListener('abort', abortListener, { once: true })
    if (controller.signal.aborted) abortListener()
  })
  const timer = setTimeout(() => {
    timeout = true
    controller.abort()
  }, DIAGNOSTIC_REPORT_REQUEST_TIMEOUT_MS)
  timer.unref?.()
  const request = async (): Promise<DiagnosticReportReceipt> => {
    if (controller.signal.aborted) throw new DiagnosticTransportError('诊断上报已暂停。')
    const response = await fetcher(DIAGNOSTIC_REPORT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-HexBuddy-Diag-Archive': '1'
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal
    })
    if (controller.signal.aborted) throw new DiagnosticTransportError('诊断上报已暂停。')
    if (
      response.redirected ||
      (response.url && response.url !== DIAGNOSTIC_REPORT_ENDPOINT) ||
      (response.status !== 200 && response.status !== 201)
    ) {
      const retryAfter = response.headers.get('Retry-After')
      const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : 0
      const until = retryAfter && !seconds ? Date.parse(retryAfter) - now : 0
      void response.body?.cancel().catch(() => {})
      throw new DiagnosticTransportError(
        '诊断服务器暂未接收报告，将稍后重试。',
        Math.max(0, seconds || until || 0)
      )
    }
    try {
      return await readReceipt(response, payload.reportId)
    } catch (error) {
      if (error instanceof DiagnosticTransportError) throw error
      throw new DiagnosticTransportError('服务端回执无效，报告仍保存在本地。')
    }
  }
  try {
    return await Promise.race([request(), aborted])
  } finally {
    clearTimeout(timer)
    controller.signal.removeEventListener('abort', abortListener)
  }
}
