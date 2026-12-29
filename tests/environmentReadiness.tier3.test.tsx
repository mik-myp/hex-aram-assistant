import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiagnosticSummary } from '../src/shared/types'
import type { PerfTelemetrySnapshot } from '../src/shared/perfTypes'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { deferred, findTreeElement, treeElements, treeText } from './helpers/reactTreeUtils'
import { makeGameState } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  hooks: null as unknown as ReactHookHarness,
  getDiagnostics: vi.fn()
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
import { EnvironmentReadinessStrip } from '../src/renderer/src/components/EnvironmentReadinessStrip'
import { Button } from '../src/renderer/src/components/ui/button'

type Props = React.ComponentProps<typeof EnvironmentReadinessStrip>
const harnesses: ReactHookHarness[] = []

function perfSnapshot(overrides: Partial<PerfTelemetrySnapshot> = {}): PerfTelemetrySnapshot {
  return {
    active: false,
    elapsedSeconds: 0,
    hudWindowMode: 'hidden',
    modeSeconds: { hidden: 0, 'compact-bar': 0, 'full-canvas': 0 },
    hudBounds: { width: 0, height: 0, coversFullMonitor: false },
    exclusiveFullscreenSuspected: false,
    displays: [],
    gdiCaptureCount: 0,
    gdiAvgMs: 0,
    gdiP95Ms: 0,
    gdiMaxMs: 0,
    gdiBlackFrameCount: 0,
    desktopFallbackCount: 0,
    desktopFallbackAvgMs: 0,
    iconPassCount: 0,
    iconShortCircuitCount: 0,
    winrtOcrCount: 0,
    winrtAvgMs: 0,
    winrtP95Ms: 0,
    tesseractOcrCount: 0,
    ocrSkippedUnchangedCount: 0,
    hudBroadcastSentCount: 0,
    hudBroadcastSuppressedCount: 0,
    topmostRaiseCount: 0,
    hudBoundsResizeCount: 0,
    livePollCount: 0,
    livePollAvgMs: 0,
    lcuModePollCount: 0,
    lcuModeSkippedByLatchCount: 0,
    eventLoopLagP50Ms: 0,
    eventLoopLagP95Ms: 0,
    eventLoopLagMaxMs: 0,
    recent60sCounts: {},
    recent60sPerSecond: {},
    ...overrides
  }
}

function diagnostic(overrides: Partial<DiagnosticSummary> = {}): DiagnosticSummary {
  return {
    isWindows: true,
    isSelfElevated: true,
    leagueElevatedMismatch: false,
    exclusiveFullscreenSuspected: false,
    connectionMode: 'disconnected',
    trackedWindowSummary: '未锁定游戏窗口',
    ocrEngineSummary: 'GDI局部抓屏 + 图标指纹(100张) + WinRT常驻管道 | 尚未触发选卡识屏',
    perfTelemetry: perfSnapshot(),
    ocrTelemetry: {
      iconFastHit: 0,
      iconFusionHit: 0,
      winrtAttempts: 0,
      winrtHits: 0,
      winrtEmpty: 0,
      winrtErrors: 0,
      tesseractTriggers: 0,
      tesseractHits: 0,
      tesseractEmpty: 0,
      tesseractFailures: 0,
      tesseractTimeouts: 0,
      tesseractLangSource: 'unused'
    },
    winrtOcrBackend: 'native-helper',
    datasetSummary: '16.1 · local',
    memoryRssMb: 100,
    logDirPath: '',
    formattedReport: '',
    ...overrides
  }
}

function mount(overrides: Partial<Props> = {}) {
  const hooks = new ReactHookHarness()
  harnesses.push(hooks)
  const props: Props = {
    gameState: makeGameState({ connectionMode: 'disconnected' }),
    prefs: { ...DEFAULT_USER_PREFERENCES },
    onOpenSettings: vi.fn(),
    ...overrides
  }
  const render = () => {
    mocks.hooks = hooks
    return hooks.render(() => EnvironmentReadinessStrip(props) as ReactNode)
  }
  const flush = async () => {
    mocks.hooks = hooks
    return hooks.flush(() => EnvironmentReadinessStrip(props) as ReactNode)
  }
  return { hooks, props, render, flush }
}

