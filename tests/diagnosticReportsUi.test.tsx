import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import type { DiagnosticReportActionResult, DiagnosticReportPreview, DiagnosticReportStatus } from '../src/shared/diagnosticReports'
import type { UserPreferences } from '../src/shared/types'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { findTreeElement, treeText } from './helpers/reactTreeUtils'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useCallback: (callback: (...args: never[]) => unknown, deps: DependencyList) => mocks.hooks.useCallback(callback, deps),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))

interface ReportSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (message: string) => void
}

const sectionModule = '../src/renderer/src/features/settings/sections/DiagnosticReportsSection'
const { DiagnosticReportsSection } = await import(sectionModule) as {
  DiagnosticReportsSection: (props: ReportSectionProps) => ReactNode
}

const harnesses: ReactHookHarness[] = []
const reportStatus: DiagnosticReportStatus = { pendingCount: 0, automaticPendingCount: 0, isSending: false }
const reportPreview: DiagnosticReportPreview = {
  reportId: '8a850ec9-2710-4f8a-b3df-98933d6c82a1',
  description: '窗口无法显示',
  diagnostics: { summary: { platform: 'win32' }, recentLogs: ['脱敏故障记录'] },
  expiresAt: 0
}

function mount(prefs: UserPreferences = { ...DEFAULT_USER_PREFERENCES }) {
  const hooks = new ReactHookHarness()
  harnesses.push(hooks)
  const api = {
    getDiagnosticReportStatus: vi.fn<() => Promise<DiagnosticReportStatus>>().mockResolvedValue(reportStatus),
    previewDiagnosticReport: vi.fn<(description: string) => Promise<DiagnosticReportPreview>>()
      .mockResolvedValue({ ...reportPreview, expiresAt: Date.now() + 60_000 }),
    submitDiagnosticReport: vi.fn<(payload: { reportId: string; consent: true }) => Promise<DiagnosticReportActionResult>>()
      .mockResolvedValue({ ok: true, message: '已排队', queued: true }),
    flushDiagnosticReports: vi.fn<() => Promise<DiagnosticReportActionResult>>()
      .mockResolvedValue({ ok: true, message: '暂无待发报告' }),
    clearDiagnosticReports: vi.fn<() => Promise<DiagnosticReportActionResult>>()
      .mockResolvedValue({ ok: true, message: '已清空待发队列' }),
    getDiagnostics: vi.fn().mockResolvedValue({ connectionMode: 'disconnected' }),
    onGameStateUpdated: vi.fn().mockReturnValue(vi.fn()),
    openExternal: vi.fn().mockResolvedValue(undefined)
  }
  vi.stubGlobal('window', { hexbuddy: api })
  const props: ReportSectionProps = { prefs, onPatchPref: vi.fn().mockResolvedValue(true), onNotify: vi.fn() }
  const renderComponent = () => DiagnosticReportsSection(props)
  const render = () => { mocks.hooks = hooks; return hooks.render(renderComponent) }
  const flush = () => { mocks.hooks = hooks; return hooks.flush(renderComponent) }
  return { hooks, props, api, render, flush }
}

function button(tree: ReactNode, label: string) {
  return findTreeElement(tree, node => typeof node.props.onClick === 'function' && treeText(node.props.children) === label)
}

beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers() })
afterEach(() => {
  harnesses.splice(0).forEach(hooks => hooks.unmount())
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('diagnostic report settings UI', () => {
  it('keeps automatic public reports off by default and separate from manual consent', async () => {
    const view = mount()
    const tree = await view.flush()
    const automatic = findTreeElement(tree, node => node.props['aria-label'] === '自动公开报告严重故障')
    expect(automatic.props.checked).toBe(false)
    for (const disclosure of ['项目服务器', '公开 GitHub Issue', '无需 GitHub 账号', '下次启动', '截断',
      '截图', '原始 OCR', '游戏凭据', '待发自动报告', '不可撤回', '选人或对局']) {
      expect(treeText(tree)).toContain(disclosure)
    }
    expect(button(tree, '发送并创建 Issue').props.disabled).toBe(true)
    const toggle = automatic.props.onCheckedChange as (checked: boolean) => void
    toggle(true)
    await view.flush()
    expect(view.props.onPatchPref).toHaveBeenCalledExactlyOnceWith({ enableAutomaticDiagnostics: true })
    expect(view.api.previewDiagnosticReport).not.toHaveBeenCalled()
    expect(view.api.submitDiagnosticReport).not.toHaveBeenCalled()
    expect(view.api.flushDiagnosticReports).not.toHaveBeenCalled()
    expect(view.api.clearDiagnosticReports).not.toHaveBeenCalled()
    expect(view.api.openExternal).not.toHaveBeenCalled()
  })
})
