import { useHudHitRegions } from './useHudHitRegions'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type {
  AugmentMeta,
  BenchSnipeTargetKind,
  BenchSuggestion,
  ChampSelectHudDiagnostics,
  GameLiveState,
  HeroMeta,
  ItemMeta,
  SubsetCardCandidate,
  TacticalAdvice,
  UserPreferences
} from '@shared/types'
import { TEN_BENCH_TEST_IDS } from './hudConstants'
import {
  adviceContextKey,
  hudSessionReducer,
  INITIAL_HUD_SESSION,
  reconcileBenchSuggestions,
  shouldShowShoppingDrawer
} from './hudPresentation'
import { buildHudStateProjectionKey } from '@shared/hudProjection'
import { buildHudAdviceRenderKey } from '@shared/hudAdviceProjection'
import { ipcErrorMessage } from '@/lib/ipcError'
import { useHudDrawerIdleTimer } from './useHudDrawerIdleTimer'
import { loadHudRequest } from './hudRequestLifecycle'
import { useChampSelectHudDiagnostics } from './useChampSelectHudDiagnostics'

export interface CustomScreenshotState {
  url: string
  width: number
  height: number
  name: string
  ocrSummary?: string
}

export function useHudSession() {
  const [heroes, setHeroes] = useState<Record<string, HeroMeta>>({})
  const [augments, setAugments] = useState<Record<string, AugmentMeta>>({})
  const [items, setItems] = useState<Record<string, ItemMeta>>({})
  const [{ gameState, drawerPreference }, dispatchHud] = useReducer(
    hudSessionReducer,
    INITIAL_HUD_SESSION
  )
  const [prefs, setPrefs] = useState<UserPreferences | null>(null)
  const [benchList, setBenchList] = useState<BenchSuggestion[]>([])
  const [subsetCards, setSubsetCards] = useState<SubsetCardCandidate[]>([])
  const [benchRequestState, setBenchRequestState] =
    useState<ChampSelectHudDiagnostics['benchRequestState']>('idle')
  const [advice, setAdvice] = useState<TacticalAdvice | null>(null)

  const [ocrBusy, setOcrBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [expBusyHeroId, setExpBusyHeroId] = useState<string | null>(null)
  const [expPrepBusy, setExpPrepBusy] = useState<'spells' | 'items' | null>(null)
  const [expFeedback, setExpFeedback] = useState<string | null>(null)
  const expFeedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [hudBootstrapError, setHudBootstrapError] = useState<string | null>(null)
  const [hudBootstrapRetry, setHudBootstrapRetry] = useState(0)
  const actionErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hudMounted = useRef(true)
  const lastAdviceContext = useRef('')
  const ocrInFlight = useRef(false)
  const modeConfirmInFlight = useRef(false)
  const [modeConfirmBusy, setModeConfirmBusy] = useState(false)
  const champSelectRefreshInFlight = useRef(false)
  const [champSelectRefreshBusy, setChampSelectRefreshBusy] = useState(false)
  const [hoveredBar, setHoveredBar] = useState(false)
  const collapseDrawer = useCallback(() => dispatchHud({ type: 'set-drawer', expanded: false }), [])
  useHudDrawerIdleTimer(gameState, drawerPreference, hoveredBar, collapseDrawer)
  const lastGameStateTs = useRef(0)
  const showActionError = useCallback((message: string | null): void => {
    if (!hudMounted.current) return
    if (actionErrorTimer.current) {
      clearTimeout(actionErrorTimer.current)
      actionErrorTimer.current = null
    }
    setActionError(message)
    if (message) {
      actionErrorTimer.current = setTimeout(() => {
        actionErrorTimer.current = null
        setActionError((previous) => (previous === message ? null : previous))
      }, 4000)
    }
  }, [])

  const [hostSize, setHostSize] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1920,
    h: typeof window !== 'undefined' ? window.innerHeight : 1080
  })
  const updateHostSize = useCallback((next: { w: number; h: number }): void => {
    setHostSize((previous) => (previous.w === next.w && previous.h === next.h ? previous : next))
  }, [])

  const [simPresetId, setSimPresetId] = useState<string>('native')

  useHudHitRegions(updateHostSize)
  useChampSelectHudDiagnostics(
    gameState,
    heroes,
    benchList,
    prefs?.enableBenchBadges !== false,
    benchRequestState,
    hostSize
  )

  useEffect(() => {
    let mounted = true
    const updated = { catalog: false, prefs: false, game: false }
    const cancelBootstrap = loadHudRequest(
      () => window.hexbuddy.getHudBootstrap(),
      (boot) => {
        if (!mounted) return
        setHudBootstrapError(null)
        showActionError(null)
        if (!updated.catalog) {
          setHeroes(boot.heroes)
          setAugments(boot.augments)
          setItems(boot.items)
        }
        if (!updated.game && boot.gameState.lastUpdatedAt >= lastGameStateTs.current) {
          lastGameStateTs.current = boot.gameState.lastUpdatedAt
          dispatchHud({ type: 'game-state', state: boot.gameState })
        }
        if (!updated.prefs) setPrefs(boot.prefs)
      },
      (_error, willRetry) => {
        if (willRetry) showActionError('HUD 初始化失败，正在自动重试')
        else setHudBootstrapError('HUD 初始化失败，请检查数据或重启助手重试')
      }
    )

    const unsubState = window.hexbuddy.onGameStateUpdated((st) => {
      if (!mounted) return
      if (st.lastUpdatedAt >= lastGameStateTs.current) {
        updated.game = true
        lastGameStateTs.current = st.lastUpdatedAt
        dispatchHud({ type: 'game-state', state: st })
      }
    })
    const unsubPrefs = window.hexbuddy.onPrefsUpdated((p) => {
      if (!mounted) return
      updated.prefs = true
      setPrefs(p)
    })
    const unsubCatalog = window.hexbuddy.onCatalogUpdated((cat) => {
      if (!mounted) return
      updated.catalog = true
      setHeroes(cat.heroes)
      setAugments(cat.augments)
      setItems(cat.items)
    })
    return () => {
      mounted = false
      cancelBootstrap()
      unsubState()
      unsubPrefs()
      unsubCatalog()
    }
  }, [showActionError, hudBootstrapRetry])

  const previousGameState = useRef<GameLiveState | null>(null)
  useEffect(() => {
    const prev = previousGameState.current
    previousGameState.current = gameState
    if (!gameState) return
    if (
      (prev?.connectionMode === 'lcu-champ-select' &&
        gameState.connectionMode !== 'lcu-champ-select') ||
      (prev?.connectionMode === 'live-in-game' && gameState.connectionMode === 'disconnected')
    ) {
      const timer = setTimeout(() => window.hexbuddy.releaseRendererCache(), 500)
      return () => clearTimeout(timer)
    }
  }, [gameState?.connectionMode])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as {
      __setHexSimPreset?: (presetId: string, fullBench?: boolean) => void
    }
    w.__setHexSimPreset = (presetId: string, fullBench?: boolean) => {
      setSimPresetId(presetId)
      if (fullBench) {
        const validIds = TEN_BENCH_TEST_IDS.filter((id) => heroes[id])
        if (validIds.length > 0) {
          window.hexbuddy.updateSimulatorState({ benchHeroIds: validIds })
        }
      }
    }
    return () => {
      delete w.__setHexSimPreset
    }
  }, [heroes])

  const heroId = gameState?.myHeroId || null
  const isSimulator = gameState?.connectionMode === 'simulator'
  const drawerOpen = Boolean(
    gameState &&
    shouldShowShoppingDrawer(gameState, drawerPreference, prefs?.enableFountainStrip !== false)
  )
  useEffect(() => {
    window.hexbuddy.setHudDrawerOpen(drawerOpen)
    return () => window.hexbuddy.setHudDrawerOpen(false)
  }, [drawerOpen])
  useEffect(() => {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
    const onVisibilityChange = (): void => {
      if (document.hidden) {
        setHoveredBar(false)
        if (!isSimulator && drawerOpen) collapseDrawer()
      } else {
        window.hexbuddy.setHudDrawerOpen(drawerOpen)
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [collapseDrawer, drawerOpen, isSimulator])
  const tacticalFingerprint =
    gameState && heroId ? buildHudStateProjectionKey(gameState, drawerOpen) : ''
  const benchFingerprint = gameState
    ? [
        gameState.myHeroId || '',
        gameState.modeSupport?.status || '',
        gameState.champSelectRefreshRevision || 0,
        gameState.allyHeroIds.join(','),
        gameState.benchHeroIds.join(','),
        (prefs?.favoriteHeroIds || []).join(',')
      ].join('|')
    : ''
  const subsetFingerprint = gameState
    ? [
        gameState.connectionMode,
        gameState.myHeroId || '',
        gameState.modeSupport?.status || '',
        gameState.champSelectRefreshRevision || 0,
        gameState.allyHeroIds.join(','),
        (gameState.subsetHeroIds ?? []).join(','),
        (prefs?.favoriteHeroIds || []).join(',')
      ].join('|')
    : ''
  useEffect(() => {
    hudMounted.current = true
    return () => {
      hudMounted.current = false
      if (actionErrorTimer.current) clearTimeout(actionErrorTimer.current)
      if (expFeedbackTimer.current) clearTimeout(expFeedbackTimer.current)
    }
  }, [])

  const showExpFeedback = useCallback((message: string | null): void => {
    if (!hudMounted.current) return
    if (expFeedbackTimer.current) {
      clearTimeout(expFeedbackTimer.current)
      expFeedbackTimer.current = null
    }
    setExpFeedback(message)
    if (message) {
      expFeedbackTimer.current = setTimeout(() => {
        expFeedbackTimer.current = null
        setExpFeedback((prev) => (prev === message ? null : prev))
      }, 3500)
    }
  }, [])

  const contextKey = adviceContextKey(gameState, heroId)
  useEffect(() => {
    if (!tacticalFingerprint || !heroId) {
      lastAdviceContext.current = ''
      setAdvice(null)
      return
    }
    if (lastAdviceContext.current !== contextKey) {
      lastAdviceContext.current = contextKey
      setAdvice(null)
    }
    return loadHudRequest(
      () => window.hexbuddy.getTacticalAdvice(heroId),
      (next) => {
        if (gameState)
          setAdvice((previous) =>
            buildHudAdviceRenderKey(previous, gameState, drawerOpen) ===
            buildHudAdviceRenderKey(next, gameState, drawerOpen)
              ? previous
              : next
          )
      },
      (_error, willRetry) =>
        showActionError(
          gameState?.connectionMode === 'lcu-champ-select'
            ? willRetry
              ? '选人推荐读取失败，请稍候自动刷新'
              : '选人推荐暂不可用，请重启助手重试'
            : '推荐读取失败，可重新识别后重试'
        )
    )
  }, [tacticalFingerprint, contextKey, heroId, heroes, augments, items, showActionError])

  useEffect(() => {
    if (!gameState) {
      setBenchRequestState('idle')
      return
    }
    setBenchList((previous) => reconcileBenchSuggestions(previous, gameState.benchHeroIds))
    if (gameState.benchHeroIds.length > 0) {
      setBenchRequestState('loading')
      return loadHudRequest(
        () =>
          window.hexbuddy.getBenchSuggestions(
            gameState.myHeroId,
            gameState.allyHeroIds,
            gameState.benchHeroIds
          ),
        (next) => {
          setBenchList(next)
          setBenchRequestState('ready')
        },
        (_error, willRetry) => {
          setBenchRequestState(willRetry ? 'retrying' : 'failed')
          showActionError(
            willRetry
              ? '替补席胜率读取失败，正在自动重试'
              : gameState.connectionMode === 'lcu-champ-select'
                ? '替补席胜率暂不可用，请点击「刷新选人 HUD」重试'
                : '替补席胜率暂不可用，请重启助手重试'
          )
        }
      )
    } else {
      setBenchList([])
      setBenchRequestState('idle')
    }
  }, [benchFingerprint, heroes, augments, items, showActionError])

  useEffect(() => {
    const subsetIds = gameState?.subsetHeroIds ?? []
    if (
      !gameState ||
      Boolean(gameState.myHeroId) ||
      subsetIds.length === 0 ||
      (gameState.connectionMode !== 'lcu-champ-select' &&
        !(gameState.connectionMode === 'simulator' && gameState.simulatorScene === 'champ-select'))
    ) {
      setSubsetCards([])
      return
    }
    return loadHudRequest(
      () => window.hexbuddy.getSubsetCardComparison(gameState.allyHeroIds, subsetIds),
      (next) => setSubsetCards(next),
      () => setSubsetCards([])
    )
  }, [subsetFingerprint, heroes, augments, items])

  const enterInteractive = (): void => {
    setHoveredBar(true)
    window.hexbuddy.setHudInteractive(true)
  }

  const leaveInteractive = (): void => {
    setHoveredBar(false)
    window.hexbuddy.setHudInteractive(false)
  }

  const handleManualOcr = async (): Promise<void> => {
    if (!hudMounted.current || ocrInFlight.current) return
    ocrInFlight.current = true
    setOcrBusy(true)
    showActionError(null)
    try {
      const result = await window.hexbuddy.captureScreenOcr()
      if (!result.matchedAugmentIds.length)
        showActionError(result.error || '未识别到海克斯卡片，请确认选卡界面完全显示后重试')
    } catch (error: unknown) {
      showActionError(ipcErrorMessage(error, '识屏异常，请稍后重试'))
    } finally {
      ocrInFlight.current = false
      if (hudMounted.current) setOcrBusy(false)
    }
  }

  const handleConfirmMayhemMode = async (): Promise<void> => {
    if (!hudMounted.current || modeConfirmInFlight.current) return
    modeConfirmInFlight.current = true
    setModeConfirmBusy(true)
    showActionError(null)
    try {
      await window.hexbuddy.confirmCurrentMayhemMode()
    } catch (error: unknown) {
      showActionError(ipcErrorMessage(error, '本局模式确认失败，请稍后重试'))
    } finally {
      modeConfirmInFlight.current = false
      if (hudMounted.current) setModeConfirmBusy(false)
    }
  }

  const handleChampSelectRefresh = async (): Promise<void> => {
    if (!hudMounted.current || champSelectRefreshInFlight.current) return
    champSelectRefreshInFlight.current = true
    setChampSelectRefreshBusy(true)
    showActionError(null)
    try {
      await window.hexbuddy.refreshChampSelectHud()
    } catch (error: unknown) {
      showActionError(ipcErrorMessage(error, '选人 HUD 刷新失败，请稍后重试'))
    } finally {
      champSelectRefreshInFlight.current = false
      if (hudMounted.current) setChampSelectRefreshBusy(false)
    }
  }

  const handleManualBenchSwap = async (targetHeroId: string): Promise<void> => {
    if (!hudMounted.current || expBusyHeroId) return
    setExpBusyHeroId(targetHeroId)
    try {
      const res = await window.hexbuddy.manualBenchSwap(targetHeroId)
      showExpFeedback(res.message)
    } catch (error: unknown) {
      showExpFeedback(ipcErrorMessage(error, '换用备选席失败'))
    } finally {
      if (hudMounted.current) setExpBusyHeroId(null)
    }
  }

  const handleStartBenchSnipe = async (
    targetHeroId: string,
    kind: BenchSnipeTargetKind
  ): Promise<void> => {
    if (!hudMounted.current) return
    try {
      const res = await window.hexbuddy.startBenchSnipe(targetHeroId, kind)
      showExpFeedback(res.message)
    } catch (error: unknown) {
      showExpFeedback(ipcErrorMessage(error, '启动盯防失败'))
    }
  }

  const handleCancelBenchSnipe = async (): Promise<void> => {
    if (!hudMounted.current) return
    try {
      const res = await window.hexbuddy.cancelBenchSnipe()
      showExpFeedback(res.message)
    } catch (error: unknown) {
      showExpFeedback(ipcErrorMessage(error, '取消盯防失败'))
    }
  }

  const handleApplyRecommendedSpells = async (): Promise<void> => {
    if (!hudMounted.current || expPrepBusy) return
    setExpPrepBusy('spells')
    try {
      const res = await window.hexbuddy.applyRecommendedSpells()
      showExpFeedback(res.message)
    } catch (error: unknown) {
      showExpFeedback(ipcErrorMessage(error, '同步推荐技能失败'))
    } finally {
      if (hudMounted.current) setExpPrepBusy(null)
    }
  }

  const handleSyncHeroItemSets = async (): Promise<void> => {
    if (!hudMounted.current || expPrepBusy) return
    setExpPrepBusy('items')
    try {
      const res = await window.hexbuddy.syncHeroItemSets()
      showExpFeedback(res.message)
    } catch (error: unknown) {
      showExpFeedback(ipcErrorMessage(error, '写入商店方案失败'))
    } finally {
      if (hudMounted.current) setExpPrepBusy(null)
    }
  }

  return {
    heroes,
    augments,
    items,
    gameState,
    prefs,
    benchList,
    subsetCards,
    advice,
    heroId,
    hostSize,
    simPresetId,
    setSimPresetId,
    ocrBusy,
    actionError,
    hudBootstrapError,
    retryHudBootstrap: () => setHudBootstrapRetry((attempt) => attempt + 1),
    handleManualOcr,
    handleConfirmMayhemMode,
    modeConfirmBusy,
    handleChampSelectRefresh,
    champSelectRefreshBusy,
    expBusyHeroId,
    expPrepBusy,
    expFeedback,
    handleManualBenchSwap,
    handleStartBenchSnipe,
    handleCancelBenchSnipe,
    handleApplyRecommendedSpells,
    handleSyncHeroItemSets,
    setOcrBusy,
    hoveredBar,
    drawerPreference,
    setShoppingDrawerOpen: (expanded: boolean) => dispatchHud({ type: 'set-drawer', expanded }),
    enterInteractive,
    leaveInteractive
  }
}
