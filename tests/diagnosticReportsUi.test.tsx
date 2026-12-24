import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import type {
  DiagnosticReportActionResult,
  DiagnosticReportPreview,
  DiagnosticReportStatus
} from '../src/shared/diagnosticReports'
import type { UserPreferences } from '../src/shared/types'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { findTreeElement, treeText } from './helpers/reactTreeUtils'
import { Button } from '../src/renderer/src/components/ui/button'
import { Checkbox } from '../src/renderer/src/components/ui/checkbox'
import { Textarea } from '../src/renderer/src/components/ui/textarea'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useCallback: (callback: (...args: never[]) => unknown, deps: DependencyList) =>
    mocks.hooks.useCallback(callback, deps),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))

interface ReportSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (message: string) => void
}

const sectionModule = '../src/renderer/src/features/settings/sections/DiagnosticReportsSection'
const { DiagnosticReportsSection } = (await import(sectionModule)) as {
  DiagnosticReportsSection: (props: ReportSectionProps) => ReactNode
}

const harnesses: ReactHookHarness[] = []
const reportStatus: DiagnosticReportStatus = {
  pendingCount: 0,
  automaticPendingCount: 0,
  isSending: false
}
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
    getDiagnosticReportStatus: vi
      .fn<() => Promise<DiagnosticReportStatus>>()
      .mockResolvedValue(reportStatus),
    previewDiagnosticReport: vi
      .fn<(description: string) => Promise<DiagnosticReportPreview>>()
      .mockResolvedValue({ ...reportPreview, expiresAt: Date.now() + 60_000 }),
    submitDiagnosticReport: vi
      .fn<(payload: { reportId: string; consent: true }) => Promise<DiagnosticReportActionResult>>()
      .mockResolvedValue({ ok: true, message: '已排队', queued: true }),
    flushDiagnosticReports: vi
      .fn<() => Promise<DiagnosticReportActionResult>>()
      .mockResolvedValue({ ok: true, message: '暂无待发报告' }),
    clearDiagnosticReports: vi
      .fn<() => Promise<DiagnosticReportActionResult>>()
      .mockResolvedValue({ ok: true, message: '已清空待发队列' }),
    getDiagnostics: vi.fn().mockResolvedValue({ connectionMode: 'disconnected' }),
    onGameStateUpdated: vi.fn().mockReturnValue(vi.fn()),
    openExternal: vi.fn().mockResolvedValue(undefined)
  }
  vi.stubGlobal('window', { hexbuddy: api })
  const props: ReportSectionProps = {
    prefs,
    onPatchPref: vi.fn().mockResolvedValue(true),
    onNotify: vi.fn()
  }
  const renderComponent = () => DiagnosticReportsSection(props)
  const render = () => {
    mocks.hooks = hooks
    return hooks.render(renderComponent)
  }
  const flush = () => {
    mocks.hooks = hooks
    return hooks.flush(renderComponent)
  }
  return { hooks, props, api, render, flush }
}

function button(tree: ReactNode, label: string) {
  return findTreeElement(
    tree,
    (node) => typeof node.props.onClick === 'function' && treeText(node.props.children) === label
  )
}
function reportAction(tree: ReactNode, label: string) {
  return findTreeElement(
    tree,
    (node) => node.type === Button && treeText(node.props.children).includes(label)
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => {
  harnesses.splice(0).forEach((hooks) => hooks.unmount())
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('diagnostic report settings UI', () => {
  it('enables automatic public reports by default and allows opting out independently from manual consent', async () => {
    const view = mount()
    const tree = await view.flush()
    const automatic = findTreeElement(
      tree,
      (node) => node.props['aria-label'] === '自动公开报告严重故障'
    )
    expect(automatic.props.checked).toBe(true)
    for (const disclosure of [
      '项目服务器',
      '公开 GitHub Issue',
      '无需 GitHub 账号',
      '下次启动',
      '截断',
      '截图',
      '原始 OCR',
      '游戏凭据',
      '待发自动报告',
      '不可撤回',
      '选人或对局'
    ]) {
      expect(treeText(tree)).toContain(disclosure)
    }
    expect(treeText(tree)).toContain('下一步：预览脱敏内容')
    expect(treeText(tree)).not.toContain('公开提交反馈')
    const toggle = automatic.props.onCheckedChange as (checked: boolean) => void
    toggle(false)
    await view.flush()
    expect(view.props.onPatchPref).toHaveBeenCalledExactlyOnceWith({
      enableAutomaticDiagnostics: false
    })
    expect(view.api.previewDiagnosticReport).not.toHaveBeenCalled()
    expect(view.api.submitDiagnosticReport).not.toHaveBeenCalled()
    expect(view.api.flushDiagnosticReports).not.toHaveBeenCalled()
    expect(view.api.clearDiagnosticReports).not.toHaveBeenCalled()
    expect(view.api.openExternal).not.toHaveBeenCalled()
  })

  it('explains public visibility and requires preview and explicit consent before publishing', async () => {
    const view = mount()
    let tree: ReactNode = await view.flush()
    for (const text of [
      '默认开启严重故障自动脱敏报告',
      '公开可见',
      '所有人都能查看',
      '不能撤回',
      '不会发送',
      '仅删除本地还没发送'
    ]) {
      expect(treeText(tree)).toContain(text)
    }
    const description = findTreeElement(
      tree,
      (node) => node.type === Textarea
    ) as unknown as React.ReactElement<React.ComponentProps<'textarea'>>
    description.props.onChange?.({
      currentTarget: { value: '窗口无法显示' }
    } as unknown as React.ChangeEvent<HTMLTextAreaElement>)
    tree = view.render()
    await reportAction(tree, '下一步：预览脱敏内容').props.onClick?.(
      {} as React.MouseEvent<HTMLButtonElement>
    )
    tree = await view.flush()
    expect(view.api.previewDiagnosticReport).toHaveBeenCalledWith('窗口无法显示')
    expect(treeText(tree)).toContain('检查下方预览')
    expect(treeText(tree)).toContain('重新生成预览')
    const send = () => reportAction(view.render(), '公开提交反馈')
    expect(send().props.disabled).toBe(true)
    const consent = findTreeElement(
      tree,
      (node) =>
        node.type === Checkbox &&
        node.props['aria-label'] === '我同意将本次描述与脱敏诊断公开到 GitHub'
    )
    ;(consent.props.onCheckedChange as (checked: boolean) => void)(true)
    expect(send().props.disabled).toBe(false)
    await send().props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
    await view.flush()
    expect(view.api.submitDiagnosticReport).toHaveBeenCalledWith({
      reportId: reportPreview.reportId,
      consent: true
    })
    expect(treeText(view.render())).toContain('尚未确认创建 GitHub Issue')
  })
})
