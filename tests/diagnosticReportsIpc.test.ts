import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerDiagnosticReportsIpc } from '../src/main/ipc/registerDiagnosticReportsIpc'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  mainFrame: { detached: false },
  webContents: { isDestroyed: vi.fn(() => false), mainFrame: {} as { detached: boolean } },
  reports: {
    status: vi.fn(() => ({
      pendingCount: 2,
      automaticPendingCount: 1,
      lastIssueUrl: 'https://evil.test/issue',
      isSending: false
    })),
    preview: vi.fn(async (description: string) => ({
      reportId: 'snapshot-123',
      description,
      diagnostics: {},
      expiresAt: 1000
    })),
    submitManual: vi.fn(async () => ({
      ok: true,
      message: 'sent',
      issueUrl: 'https://evil.test/issue'
    })),
    flush: vi.fn(async () => ({ ok: true, message: 'flushed' })),
    clear: vi.fn(async () => ({ ok: true, message: 'cleared' }))
  }
}))

mocks.webContents.mainFrame = mocks.mainFrame
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, ...args: unknown[]) => unknown) =>
      mocks.handlers.set(name, handler)
  }
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: { mainWindow: { isDestroyed: () => false, webContents: mocks.webContents } },
  diagnosticReports: mocks.reports
}))

const eventFor = (
  sender: unknown = mocks.webContents,
  senderFrame: { detached: boolean } = mocks.mainFrame
) => ({ sender, senderFrame }) as unknown as IpcMainInvokeEvent

function invoke(name: string, ...args: unknown[]): unknown {
  return mocks.handlers.get(name)!(eventFor(), ...args)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.webContents.isDestroyed.mockReturnValue(false)
  mocks.mainFrame.detached = false
  mocks.reports.status.mockReturnValue({
    pendingCount: 2,
    automaticPendingCount: 1,
    lastIssueUrl: 'https://evil.test/issue',
    isSending: false
  })
  registerDiagnosticReportsIpc()
})

describe('diagnostic report IPC security boundary', () => {
  it('registers main-frame-only handlers and strips untrusted receipt URLs', () => {
    const status = invoke('diagnostics:get-status') as Record<string, unknown>
    expect(status).toMatchObject({ pendingCount: 2, automaticPendingCount: 1, isSending: false })
    expect(status.lastIssueUrl).toBeUndefined()
    expect(mocks.handlers.size).toBe(5)
  })

  it.each([
    ['foreign webContents', eventFor({ isDestroyed: () => false }, mocks.mainFrame)],
    ['foreign frame', eventFor(mocks.webContents, { detached: false })],
    ['detached frame', eventFor(mocks.webContents, { detached: true })]
  ])('rejects %s without calling the report service', async (_label, event) => {
    await expect(mocks.handlers.get('diagnostics:clear')!(event)).rejects.toThrow('access denied')
    expect(mocks.reports.clear).not.toHaveBeenCalled()
  })

  it.each([
    null,
    [],
    { reportId: 'snapshot-123', consent: true, extra: true },
    { reportId: 'snapshot-123', consent: false },
    { reportId: '../path', consent: true }
  ])('rejects malformed manual consent payload %j before submission', async (payload) => {
    await expect(mocks.handlers.get('diagnostics:submit')!(eventFor(), payload)).rejects.toThrow(
      'Invalid diagnostic report input'
    )
    expect(mocks.reports.submitManual).not.toHaveBeenCalled()
  })

  it('accepts the exact consent contract but does not expose an untrusted Issue receipt', async () => {
    const result = await invoke('diagnostics:submit', { reportId: 'snapshot-123', consent: true })
    expect(mocks.reports.submitManual).toHaveBeenCalledWith({
      reportId: 'snapshot-123',
      consent: true
    })
    expect(result).toMatchObject({ ok: false, message: '报告回执链接无效，请检查待发状态后重试' })
  })

  it('bounds descriptions and rejects unexpected trailing IPC arguments', async () => {
    expect(() => mocks.handlers.get('diagnostics:preview')!(eventFor(), 'x'.repeat(2001))).toThrow(
      'Invalid diagnostic report input'
    )
    expect(() =>
      mocks.handlers.get('diagnostics:preview')!(eventFor(), '可公开描述', 'extra')
    ).toThrow('Invalid diagnostic report input')
    await invoke('diagnostics:preview', '可公开描述')
    expect(mocks.reports.preview).toHaveBeenCalledWith('可公开描述')
    await expect(mocks.handlers.get('diagnostics:flush')!(eventFor(), 'extra')).rejects.toThrow(
      'Invalid diagnostic report input'
    )
    expect(mocks.reports.flush).not.toHaveBeenCalled()
  })
})
