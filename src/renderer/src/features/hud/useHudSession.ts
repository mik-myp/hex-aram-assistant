import { useEffect, useReducer, useRef, useState } from 'react'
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
import { adviceContextKey, hudSessionReducer, INITIAL_HUD_SESSION } from './hudPresentation'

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
  const lastAdviceContext = useRef('')
  const ocrInFlight = useRef(false)
  const [hoveredBar, setHoveredBar] = useState(false)
  const [copiedItemTip, setCopiedItemTip] = useState<string | null>(null)
  const copiedTipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastGameStateTs = useRef(0)

  const [hostSize, setHostSize] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1920,
    h: typeof window !== 'undefined' ? window.innerHeight : 1080
  })

  const [simPresetId, setSimPresetId] = useState<string>('1920x1080')

  useEffect(() => {
    document.body.style.backgroundColor = 'transparent'
    let rafId = 0
    let lastRectsKey = ''

    const syncInteractiveRects = (): void => {
      const nodes = document.querySelectorAll<HTMLElement>('[data-hud-interactive="1"]')
      const rects: Array<{ x: number; y: number; width: number; height: number }> = []
      nodes.forEach((el) => {
        const r = el.getBoundingClientRect()
        if (r.width >= 4 && r.height >= 4) {
          rects.push({
            x: Math.round(r.x),
            y: Math.round(r.y),
            width: Math.round(r.width),
            height: Math.round(r.height)
          })
        }
      })
      const key = rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(';')
      if (key === lastRectsKey) return
      lastRectsKey = key
      window.hexbuddy.setHudInteractiveRects(rects)
    }

    const scheduleSync = (): void => {
      if (rafId) return
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        syncInteractiveRects()
      })
    }

    const onResize = (): void => {
      setHostSize({ w: window.innerWidth, h: window.innerHeight })
      scheduleSync()
    }
    const mo = new MutationObserver(scheduleSync)
    mo.observe(document.body, { childList: true, subtree: true, attributes: true })
    const ro = new ResizeObserver(scheduleSync)
    ro.observe(document.body)
    const periodicTimer = window.setInterval(syncInteractiveRects, 350)
    window.addEventListener('resize', onResize)
    scheduleSync()

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      window.clearInterval(periodicTimer)
      mo.disconnect()
      ro.disconnect()
      window.removeEventListener('resize', onResize)
      window.hexbuddy.setHudInteractiveRects([])
      window.hexbuddy.setHudInteractive(false)
    }
  }, [])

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
        (prefs?.preferredRoles || []).join(',')
      ].join('|')
    : ''
  const showActionError = (message: string | null): void => {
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

  useEffect(() => () => {
    if (actionErrorTimer.current) clearTimeout(actionErrorTimer.current)
    if (copiedTipTimer.current) clearTimeout(copiedTipTimer.current)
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
      .catch(() => { if (current) showActionError('推荐读取失败，可重新识别后重试') })
    return () => { current = false }
  }, [tacticalFingerprint, contextKey, heroId])

  useEffect(() => {
    if (!gameState) return
    let current = true
    if (gameState.benchHeroIds.length > 0) {
      window.hexbuddy
        .getBenchSuggestions(gameState.myHeroId, gameState.allyHeroIds, gameState.benchHeroIds)
        .then((next) => { if (current) setBenchList(next) })
        .catch(() => { if (current) setBenchList([]) })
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
    if (ocrInFlight.current) return
    ocrInFlight.current = true
    setOcrBusy(true)
    showActionError(null)
    try {
      const result = await window.hexbuddy.captureScreenOcr()
      if (!result.matchedAugmentIds.length) showActionError('未识别到卡片，可稍后重试')
    } catch { showActionError('识屏失败，可稍后重试') }
    finally { ocrInFlight.current = false; setOcrBusy(false) }
  }

  const handleCopyShopItemName = async (name: string): Promise<void> => {
    showActionError(null)
    try {
      const res = await window.hexbuddy.copyShopItemText(name)
      const msg =
        res.restoredAfterSec > 0
          ? `✓ 已复制「${name}」（${res.restoredAfterSec}秒后还原原剪贴板）`
          : `✓ 已复制「${name}」，游戏商店 Ctrl+V 秒搜`
      setCopiedItemTip(msg)
      if (copiedTipTimer.current) clearTimeout(copiedTipTimer.current)
      copiedTipTimer.current = setTimeout(() => {
        copiedTipTimer.current = null
        setCopiedItemTip((prev) => (prev === msg ? null : prev))
      }, 2400)
    } catch { showActionError('复制失败，请重试') }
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
    setOcrBusy,
    hoveredBar,
    drawerPreference,
    setShoppingDrawerOpen: (expanded: boolean) => dispatchHud({ type: 'set-drawer', expanded }),
    copiedItemTip,
    enterInteractive,
    leaveInteractive,
    handleCopyShopItemName
  }
}
