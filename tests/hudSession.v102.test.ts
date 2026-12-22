import React, { type DependencyList, type EffectCallback } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import type {
  BenchSuggestion,
  GameLiveState,
  TacticalAdvice,
  UserPreferences
} from '../src/shared/types'
import type { HexBuddyApi } from '../src/preload/index'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { deferred, findTreeElement, treeText } from './helpers/reactTreeUtils'
import { HudBootstrapFallback } from '../src/renderer/src/features/hud/components/HudBootstrapFallback'

// Execute the hook's effects and handlers without a DOM; only React scheduling and hit-region I/O are replaced.
const mocks = vi.hoisted(() => ({
  effects: [] as EffectCallback[],
  state: null as GameLiveState | null,
  hooks: null as ReactHookHarness | null,
  useState: vi.fn((initial: unknown) => [
    typeof initial === 'function' ? (initial as () => unknown)() : initial,
    vi.fn()
  ]),
  advice: vi.fn(),
  confirm: vi.fn(),
  unsubscribe: vi.fn()
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) =>
    mocks.hooks ? mocks.hooks.useState(initial) : mocks.useState(initial),
  useRef: (value: unknown) => (mocks.hooks ? mocks.hooks.useRef(value) : { current: value }),
  useReducer: (reducer: (state: unknown, action: unknown) => unknown, initial: unknown) =>
    mocks.hooks
      ? mocks.hooks.useReducer(reducer, initial)
      : [{ gameState: mocks.state, drawerPreference: null }, vi.fn()],
  useCallback: (callback: (...args: never[]) => unknown, deps: DependencyList) =>
    mocks.hooks ? mocks.hooks.useCallback(callback, deps) : callback,
  useEffect: (effect: EffectCallback, deps?: DependencyList) => {
    if (mocks.hooks) mocks.hooks.useEffect(effect, deps)
    else mocks.effects.push(effect)
  }
}))
vi.mock('../src/renderer/src/features/hud/useHudHitRegions', () => ({ useHudHitRegions: vi.fn() }))
import { useHudSession } from '../src/renderer/src/features/hud/useHudSession'
import { useChampSelectHudDiagnostics } from '../src/renderer/src/features/hud/useChampSelectHudDiagnostics'

const cleanup: Array<() => void> = []
const setStateCalls = () =>
  mocks.useState.mock.results.flatMap(
    (result) => (result.value[1] as ReturnType<typeof vi.fn>).mock.calls
  )