function click(tree: ReactNode, label: string) {
  findTreeElement(
    tree,
    (node) =>
      (node.type === 'button' || node.type === Button) && treeText(node.props.children) === label
  ).props.onClick?.({} as React.MouseEvent<HTMLElement>)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.getDiagnostics.mockResolvedValue(diagnostic())
  vi.stubGlobal('window', { hexbuddy: { getDiagnostics: mocks.getDiagnostics } })
})
afterEach(() => {
  harnesses.splice(0).forEach((hooks) => hooks.unmount())
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Tier 3 environment readiness strip', () => {
  it('renders four compact static capsules from connection and diagnostic evidence', async () => {
    const view = mount({ gameState: makeGameState({ connectionMode: 'lcu-champ-select' }) })
    const html = treeText(await view.flush())
    expect(html).toContain('已连接选人')
    expect(html).toContain('权限正常')
    expect(html).toContain('进局后检测显示')
    expect(html).toContain('WinRT 就绪')
    const tree = view.render()
    expect(findTreeElement(tree, (node) => node.type === 'footer').props.className).toContain('h-8')
    expect(treeElements(tree).filter((node) => node.props['aria-label']).length).toBe(5)
    expect(
      treeElements(tree).every((node) => !/animate-|animation/.test(node.props.className || ''))
    ).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows green lobby readiness when League client is connected before entering champ select', async () => {
    const view = mount({
      gameState: makeGameState({ connectionMode: 'disconnected', lcuClientConnected: true })
    })
    const tree = await view.flush()
    expect(treeText(tree)).toContain('客户端已连接 · 待选人')
    expect(treeText(tree)).toContain('进局后检测显示')
    expect(treeText(tree)).toContain('WinRT 就绪')
    const conn = findTreeElement(
      tree,
      (node) => node.props['aria-label'] === '客户端连接，客户端已连接 · 待选人'
    )
    expect(conn.props.className).toContain('text-emerald-300')
  })

  it.each([
    ['disconnected', '等待英雄联盟'],
    ['lcu-champ-select', '已连接选人'],
    ['live-in-game', '已连接对局'],
    ['simulator', '等待英雄联盟']
  ] as const)(
    'uses the current %s connection while diagnostics are loading',
    (connectionMode, label) => {
      mocks.getDiagnostics.mockReturnValue(new Promise(() => {}))
      const view = mount({ gameState: makeGameState({ connectionMode }) })
      const html = treeText(view.render())
      expect(html).toContain(label)
      expect(html).toContain('权限检查中')
      expect(html).toContain('显示模式检查中')
      expect(html).toContain('识屏检查中')
      expect(html).not.toContain('权限正常')
      expect(html).not.toContain('无边框就绪')
    }
  )

  it('uses measured diagnostic status and routes each actionable capsule to its settings section', async () => {
    mocks.getDiagnostics.mockResolvedValue(
      diagnostic({
        leagueElevatedMismatch: true,
        exclusiveFullscreenSuspected: true,
        connectionMode: 'live-in-game',
        ocrEngineSummary:
          'GDI局部抓屏 + 图标指纹(100张) + Tesseract兜底 | Tesseract命中 1 张 (24ms, 1920x1080)',
        perfTelemetry: perfSnapshot({ active: true, iconPassCount: 1 }),
        ocrTelemetry: {
          iconFastHit: 0,
          iconFusionHit: 0,
          winrtAttempts: 1,
          winrtHits: 0,
          winrtEmpty: 0,
          winrtErrors: 1,
          tesseractTriggers: 1,
          tesseractHits: 1,
          tesseractEmpty: 0,
          tesseractFailures: 0,
          tesseractTimeouts: 0,
          tesseractLangSource: 'local-cache'
        }
      })
    )
    const view = mount({ gameState: makeGameState({ connectionMode: 'live-in-game' }) })
    const tree = await view.flush()
    const permission = findTreeElement(
      tree,
      (node) => node.type === Button && treeText(node.props.children) === '需管理员权限一致'
    )
    expect(permission.props.className).toContain('text-red-300')
    const display = findTreeElement(
      tree,
      (node) => node.type === Button && treeText(node.props.children) === '疑似独占全屏'
    )
    expect(display.props.className).toContain('text-amber-200')
    expect(display.props.title).toContain('无边框')
    expect(display.props.title).not.toContain('副屏实时伴侣模式')
    click(tree, '需管理员权限一致')
    expect(view.props.onOpenSettings).toHaveBeenLastCalledWith('about', 'diagnostics')
    click(tree, '疑似独占全屏')
    expect(view.props.onOpenSettings).toHaveBeenLastCalledWith('about', 'diagnostics')
    click(tree, '内置识屏可用')
    expect(view.props.onOpenSettings).toHaveBeenLastCalledWith('hotkeys', 'ocr')
  })

  it.each([
    [{ winrtHits: 1 }, 'WinRT 识屏可用'],
    [{ tesseractHits: 1 }, '内置识屏可用'],
    [{ iconFastHit: 1 }, '图标识屏已命中'],
    [{ winrtErrors: 1 }, '识屏待检查'],
    [{}, 'WinRT 就绪']
  ] as const)(
    'uses telemetry under the fixed auto OCR pipeline to establish OCR readiness (%j -> %s)',
    async (observed, label) => {
      const ocrTelemetry = { ...diagnostic().ocrTelemetry!, ...observed }
      mocks.getDiagnostics.mockResolvedValue(
        diagnostic({
          ocrEngineSummary: 'GDI局部抓屏 + 图标指纹(100张) + WinRT常驻管道 | 尚未触发选卡识屏',
          ocrTelemetry
        })
      )
      const html = treeText(await mount().flush())
      expect(html).toContain(label)
      if (label.includes('识屏可用')) expect(html).not.toContain('无边框就绪')
    }
  )

  it('distinguishes mode-gated live states, unobserved live capture, healthy non-black GDI capture, and fallback/black-frame attempts', async () => {
    const unknownMode = mount({
      gameState: makeGameState({
        connectionMode: 'live-in-game',
        modeSupport: {
          status: 'unknown',
          queueId: null,
          gameId: null,
          ruleset: 'unverified',
          reason: '待核验'
        }
      })
    })
    const unknownTree = await unknownMode.flush()
    const unknownDisplay = findTreeElement(
      unknownTree,
      (node) => node.type === Button && treeText(node.props.children) === '待确认模式'
    )
    expect(unknownDisplay.props.className).toContain('text-amber-200')

    const unsupportedMode = mount({
      gameState: makeGameState({
        connectionMode: 'live-in-game',
        modeSupport: {
          status: 'unsupported',
          queueId: 450,
          gameId: '1',
          ruleset: 'unverified',
          reason: '非海克斯'
        }
      })
    })
    const unsupportedTree = await unsupportedMode.flush()
    expect(treeText(unsupportedTree)).toContain('非海克斯模式·已静默')

    const unobserved = mount({ gameState: makeGameState({ connectionMode: 'live-in-game' }) })
    const unobservedTree = await unobserved.flush()
    expect(treeText(unobservedTree)).toContain('选卡时自动抓屏')
    expect(
      findTreeElement(
        unobservedTree,
        (node) => node.type === Button && treeText(node.props.children) === '选卡时自动抓屏'
      ).props.className
    ).toContain('text-muted-foreground')
    mocks.getDiagnostics.mockResolvedValue(
      diagnostic({
        connectionMode: 'live-in-game',
        perfTelemetry: perfSnapshot({
          active: true,
          gdiCaptureCount: 1,
          gdiBlackFrameCount: 0,
          iconPassCount: 1
        }),
        ocrEngineSummary:
          'GDI局部抓屏 + 图标指纹(100张) + WinRT常驻管道 | 图标秒识命中 3 张 (2ms, 1920x1080)',
        ocrTelemetry: { ...diagnostic().ocrTelemetry!, iconFastHit: 1 }
      })
    )
    const healthy = mount({ gameState: makeGameState({ connectionMode: 'live-in-game' }) })
    const healthyTree = await healthy.flush()
    const healthyDisplay = findTreeElement(
      healthyTree,
      (node) => node.type === Button && treeText(node.props.children) === '局内抓屏正常'
    )
    expect(healthyDisplay.props.className).toContain('text-emerald-300')
    expect(treeText(healthyTree)).not.toContain('无边框就绪')

    mocks.getDiagnostics.mockResolvedValue(
      diagnostic({
        connectionMode: 'live-in-game',
        perfTelemetry: perfSnapshot({ active: true, desktopFallbackCount: 1 }),
        ocrEngineSummary: '桌面抓屏 + WinRT常驻管道 | 尚未触发选卡识屏'
      })
    )
    const fallback = mount({ gameState: makeGameState({ connectionMode: 'live-in-game' }) })
    const fallbackTree = await fallback.flush()
    const fallbackDisplay = findTreeElement(
      fallbackTree,
      (node) => node.type === Button && treeText(node.props.children) === '抓屏已尝试'
    )
    expect(fallbackDisplay.props.className).toContain('text-muted-foreground')
  })

  it('reports automatic fallback success when Tesseract fallback succeeded during auto OCR', async () => {
    mocks.getDiagnostics.mockResolvedValue(
      diagnostic({
        ocrEngineSummary:
          'GDI局部抓屏 + 图标指纹(100张) + Tesseract | Tesseract命中 3 张 (18ms, 1920x1080)',
        connectionMode: 'live-in-game',
        ocrTelemetry: { ...diagnostic().ocrTelemetry!, tesseractTriggers: 1, tesseractHits: 1 }
      })
    )
    expect(treeText(await mount().flush())).toContain('内置识屏可用')
  })

  it('does not reuse the prior match capture warning during champion select or while disconnected', async () => {
    mocks.getDiagnostics.mockResolvedValue(
      diagnostic({
        exclusiveFullscreenSuspected: true,
        connectionMode: 'live-in-game',
        ocrEngineSummary: 'GDI抓屏 + WinRT常驻管道 | 尚未触发选卡识屏'
      })
    )
    for (const connectionMode of ['lcu-champ-select', 'disconnected'] as const) {
      const html = treeText(await mount({ gameState: makeGameState({ connectionMode }) }).flush())
      expect(html).not.toContain('疑似独占全屏')
      expect(html).toContain('进局后检测显示')
    }
  })

  it('refreshes only on mount and the specified dependency changes', async () => {
    const view = mount()
    await view.flush()
    expect(mocks.getDiagnostics).toHaveBeenCalledTimes(1)
    view.props.gameState = { ...view.props.gameState, lastUpdatedAt: 1 }
    view.props.prefs = { ...view.props.prefs, hudScale: 1.1 }
    await view.flush()
    expect(mocks.getDiagnostics).toHaveBeenCalledTimes(1)
    view.props.gameState = { ...view.props.gameState, connectionMode: 'lcu-champ-select' }
    await view.flush()
    expect(mocks.getDiagnostics).toHaveBeenCalledTimes(2)
    view.props.gameState = { ...view.props.gameState, candidateAugmentIds: ['1048'] }
    await view.flush()
    expect(mocks.getDiagnostics).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(60_000)
    await view.flush()
    expect(mocks.getDiagnostics).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('immediately returns to pending state while the diagnostics for a changed session are loading', async () => {
    const view = mount({ gameState: makeGameState({ connectionMode: 'lcu-champ-select' }) })
    await view.flush()
    expect(treeText(view.render())).toContain('WinRT 就绪')
    mocks.getDiagnostics.mockReturnValue(new Promise(() => {}))
    view.props.gameState = { ...view.props.gameState, connectionMode: 'live-in-game' }
    const tree = view.render()
    expect(treeText(tree)).toContain('已连接对局')
    expect(treeText(tree)).toContain('权限检查中')
    expect(treeText(tree)).toContain('显示模式检查中')
    expect(treeText(tree)).toContain('识屏检查中')
    expect(treeText(tree)).not.toContain('抓屏已就绪')
    expect(
      findTreeElement(
        tree,
        (node) => node.type === Button && treeText(node.props.children) === '显示模式检查中'
      ).props.className
    ).toContain('text-muted-foreground')
  })

  it('ignores stale requests after dependency changes and after unmount', async () => {
    const first = deferred<DiagnosticSummary>()
    const current = deferred<DiagnosticSummary>()
    mocks.getDiagnostics.mockReturnValueOnce(first.promise).mockReturnValueOnce(current.promise)
    const view = mount()
    view.render()
    view.props.gameState = { ...view.props.gameState, connectionMode: 'live-in-game' }
    view.render()
    current.resolve(
      diagnostic({
        ocrEngineSummary: 'GDI局部抓屏 + 图标指纹(100张) + Tesseract兜底 | 尚未触发选卡识屏'
      })
    )
    await view.flush()
    first.resolve(diagnostic({ leagueElevatedMismatch: true, ocrEngineSummary: 'WinRT 就绪' }))
    const html = treeText(await view.flush())
    expect(html).toContain('已连接对局')
    expect(html).toContain('内置识屏就绪')
    expect(html).toContain('权限正常')
    expect(html).not.toContain('需管理员权限一致')

    const unmounted = deferred<DiagnosticSummary>()
    mocks.getDiagnostics.mockReturnValueOnce(unmounted.promise)
    const next = mount()
    next.render()
    next.hooks.unmount()
    unmounted.resolve(diagnostic())
    await Promise.resolve()
    expect(mocks.getDiagnostics).toHaveBeenCalledTimes(3)
  })

  it('keeps failures visible without reporting unobserved readiness or retrying', async () => {
    mocks.getDiagnostics.mockRejectedValue(new Error('IPC unavailable'))
    const view = mount()
    const html = treeText(await view.flush())
    expect(html).toContain('权限待检查')
    expect(html).toContain('显示模式待检查')
    expect(html).toContain('识屏待检查')
    expect(html).not.toContain('权限正常')
    expect(html).not.toContain('抓屏已就绪')
    const diagnosticAction = findTreeElement(
      view.render(),
      (node) => node.type === Button && treeText(node.props.children) === '权限待检查'
    )
    expect(diagnosticAction.props.title).toContain('环境自检读取失败')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.getDiagnostics).toHaveBeenCalledTimes(1)
  })

  it('refreshes readiness once when the window regains focus without starting any timers', async () => {
    const listeners = new Map<string, Set<() => void>>()
    vi.stubGlobal('window', {
      hexbuddy: { getDiagnostics: mocks.getDiagnostics },
      addEventListener: (event: string, handler: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set())
        listeners.get(event)!.add(handler)
      },
      removeEventListener: (event: string, handler: () => void) => {
        listeners.get(event)?.delete(handler)
      }
    })
    mocks.getDiagnostics.mockResolvedValueOnce(diagnostic()).mockResolvedValueOnce(
      diagnostic({
        connectionMode: 'live-in-game',
        perfTelemetry: perfSnapshot({ active: true, gdiCaptureCount: 3 }),
        ocrTelemetry: {
          iconFastHit: 0,
          iconFusionHit: 0,
          winrtAttempts: 2,
          winrtHits: 1,
          winrtEmpty: 1,
          winrtErrors: 0,
          tesseractTriggers: 0,
          tesseractHits: 0,
          tesseractEmpty: 0,
          tesseractFailures: 0,
          tesseractTimeouts: 0,
          tesseractLangSource: 'unused'
        }
      })
    )
    const view = mount({ gameState: makeGameState({ connectionMode: 'live-in-game' }) })
    expect(treeText(await view.flush())).toContain('WinRT 就绪')
    expect(vi.getTimerCount()).toBe(0)
    listeners.get('focus')?.forEach((handler) => handler())
    const refreshed = treeText(await view.flush())
    expect(refreshed).toContain('局内抓屏正常')
    expect(refreshed).toContain('WinRT 识屏可用')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('refreshes silently on main-process readiness transition pushes without window focus or timers', async () => {
    let pushedHandler: (() => void) | null = null
    const unsubscribe = vi.fn(() => {
      pushedHandler = null
    })
    vi.stubGlobal('window', {
      hexbuddy: {
        getDiagnostics: mocks.getDiagnostics,
        onDiagnosticsReadinessChanged: (cb: () => void) => {
          pushedHandler = cb
          return unsubscribe
        }
      }
    })
    mocks.getDiagnostics
      .mockResolvedValueOnce(diagnostic({ connectionMode: 'live-in-game' }))
      .mockResolvedValueOnce(
        diagnostic({
          connectionMode: 'live-in-game',
          perfTelemetry: perfSnapshot({ active: true, gdiCaptureCount: 1, gdiBlackFrameCount: 0 }),
          ocrTelemetry: {
            iconFastHit: 0,
            iconFusionHit: 0,
            winrtAttempts: 1,
            winrtHits: 0,
            winrtEmpty: 1,
            winrtErrors: 0,
            tesseractTriggers: 0,
            tesseractHits: 0,
            tesseractEmpty: 0,
            tesseractFailures: 0,
            tesseractTimeouts: 0,
            tesseractLangSource: 'unused'
          }
        })
      )

    const view = mount({ gameState: makeGameState({ connectionMode: 'live-in-game' }) })
    const initial = treeText(await view.flush())
    expect(initial).toContain('选卡时自动抓屏')
    expect(initial).toContain('WinRT 就绪')
    expect(pushedHandler).toBeTypeOf('function')

    pushedHandler!()
    const updated = treeText(await view.flush())
    expect(updated).toContain('局内抓屏正常')
    expect(updated).toContain('WinRT 识屏可用')
    expect(vi.getTimerCount()).toBe(0)

    view.hooks.unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('shows red 原生组件异常 instead of 权限正常 when Win32 native FFI failed to load (Issue #22)', async () => {
    mocks.getDiagnostics.mockResolvedValue(
      diagnostic({
        isWindows: true,
        leagueElevatedMismatch: false,
        win32NativeError: 'koffi-load:ERR_DLOPEN_FAILED'
      })
    )
    const view = mount({ gameState: makeGameState({ connectionMode: 'live-in-game' }) })
    const tree = await view.flush()
    expect(treeText(tree)).toContain('原生组件异常')
    expect(treeText(tree)).not.toContain('权限正常')
    const nativeBtn = findTreeElement(
      tree,
      (node) => node.type === Button && treeText(node.props.children) === '原生组件异常'
    )
    expect(nativeBtn.props.className).toContain('text-red-300')
    expect(String(nativeBtn.props.title)).toContain('koffi-load:ERR_DLOPEN_FAILED')
  })
})
