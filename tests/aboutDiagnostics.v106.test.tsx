import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { deferred, findTreeElement, treeElements, treeText } from './helpers/reactTreeUtils'
import type { AppUpdateState } from '../src/shared/appTypes'
import type { DatasetMetadata, DiagnosticSummary } from '../src/shared/types'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useMemo: (factory: () => unknown) => factory(),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps) }))
import { AboutDiagnosticsSection } from '../src/renderer/src/features/settings/sections/AboutDiagnosticsSection'

const meta: DatasetMetadata = { patch: '16.1', mode: 'aram', modeLabel: '极地大乱斗', seq: 1,
  matchesValid: 1000, snapshotAt: '2026-12-01', sourceRepo: 'https://example.test/data', license: 'CC BY-NC 4.0',
  syncedAt: '2026-12-01', fromSource: 'bundled' }
const harnesses: ReactHookHarness[] = []
function update(overrides: Partial<AppUpdateState> = {}): AppUpdateState {
  return { phase: 'available', currentVersion: '1.0.5', isPortable: false, latestVersion: '1.0.6', hasUpdate: true,
    releaseNotes: '', publishedAt: null, releasePageUrl: 'https://example.test/release', assetName: 'HexBuddy.exe',
    assetSize: 1024 * 1024 * 20, downloadPercent: 0, transferredBytes: 0, downloadedFilePath: null, checkedAt: 0,
    ...overrides }
}
function diagnostic(overrides: Partial<DiagnosticSummary> = {}): DiagnosticSummary {
  return { isWindows: true, isSelfElevated: false, leagueElevatedMismatch: false, connectionMode: 'live-in-game',
    trackedWindowSummary: '游戏窗口已跟踪', ocrEngineSummary: 'OCR 就绪', datasetSummary: '16.1 · 1000 场', memoryRssMb: 200,
    logDirPath: 'C:/Users/Player/AppData/Local/HexBuddy/logs', formattedReport: '脱敏摘要：connection=live-in-game',
    ...overrides }
}
function mount(props: React.ComponentProps<typeof AboutDiagnosticsSection>) {
  const hooks = new ReactHookHarness(); harnesses.push(hooks)
  const render = () => { mocks.hooks = hooks; return hooks.render(() => AboutDiagnosticsSection(props) as ReactNode) }
  const flush = async () => { mocks.hooks = hooks; return hooks.flush(() => AboutDiagnosticsSection(props) as ReactNode) }
  return { hooks, props, render, flush }
}
function clickLabel(tree: ReactNode, label: string) {
  findTreeElement(tree, node => Boolean(node.props.onClick) && treeText(node.props.children).includes(label))
    .props.onClick?.({} as React.MouseEvent<HTMLElement>)
}
beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers() })
afterEach(() => { harnesses.splice(0).forEach(hooks => hooks.unmount()); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('v1.0.6 AboutDiagnosticsSection update and diagnostics flows', () => {
  it('distinguishes Setup restart from Portable manual replacement after download', async () => {
    const installUpdate = vi.fn().mockResolvedValue({ ok: true, message: '打开新版本目录' })
    vi.stubGlobal('window', { hexbuddy: { installUpdate } })
    const portable = mount({ updateState: update({ phase: 'downloaded', isPortable: true }), diag: null, meta })
    const portableTree = portable.render()
    expect(treeText(portableTree)).toContain('SHA-256 校验已通过')
    clickLabel(portableTree, '打开新版本目录（手动替换）')
    await portable.flush()
    expect(installUpdate).toHaveBeenCalledOnce()
    const setup = mount({ updateState: update({ phase: 'downloaded' }), diag: null, meta })
    expect(treeText(setup.render())).toContain('立即重启并升级')
  })

  it('disables automated download when digest is unavailable and opens the manual release page', () => {
    const openExternal = vi.fn()
    vi.stubGlobal('window', { hexbuddy: { openExternal } })
    const view = mount({ updateState: update({ hasVerifiedDigest: false }), diag: null, meta })
    const tree = view.render()
    expect(treeText(tree)).toContain('已停用自动安装')
    expect(treeText(tree)).toContain('前往发布页手动下载')
    expect(treeText(tree)).not.toContain('一键下载更新')
    clickLabel(tree, '前往发布页手动下载')
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://example.test/release')
  })

  it('renders checking, download progress, parsed release notes and update errors', () => {
    const checking = mount({ updateState: update({ phase: 'checking' }), diag: null, meta }).render()
    expect(treeText(checking)).toContain('正在检查...')
    expect(findTreeElement(checking, node => Boolean(node.props.onClick) && treeText(node.props.children).includes('正在检查...')).props.disabled).toBe(true)
    const tree = mount({ updateState: update({ phase: 'downloading', downloadPercent: 42, transferredBytes: 5 * 1024 * 1024,
      releaseNotes: '## [v1.0.6] - 2026-12-16\n\n### ✨ 新增功能\n- 更清晰的对局建议\n\n### 🐛 问题修复\n- 修复下载提示',
      errorMessage: '镜像暂时不可用' }), diag: null, meta }).render()
    expect(treeText(tree)).toContain('下载中 42%')
    expect(treeText(tree)).toContain('5.0 / 20.0 MB')
    expect(treeText(tree)).toContain('更清晰的对局建议')
    expect(treeText(tree)).toContain('镜像暂时不可用')
    expect(treeElements(tree).some(node => node.props.style?.width === '42%')).toBe(true)
  })

  it('guards diagnostic export against concurrent clicks and reports completion', async () => {
    const pending = deferred<{ ok: boolean; message: string }>()
    const exportDiagnostics = vi.fn(() => pending.promise)
    const onNotify = vi.fn()
    vi.stubGlobal('window', { hexbuddy: { exportDiagnostics } })
    const view = mount({ updateState: null, diag: diagnostic(), meta, onNotify })
    const exportButton = findTreeElement(view.render(), node => Boolean(node.props.onClick) && treeText(node.props.children).includes('导出脱敏诊断包'))
    exportButton.props.onClick?.({} as React.MouseEvent<HTMLElement>)
    expect(treeText(view.render())).toContain('正在导出…')
    exportButton.props.onClick?.({} as React.MouseEvent<HTMLElement>)
    expect(exportDiagnostics).toHaveBeenCalledOnce()
    pending.resolve({ ok: true, message: '诊断包已保存' })
    await view.flush()
    expect(onNotify).toHaveBeenCalledExactlyOnceWith('诊断包已保存')
    expect(treeText(view.render())).toContain('导出脱敏诊断包')
  })

  it('copies the sanitized summary and clears the 2000ms timer on unmount', () => {
    const copyText = vi.fn().mockResolvedValue(undefined)
    const openLogDir = vi.fn()
    const openExternal = vi.fn()
    vi.stubGlobal('window', { hexbuddy: { copyText, openLogDir, openExternal } })
    const view = mount({ updateState: update(), diag: diagnostic({ formattedReport: '仅脱敏字段：状态正常' }), meta })
    const tree = view.render()
    clickLabel(tree, '复制脱敏诊断摘要')
    expect(copyText).toHaveBeenCalledExactlyOnceWith('仅脱敏字段：状态正常')
    expect(treeText(view.render())).toContain('✓ 已复制摘要')
    expect(vi.getTimerCount()).toBe(1)
    clickLabel(view.render(), '打开日志目录')
    expect(openLogDir).toHaveBeenCalledOnce()
    clickLabel(view.render(), '反馈问题 (GitHub Issue)')
    const issueUrl = String(openExternal.mock.calls.at(-1)?.[0])
    expect(issueUrl).toContain('github.com')
    expect(new URL(issueUrl).searchParams.get('version')).toBe('1.0.5')
    expect(issueUrl).not.toContain('C:/Users/Player')
    expect(issueUrl).not.toContain('summonerName')
    view.hooks.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows OCR telemetry, fullscreen warning and UIPI elevation mismatch', () => {
    vi.stubGlobal('window', { hexbuddy: {} })
    const tree = mount({ updateState: null, meta, diag: diagnostic({ exclusiveFullscreenSuspected: true,
      leagueElevatedMismatch: true, ocrTelemetry: { iconFastHit: 7, iconFusionHit: 1, winrtAttempts: 3, winrtHits: 2,
        winrtEmpty: 1, winrtErrors: 0, tesseractTriggers: 2, tesseractHits: 1, tesseractEmpty: 1, tesseractFailures: 0,
        tesseractTimeouts: 0, tesseractLangSource: 'local-cache' } }) }).render()
    expect(treeText(tree)).toContain('独占全屏')
    expect(treeText(tree)).toContain('检测到提权不匹配')
    expect(treeText(tree)).toContain('图标直出 7 · WinRT 命中 2 · Tesseract 触发 2')
  })
})