function mountSession() {
  const session = useHudSession()
  for (const effect of mocks.effects) {
    const dispose = effect()
    if (dispose) cleanup.push(dispose)
  }
  return session
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.stubGlobal('document', { querySelectorAll: vi.fn().mockReturnValue([]) })
  mocks.hooks = null
  mocks.effects.length = 0
  mocks.state = makeGameState({ connectionMode: 'lcu-champ-select', myHeroId: '22' })
  mocks.advice.mockResolvedValue(null)
  mocks.confirm.mockResolvedValue(undefined)
  vi.stubGlobal('window', {
    innerWidth: 1920,
    innerHeight: 1080,
    hexbuddy: {
      getHudBootstrap: vi.fn().mockResolvedValue({
        gameState: mocks.state,
        heroes: {},
        augments: {},
        items: {},
        prefs: DEFAULT_USER_PREFERENCES
      }),
      onGameStateUpdated: () => mocks.unsubscribe,
      onPrefsUpdated: () => mocks.unsubscribe,
      onCatalogUpdated: () => mocks.unsubscribe,
      getTacticalAdvice: mocks.advice,
      confirmCurrentMayhemMode: mocks.confirm,
      setHudDrawerOpen: vi.fn(),
      reportChampSelectHudDiagnostics: vi.fn()
    }
  })
})
afterEach(() => {
  mocks.hooks?.unmount()
  mocks.hooks = null
  for (const dispose of cleanup.splice(0)) dispose()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

type HudBootstrap = Awaited<ReturnType<HexBuddyApi['getHudBootstrap']>>
type HudCatalog = Parameters<Parameters<HexBuddyApi['onCatalogUpdated']>[0]>[0]

describe('player-facing HUD loading and refresh lifecycle', () => {
  const seed = readSeedBundle()
  let bootstrap: HudBootstrap
  let onState: (state: GameLiveState) => void
  let onPrefs: (prefs: UserPreferences) => void
  let onCatalog: (catalog: HudCatalog) => void
  let loadBootstrap: ReturnType<typeof vi.fn>
  let loadBench: ReturnType<typeof vi.fn>
  const bench = (winRate = 0.53): BenchSuggestion => ({
    heroId: '14',
    benchIndex: 0,
    tier: 'T1',
    winRate,
    deltaVsCurrent: 0.02,
    isFavorite: false,
    isMayhemBonusHero: false,
    score: winRate,
    shortTag: 'T1',
    reason: '统计参考'
  })
  const flush = () => mocks.hooks!.flush(useHudSession)

  beforeEach(() => {
    mocks.hooks = new ReactHookHarness()
    bootstrap = {
      heroes: seed.heroes,
      augments: seed.augments,
      items: seed.items,
      prefs: DEFAULT_USER_PREFERENCES,
      gameState: makeGameState({
        connectionMode: 'lcu-champ-select',
        myHeroId: '22',
        allyHeroIds: ['22'],
        benchHeroIds: ['14'],
        lastUpdatedAt: 100
      })
    }
    loadBootstrap = vi.fn().mockResolvedValue(bootstrap)
    loadBench = vi.fn().mockResolvedValue([bench()])
    vi.stubGlobal('window', {
      innerWidth: 1920,
      innerHeight: 1080,
      hexbuddy: {
        getHudBootstrap: loadBootstrap,
        getTacticalAdvice: mocks.advice,
        getBenchSuggestions: loadBench,
        onGameStateUpdated: (callback: typeof onState) => {
          onState = callback
          return mocks.unsubscribe
        },
        onPrefsUpdated: (callback: typeof onPrefs) => {
          onPrefs = callback
          return mocks.unsubscribe
        },
        onCatalogUpdated: (callback: typeof onCatalog) => {
          onCatalog = callback
          return mocks.unsubscribe
        },
        setHudDrawerOpen: vi.fn(),
        releaseRendererCache: vi.fn(),
        showMainWindow: vi.fn(),
        toggleMiniOverlay: vi.fn(),
        reportChampSelectHudDiagnostics: vi.fn()
      }
    })
  })

  it.each(['catalog', 'prefs', 'game'] as const)(
    'does not replace a newer %s push with a late bootstrap',
    async (field) => {
      const pending = deferred<HudBootstrap>()
      loadBootstrap.mockReturnValueOnce(pending.promise)
      await flush()
      const catalog: HudCatalog = {
        meta: seed.meta,
        heroes: { '22': { ...seed.heroes['22'], name: '最新英雄资料' } },
        augments: {},
        items: {}
      }
      const prefs = { ...DEFAULT_USER_PREFERENCES, enableBenchBadges: false }
      const gameState = { ...bootstrap.gameState, myHeroId: '14' }
      if (field === 'catalog') onCatalog(catalog)
      else if (field === 'prefs') onPrefs(prefs)
      else onState(gameState)
      pending.resolve(bootstrap)
      const session = await flush()
      expect(session.heroes).toEqual(field === 'catalog' ? catalog.heroes : bootstrap.heroes)
      expect(session.augments).toEqual(field === 'catalog' ? catalog.augments : bootstrap.augments)
      expect(session.items).toEqual(field === 'catalog' ? catalog.items : bootstrap.items)
      expect(session.prefs).toEqual(field === 'prefs' ? prefs : bootstrap.prefs)
      expect(session.gameState).toEqual(field === 'game' ? gameState : bootstrap.gameState)
    }
  )

  it('refreshes bench win rates when catalog data changes without a hero or bench change', async () => {
    await flush()
    loadBench.mockResolvedValueOnce([bench(0.58)])
    onCatalog({
      meta: seed.meta,
      heroes: { ...seed.heroes, '14': { ...seed.heroes['14'], smoothedWinRate: 0.58 } },
      augments: seed.augments,
      items: seed.items
    })
    const session = await flush()
    expect(loadBench).toHaveBeenCalledTimes(2)
    expect(session.benchList[0].winRate).toBe(0.58)
  })

  it.each(['bootstrap', 'advice', 'bench'] as const)(
    'recovers a transient %s failure while selection stays unchanged',
    async (field) => {
      const request =
        field === 'bootstrap' ? loadBootstrap : field === 'advice' ? mocks.advice : loadBench
      request.mockRejectedValueOnce(new Error('temporary IPC failure'))
      let session = await flush()
      expect(session.actionError).toBeTruthy()
      await vi.advanceTimersByTimeAsync(1000)
      session = await flush()
      expect(request).toHaveBeenCalledTimes(2)
      if (field === 'bootstrap') expect(session.heroes['22']).toEqual(seed.heroes['22'])
      if (field === 'bench') expect(session.benchList).toEqual([bench()])
    }
  )

  it('shows a recoverable status instead of a blank HUD when game state has not loaded', async () => {
    const openMain = vi.fn()
    const retry = vi.fn()
    const hideHud = vi.fn()
    const props = {
      message: 'HUD 初始化失败，请检查数据或重启助手重试',
      onRetry: retry,
      onOpenMain: openMain,
      onHideHud: hideHud
    }
    const tree = await Promise.resolve(HudBootstrapFallback(props))
    const markup = renderToStaticMarkup(React.createElement(React.Fragment, null, tree))
    expect(markup).toContain('role="alert"')
    expect(markup).toContain('HUD 初始化失败，请检查数据或重启助手重试')
    expect(
      treeText(
        findTreeElement(
          tree,
          (node) => node.type === 'button' && treeText(node.props.children).includes('打开主窗口')
        )
      )
    ).toContain('打开主窗口')
    findTreeElement(
      tree,
      (node) => node.type === 'button' && treeText(node.props.children) === '重试'
    ).props.onClick?.({} as React.MouseEvent<HTMLElement>)
    findTreeElement(
      tree,
      (node) => node.type === 'button' && treeText(node.props.children).includes('打开主窗口')
    ).props.onClick?.({} as React.MouseEvent<HTMLElement>)
    findTreeElement(
      tree,
      (node) => node.type === 'button' && node.props['aria-label'] === '隐藏 HUD'
    ).props.onClick?.({} as React.MouseEvent<HTMLElement>)
    expect(retry).toHaveBeenCalledOnce()
    expect(openMain).toHaveBeenCalledOnce()
    expect(hideHud).toHaveBeenCalledOnce()
  })

  it('keeps initialization failure visible until bootstrap recovery succeeds', async () => {
    loadBootstrap.mockRejectedValue(new Error('persistent failure'))
    await flush()
    await vi.advanceTimersByTimeAsync(30_000)
    expect((await flush()).hudBootstrapError).toBe('HUD 初始化失败，请检查数据或重启助手重试')
    loadBootstrap.mockResolvedValueOnce(bootstrap)
    const session = await flush()
    session.retryHudBootstrap()
    await flush()
    expect((await flush()).hudBootstrapError).toBeNull()
  })

  it('does not poll repeatedly after the bounded loading retries are exhausted', async () => {
    loadBench.mockRejectedValue(new Error('unavailable'))
    await flush()
    await vi.advanceTimersByTimeAsync(30_000)
    const session = await flush()
    expect(loadBench).toHaveBeenCalledTimes(3)
    expect(session.benchList).toEqual([])
  })

  it('reloads missing bench badges after a manual refresh with an unchanged roster', async () => {
    loadBench.mockRejectedValue(new Error('unavailable'))
    await flush()
    await vi.advanceTimersByTimeAsync(30_000)
    expect((await flush()).benchList).toEqual([])
    expect(loadBench).toHaveBeenCalledTimes(3)
    loadBench.mockResolvedValue([bench()])
    const refreshed = { ...bootstrap.gameState, champSelectRefreshRevision: 1, lastUpdatedAt: 101 }
    onState(refreshed)
    expect((await flush()).benchList).toEqual([bench()])
    expect(loadBench).toHaveBeenCalledTimes(4)
  })

  it('discards an older bench response when a manual refresh starts a new request', async () => {
    const pending = deferred<BenchSuggestion[]>()
    loadBench.mockReturnValueOnce(pending.promise)
    await flush()
    loadBench.mockResolvedValueOnce([bench(0.58)])
    const refreshed = { ...bootstrap.gameState, champSelectRefreshRevision: 1, lastUpdatedAt: 101 }
    onState(refreshed)
    expect((await flush()).benchList).toEqual([bench(0.58)])
    pending.resolve([bench(0.51)])
    expect((await flush()).benchList).toEqual([bench(0.58)])
  })

  it('reports exhausted bench retries separately from a recovered successful request', async () => {
    loadBench.mockRejectedValue(new Error('PRIVATE IPC details'))
    await flush()
    await vi.advanceTimersByTimeAsync(30_000)
    await flush()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(window.hexbuddy.reportChampSelectHudDiagnostics).toHaveBeenLastCalledWith(
      expect.objectContaining({
        benchRequestState: 'failed',
        suggestionsCount: 0,
        badgeElements: 0
      })
    )
    loadBench.mockResolvedValue([bench()])
    onState({ ...bootstrap.gameState, champSelectRefreshRevision: 1, lastUpdatedAt: 101 })
    await flush()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(window.hexbuddy.reportChampSelectHudDiagnostics).toHaveBeenLastCalledWith(
      expect.objectContaining({
        benchRequestState: 'ready',
        suggestionsCount: 1,
        mappedSuggestionsCount: 1
      })
    )
    expect(
      JSON.stringify(vi.mocked(window.hexbuddy.reportChampSelectHudDiagnostics).mock.calls)
    ).not.toContain('PRIVATE')
  })

  it('cancels retries and old bench responses after the current bench changes', async () => {
    loadBench.mockRejectedValueOnce(new Error('unavailable'))
    await flush()
    const pending = deferred<BenchSuggestion[]>()
    loadBench.mockReturnValueOnce(pending.promise)
    onState({ ...bootstrap.gameState, benchHeroIds: ['99'], lastUpdatedAt: 101 })
    await flush()
    onState({ ...bootstrap.gameState, benchHeroIds: [], lastUpdatedAt: 102 })
    await flush()
    pending.resolve([bench()])
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await flush()).benchList).toEqual([])
    expect(loadBench).toHaveBeenCalledTimes(2)
  })

  it('clears the previous champion advice immediately while a newly selected hero loads', async () => {
    const advice: TacticalAdvice = {
      route: {
        id: 'ad',
        style: 'AD_CRIT',
        tempo: 'attacks',
        title: '旧英雄路线',
        source: 'hero-default',
        evidence: [],
        warning: null,
        itemIds: [],
        bootId: '',
        playstyleTip: ''
      },
      shopping: { status: 'planning', reason: '' },
      headline: '旧英雄推荐',
      threatRadar: {
        enemyApRatio: 0,
        enemyAdRatio: 0,
        enemyTankCount: 0,
        enemyHealThreat: 0,
        enemyDiveThreat: 0,
        fedBossHeroId: null,
        fedBossKills: 0,
        allyDamageWarning: null,
        enemyShieldThreat: 0
      },
      recommendedShoe: null,
      immediateNextItem: null,
      dynamicBuildPlan: [],
      situationalCandidates: [],
      counterItemIds: [],
      nextAugmentFocus: '',
      playstyleTips: []
    }
    mocks.advice.mockResolvedValue(advice)
    expect((await flush()).advice).toEqual(advice)
    const pending = deferred<TacticalAdvice>()
    mocks.advice.mockReturnValueOnce(pending.promise)
    onState({ ...bootstrap.gameState, myHeroId: '14', lastUpdatedAt: 101 })
    expect((await flush()).advice).toBeNull()
    pending.resolve({ ...advice, headline: '新英雄推荐' })
    expect((await flush()).advice?.headline).toBe('新英雄推荐')
  })

  it('does not refetch recommendations for repeated state pushes that change only timestamps', async () => {
    await flush()
    const adviceCalls = mocks.advice.mock.calls.length
    const benchCalls = loadBench.mock.calls.length
    onState({ ...bootstrap.gameState, lastUpdatedAt: 101 })
    await flush()
    expect(mocks.advice).toHaveBeenCalledTimes(adviceCalls)
    expect(loadBench).toHaveBeenCalledTimes(benchCalls)
  })

  it('ignores saved subscription callbacks after unmount and releases all retries', async () => {
    loadBench.mockRejectedValue(new Error('unavailable'))
    await flush()
    mocks.hooks!.unmount()
    onState({ ...bootstrap.gameState, myHeroId: '14' })
    onPrefs({ ...DEFAULT_USER_PREFERENCES, enableBenchBadges: false })
    onCatalog({ ...seed, heroes: {} })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(loadBench).toHaveBeenCalledOnce()
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('HUD recommendation and confirmation failures', () => {
  it.each(['lcu-champ-select', 'live-in-game'] as const)(
    'explains advice failures in %s without the wrong recovery action',
    async (connectionMode) => {
      mocks.state = makeGameState({ connectionMode, myHeroId: '22' })
      mocks.advice.mockRejectedValue(new Error('unavailable'))
      mountSession()
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.advice).toHaveBeenCalledWith('22')
      expect(setStateCalls()).toContainEqual([
        connectionMode === 'lcu-champ-select'
          ? '选人推荐读取失败，请稍候自动刷新'
          : '推荐读取失败，可重新识别后重试'
      ])
    }
  )
  it('locks duplicate confirmations, exposes the IPC message and permits a retry after failure', async () => {
    let reject!: (error: Error) => void
    mocks.confirm.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        })
    )
    const session = mountSession()
    const pending = session.handleConfirmMayhemMode()
    await session.handleConfirmMayhemMode()
    expect(mocks.confirm).toHaveBeenCalledOnce()
    reject(
      new Error("Error invoking remote method 'game:confirm-mayhem-mode': Error: 选人会话已结束")
    )
    await pending
    expect(setStateCalls()).toContainEqual(['选人会话已结束'])
    await session.handleConfirmMayhemMode()
    expect(mocks.confirm).toHaveBeenCalledTimes(2)
  })
  it('ignores a failed recommendation after cleanup and releases all three IPC subscriptions', async () => {
    let reject!: (error: Error) => void
    mocks.advice.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        })
    )
    mountSession()
    for (const dispose of cleanup.splice(0)) dispose()
    reject(new Error('late failure'))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(3)
    expect(setStateCalls()).not.toContainEqual(['选人推荐读取失败，请稍候自动刷新'])
  })
  it('does not schedule error timers or update state when confirmation fails after unmount', async () => {
    let reject!: (error: Error) => void
    mocks.confirm.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        })
    )
    const session = mountSession()
    const pending = session.handleConfirmMayhemMode()
    for (const dispose of cleanup.splice(0)) dispose()
    const callCount = setStateCalls().length
    reject(new Error('late confirmation failure'))
    await pending
    expect(setStateCalls()).toHaveLength(callCount)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('champion-select HUD render diagnostics', () => {
  function reporter() {
    mocks.hooks = new ReactHookHarness()
    let state: GameLiveState | null = makeGameState({
      connectionMode: 'lcu-champ-select',
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: null,
        ruleset: 'unverified',
        reason: ''
      },
      benchHeroIds: ['14']
    })
    const render = () =>
      mocks.hooks!.render(() =>
        useChampSelectHudDiagnostics(state, {}, [], true, 'idle', { w: 1280, h: 720 })
      )
    return {
      render,
      update: (next: GameLiveState | null) => {
        state = next
        render()
      }
    }
  }

  it('keeps the first sample scheduled under frequent state pushes and cleans up on phase exit', async () => {
    const view = reporter()
    view.render()
    for (let tick = 0; tick < 8; tick++) {
      await vi.advanceTimersByTimeAsync(100)
      view.update(
        makeGameState({
          connectionMode: 'lcu-champ-select',
          modeSupport: undefined,
          benchHeroIds: ['14', '99'],
          lastUpdatedAt: tick
        })
      )
    }
    expect(window.hexbuddy.reportChampSelectHudDiagnostics).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(14_200)
    expect(window.hexbuddy.reportChampSelectHudDiagnostics).toHaveBeenCalledTimes(2)
    expect(window.hexbuddy.reportChampSelectHudDiagnostics).toHaveBeenLastCalledWith(
      expect.objectContaining({
        benchIdsCount: 2,
        modeStatus: 'unknown',
        modeBlocked: true,
        badgeElements: 0
      })
    )
    view.update(makeGameState({ connectionMode: 'live-in-game' }))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(window.hexbuddy.reportChampSelectHudDiagnostics).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('records only badge geometry and separates offscreen from missing elements', async () => {
    const rects = [
      { x: 200, y: 80, width: 60, height: 36, right: 260, bottom: 116 },
      { x: 2000, y: 80, width: 60, height: 36, right: 2060, bottom: 116 }
    ]
    vi.mocked(document.querySelectorAll).mockReturnValue(
      rects.map((rect) => ({ getBoundingClientRect: () => rect })) as unknown as NodeListOf<Element>
    )
    const view = reporter()
    view.render()
    await vi.advanceTimersByTimeAsync(800)
    expect(window.hexbuddy.reportChampSelectHudDiagnostics).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        modeStatus: 'supported',
        modeBlocked: false,
        benchEnabled: null,
        benchFieldState: 'unknown',
        benchIdsCount: 1,
        badgeElements: 2,
        badgesInViewport: 1,
        firstBadgeRect: { x: 200, y: 80, width: 60, height: 36 },
        viewport: { width: 1280, height: 720 }
      })
    )
    mocks.hooks!.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['disconnected', 'live-in-game', 'simulator'] as const)(
    'does not sample %s or keep timers before selection',
    async (connectionMode) => {
      const view = reporter()
      view.update(makeGameState({ connectionMode }))
      await vi.advanceTimersByTimeAsync(30_000)
      expect(window.hexbuddy.reportChampSelectHudDiagnostics).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    }
  )
})

describe('native HUD calibration defaults and development-only hooks', () => {
  it('starts at the real ultra-wide screen size and native resolution', () => {
    Object.assign(window, { innerWidth: 3440, innerHeight: 1440 })
    const session = mountSession()
    expect(session.simPresetId).toBe('native')
    expect(session.hostSize).toEqual({ w: 3440, h: 1440 })
  })
  it.each([true, false])('exposes the preset debug hook only for DEV=%s', (development) => {
    vi.stubEnv('DEV', development)
    mountSession()
    const debugWindow = window as Window & { __setHexSimPreset?: (id: string) => void }
    expect(typeof debugWindow.__setHexSimPreset).toBe(development ? 'function' : 'undefined')
    if (development) {
      debugWindow.__setHexSimPreset?.('native')
      expect(setStateCalls()).toContainEqual(['native'])
    }
    for (const dispose of cleanup.splice(0)) dispose()
    expect(debugWindow.__setHexSimPreset).toBeUndefined()
  })
})
