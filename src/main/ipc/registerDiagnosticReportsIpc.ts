import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type {
  DiagnosticReportActionResult,
  DiagnosticReportPreview,
  DiagnosticReportStatus
} from '@shared/diagnosticReports'
import { diagnosticReports, runtime } from '../state/runtimeStore'

const ACCESS_DENIED = 'Diagnostic report IPC access denied'
const INVALID_INPUT = 'Invalid diagnostic report input'
const ISSUE_URL = /^https:\/\/github\.com\/mik-myp\/hex-aram-assistant\/issues\/[1-9]\d*$/

function requireMainWindow(event: IpcMainInvokeEvent): void {
  const mainWindow = runtime.mainWindow
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    mainWindow.webContents.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    !event.senderFrame ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    event.senderFrame.detached
  ) {
    throw new Error(ACCESS_DENIED)
  }
}

function validatedIssueUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 256) return undefined
  return ISSUE_URL.exec(value)?.[0] === value ? value : undefined
}

function status(): DiagnosticReportStatus {
  const current = diagnosticReports.status()
  return {
    pendingCount: current.pendingCount,
    automaticPendingCount: current.automaticPendingCount,
    lastIssueUrl: validatedIssueUrl(current.lastIssueUrl),
    lastError: current.lastError,
    lastSubmittedAt: current.lastSubmittedAt,
    logsTruncated: current.logsTruncated,
    isSending: current.isSending
  }
}

function actionResult(result: DiagnosticReportActionResult): DiagnosticReportActionResult {
  const issueUrl = validatedIssueUrl(result.issueUrl)
  if (result.issueUrl !== undefined && !issueUrl) {
    return { ok: false, message: '报告回执链接无效，请检查待发状态后重试' }
  }
  return {
    ok: result.ok,
    message: result.message,
    queued: result.queued,
    issueUrl: result.ok && result.queued !== true ? issueUrl : undefined
  }
}

export function registerDiagnosticReportsIpc(): void {
  ipcMain.handle('diagnostics:get-status', (event, ...args: unknown[]): DiagnosticReportStatus => {
    requireMainWindow(event)
    if (args.length !== 0) throw new Error(INVALID_INPUT)
    return status()
  })
  ipcMain.handle(
    'diagnostics:preview',
    (event, description: unknown, ...args: unknown[]): Promise<DiagnosticReportPreview> => {
      requireMainWindow(event)
      if (args.length !== 0 || typeof description !== 'string' || description.length > 2000)
        throw new Error(INVALID_INPUT)
      return diagnosticReports.preview(description)
    }
  )
  ipcMain.handle(
    'diagnostics:submit',
    async (event, payload: unknown, ...args: unknown[]): Promise<DiagnosticReportActionResult> => {
      requireMainWindow(event)
      if (
        args.length !== 0 ||
        payload === null ||
        typeof payload !== 'object' ||
        Array.isArray(payload)
      )
        throw new Error(INVALID_INPUT)
      const source = payload as Record<string, unknown>
      if (
        Object.keys(source).length !== 2 ||
        !Object.hasOwn(source, 'reportId') ||
        !Object.hasOwn(source, 'consent') ||
        typeof source.reportId !== 'string' ||
        source.reportId.length > 128 ||
        !/^[a-zA-Z0-9_-]+$/.test(source.reportId) ||
        source.consent !== true
      )
        throw new Error(INVALID_INPUT)
      return actionResult(
        await diagnosticReports.submitManual({ reportId: source.reportId, consent: true })
      )
    }
  )
  ipcMain.handle(
    'diagnostics:flush',
    async (event, ...args: unknown[]): Promise<DiagnosticReportActionResult> => {
      requireMainWindow(event)
      if (args.length !== 0) throw new Error(INVALID_INPUT)
      return actionResult(await diagnosticReports.flush())
    }
  )
  ipcMain.handle(
    'diagnostics:clear',
    async (event, ...args: unknown[]): Promise<DiagnosticReportActionResult> => {
      requireMainWindow(event)
      if (args.length !== 0) throw new Error(INVALID_INPUT)
      return actionResult(await diagnosticReports.clear())
    }
  )
}
