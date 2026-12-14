import { useHudHitRegions } from './useHudHitRegions'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type {
  AugmentMeta,
  BenchSuggestion,
  GameLiveState,
  HeroMeta,
  ItemMeta,
  TacticalAdvice,
  UserPreferences
} from '@shared/types'
import { TEN_BENCH_TEST_IDS } from './hudConstants'
import { adviceContextKey, hudSessionReducer, INITIAL_HUD_SESSION, reconcileBenchSuggestions } from './hudPresentation'
import { ipcErrorMessage } from '@/lib/ipcError'
import { useHudDrawerIdleTimer } from './useHudDrawerIdleTimer'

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
  const [{ gameState, drawerPreference }, dispatchHud] = useReducer(hudSessionReducer, INITIAL_HUD_SESSION)
  const [prefs, setPrefs] = useState<UserPreferences | null>(null)
  const [benchList, setBenchList] = useState<BenchSuggestion[]>([])
  const [advice, setAdvice] = useState<TacticalAdvice | null>(null)

  const [ocrBusy, setOcrBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const actionErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hudMounted = useRef(true)
  const lastAdviceContext = useRef('')
  const ocrInFlight = useRef(false)
  const modeConfirmInFlight = useRef(false)
  const [modeConfirmBusy, setModeConfirmBusy] = useState(false)
  const [hoveredBar, setHoveredBar] = useState(false)
  const collapseDrawer = useCallback(() => dispatchHud({ type: 'set-drawer', expanded: false }), [])
  useHudDrawerIdleTimer(gameState, drawerPreference, hoveredBar, collapseDrawer)
  const lastGameStateTs = useRef(0)

  const [hostSize, setHostSize] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1920,
    h: typeof window !== 'undefined' ? window.innerHeight : 1080
  })
  const updateHostSize = useCallback((next: { w: number; h: number }): void => {
    setHostSize(previous => previous.w === next.w && previous.h === next.h ? previous : next)
  }, [])

  const [simPresetId, setSimPresetId] = useState<string>('1920x1080')

  useHudHitRegions(updateHostSize)

  useEffect(() => {
    let mounted = true
    window.hexbuddy
      .getHudBootstrap()
      .then((boot) => {
        if (!mounted) return
        setHeroes(boot.heroes)
        setAugments(boot.augments)
        setItems(boot.items)
        if (boot.gameState.lastUpdatedAt >= lastGameStateTs.current) {
          lastGameStateTs.current = boot.gameState.lastUpdatedAt
          dispatchHud({ type: 'game-state', state: boot.gameState })
        }
        setPrefs(boot.prefs)
      })
      .catch(() => {})

    const unsubState = window.hexbuddy.onGameStateUpdated((st) => {
      if (st.lastUpdatedAt >= lastGameStateTs.current) {
        lastGameStateTs.current = st.lastUpdatedAt
        dispatchHud({ type: 'game-state', state: st })
      }
    })
    const unsubPrefs = window.hexbuddy.onPrefsUpdated((p) => {
      setPrefs(p)
    })
    const unsubCatalog = window.hexbuddy.onCatalogUpdated((cat) => {
      setHeroes(cat.heroes)
      setAugments(cat.augments)
      setItems(cat.items)
    })
    return () => {
      mounted = false
      unsubState()
      unsubPrefs()
      unsubCatalog()
    }
  }, [])

  const previousGameState = useRef<GameLiveState | null>(null)
  useEffect(() => {
    const prev = previousGameState.current
    previousGameState.current = gameState
    if (!gameState) return
    if ((prev?.connectionMode === 'lcu-champ-select' && gameState.connectionMode !== 'lcu-champ-select') ||
        ((prev?.cardSlots.length ?? 0) > 0 && gameState.cardSlots.length === 0)) {
      const timer = setTimeout(() => window.hexbuddy.releaseRendererCache(), 500)
      return () => clearTimeout(timer)
    }
  }, [gameState?.connectionMode, gameState?.cardSlots.length])

  useEffect(() => {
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
  const tacticalFingerprint =
    gameState && heroId
      ? [
          heroId,
          gameState.connectionMode,
          gameState.modeSupport?.status || '',
          gameState.modeSupport?.gameId || '',
          gameState.simulatorScene || '',
          gameState.isDead,
          gameState.augmentSelection?.phase || '',
          gameState.augmentSelection?.offerId || '',
          gameState.selectedArchetypeId || '',
          gameState.currentLevel,
          Math.floor((gameState.currentGold || 0) / 50),
          gameState.allyHeroIds.join(','),
          gameState.enemyHeroIds.join(','),
          gameState.enemyPlayers
            .map((e) => `${e.heroId}:${e.kills}/${e.deaths}:${e.itemIds.join('.')}`)
            .join(';'),
          JSON.stringify(gameState.allyPlayers), gameState.lastKillerHeroId,
          JSON.stringify(gameState.resistanceFocus),
          Math.round((gameState.liveStats?.stats.attackRange ?? 0) / 25),
          gameState.pickedAugmentIds.join(','),
          gameState.candidateAugmentIds.join(','),
          gameState.currentItemIds.join(','),
          (prefs?.favoriteAugmentIds || []).join(','),
          (prefs?.blacklistedAugmentIds || []).join(',')
        ].join('|')
      : ''
  const benchFingerprint = gameState
    ? [
        gameState.myHeroId || '',
        gameState.modeSupport?.status || '',
        gameState.allyHeroIds.join(','),
        gameState.benchHeroIds.join(','),
        (prefs?.favoriteHeroIds || []).join(','),
      ].join('|')
    : ''
  const showActionError = (message: string | null): void => {
    if (!hudMounted.current) return
    if (actionErrorTimer.current) {
      clearTimeout(actionErrorTimer.current)
      actionErrorTimer.current = null
    }
    setActionError(message)
    if (message) {
      actionErrorTimer.current = setTimeout(() => {
        actionErrorTimer.current = null
        setActionError((prev) => (prev === message ? null : prev))
      }, 4000)
    }
  }

  useEffect(() => {
    hudMounted.current = true
    return () => {
      hudMounted.current = false
      if (actionErrorTimer.current) clearTimeout(actionErrorTimer.current)
    }
  }, [])

  const contextKey = adviceContextKey(gameState, heroId)
  useEffect(() => {
    if (!tacticalFingerprint || !heroId) {
      lastAdviceContext.current = ''
      setAdvice(null)
      return
    }
    let current = true
    if (lastAdviceContext.current !== contextKey) {
      lastAdviceContext.current = contextKey
      setAdvice(null)
    }
    window.hexbuddy.getTacticalAdvice(heroId).then((next) => { if (current) setAdvice(next) })
      .catch(() => { if (current) showActionError(gameState?.connectionMode === 'lcu-champ-select'
        ? '选人推荐读取失败，请稍候自动刷新' : '推荐读取失败，可重新识别后重试') })
    return () => { current = false }
  }, [tacticalFingerprint, contextKey, heroId, heroes])

  useEffect(() => {
    if (!gameState) return
    let current = true
    setBenchList(previous => reconcileBenchSuggestions(previous, gameState.benchHeroIds))
    if (gameState.benchHeroIds.length > 0) {
      window.hexbuddy
        .getBenchSuggestions(gameState.myHeroId, gameState.allyHeroIds, gameState.benchHeroIds)
        .then((next) => { if (current) setBenchList(next) })
        .catch(() => { if (current) setBenchList(previous => reconcileBenchSuggestions(previous, gameState.benchHeroIds)) })
    } else {
      setBenchList([])
    }
    return () => { current = false }
  }, [benchFingerprint])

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
      if (!result.matchedAugmentIds.length) showActionError(result.error || '未识别到海克斯卡片，请确认选卡界面完全显示后重试')
    } catch (error: unknown) { showActionError(ipcErrorMessage(error, '识屏异常，请稍后重试')) }
    finally { ocrInFlight.current = false; if (hudMounted.current) setOcrBusy(false) }
  }

  const handleConfirmMayhemMode = async (): Promise<void> => {
    if (!hudMounted.current || modeConfirmInFlight.current) return
    modeConfirmInFlight.current = true
    setModeConfirmBusy(true)
    showActionError(null)
    try { await window.hexbuddy.confirmCurrentMayhemMode() }
    catch (error: unknown) { showActionError(ipcErrorMessage(error, '本局模式确认失败，请稍后重试')) }
    finally { modeConfirmInFlight.current = false; if (hudMounted.current) setModeConfirmBusy(false) }
  }

  return {
    heroes,
    augments,
    items,
    gameState,
    prefs,
    benchList,
    advice,
    heroId,
    hostSize,
    simPresetId,
    setSimPresetId,
    ocrBusy,
    actionError,
    handleManualOcr,
    handleConfirmMayhemMode,
    modeConfirmBusy,
    setOcrBusy,
    hoveredBar,
    drawerPreference,
    setShoppingDrawerOpen: (expanded: boolean) => dispatchHud({ type: 'set-drawer', expanded }),
    enterInteractive,
    leaveInteractive
  }
}
