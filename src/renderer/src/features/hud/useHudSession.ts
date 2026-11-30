import { useEffect, useRef, useState } from 'react'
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
  const [gameState, setGameState] = useState<GameLiveState | null>(null)
  const [prefs, setPrefs] = useState<UserPreferences | null>(null)
  const [benchList, setBenchList] = useState<BenchSuggestion[]>([])
  const [advice, setAdvice] = useState<TacticalAdvice | null>(null)

  const [ocrBusy, setOcrBusy] = useState(false)
  const [aiBriefBusy, setAiBriefBusy] = useState(false)
  const [aiBrief, setAiBrief] = useState<string | null>(null)
  const [hoveredBar, setHoveredBar] = useState(false)
  const [fountainCollapsed, setFountainCollapsed] = useState(false)
  const [manualDrawerOpen, setManualDrawerOpen] = useState(false)
  const [copiedItemTip, setCopiedItemTip] = useState<string | null>(null)
  const [showAugPicker, setShowAugPicker] = useState(false)
  const [augSearchQuery, setAugSearchQuery] = useState('')
  const [augSearchResults, setAugSearchResults] = useState<AugmentMeta[]>([])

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
    window.hexbuddy.getHudBootstrap().then((boot) => {
      setHeroes(boot.heroes)
      setAugments(boot.augments)
      setItems(boot.items)
      setGameState(boot.gameState)
      setPrefs(boot.prefs)
    })

    const unsubState = window.hexbuddy.onGameStateUpdated((st) => {
      setGameState((prev) => {
        if (
          (prev?.connectionMode === 'lcu-champ-select' && st.connectionMode !== 'lcu-champ-select') ||
          ((prev?.cardSlots.length ?? 0) > 0 && st.cardSlots.length === 0)
        ) {
          setTimeout(() => window.hexbuddy.releaseRendererCache(), 500)
        }
        if (!prev?.isDead && st.isDead) {
          setFountainCollapsed(false)
        }
        if (prev?.isDead && !st.isDead) {
          setManualDrawerOpen(false)
        }
        return st
      })
      setAiBrief(null)
    })
    const unsubPrefs = window.hexbuddy.onPrefsUpdated((p) => {
      setPrefs(p)
    })
    return () => {
      unsubState()
      unsubPrefs()
    }
  }, [])

  useEffect(() => {
    const w = window as unknown as {
      __setHexSimPreset?: (presetId: string, fullBench?: boolean) => void
    }
    w.__setHexSimPreset = (presetId: string, fullBench?: boolean) => {
      setSimPresetId(presetId)
      if (fullBench) {
        const validIds = TEN_BENCH_TEST_IDS.filter((id) => heroes[id])
        if (validIds.length > 0) {
          window.hexbuddy.updateAugments({ benchHeroIds: validIds })
        }
      }
    }
    return () => {
      delete w.__setHexSimPreset
    }
  }, [heroes])

  const heroId = gameState?.myHeroId || '1'
  const tacticalFingerprint = gameState
    ? [
        heroId,
        gameState.connectionMode,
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
        gameState.allyHeroIds.join(','),
        gameState.benchHeroIds.join(','),
        (prefs?.favoriteHeroIds || []).join(','),
        (prefs?.preferredRoles || []).join(',')
      ].join('|')
    : ''
  const briefContext = useRef(tacticalFingerprint)
  briefContext.current = tacticalFingerprint

  useEffect(() => {
    if (!tacticalFingerprint) return
    let current = true
    setAdvice(null)
    window.hexbuddy.getTacticalAdvice(heroId).then((next) => { if (current) setAdvice(next) })
    return () => { current = false }
  }, [tacticalFingerprint, heroId])

  useEffect(() => {
    if (!gameState) return
    if (gameState.benchHeroIds.length > 0) {
      window.hexbuddy
        .getBenchSuggestions(gameState.myHeroId, gameState.allyHeroIds, gameState.benchHeroIds)
        .then(setBenchList)
    } else {
      setBenchList([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [benchFingerprint])

  useEffect(() => {
    if (!showAugPicker) return
    window.hexbuddy.searchAugments(augSearchQuery).then(setAugSearchResults)
  }, [showAugPicker, augSearchQuery])

  const enterInteractive = (): void => {
    setHoveredBar(true)
    window.hexbuddy.setHudInteractive(true)
  }

  const leaveInteractive = (): void => {
    setHoveredBar(false)
    setShowAugPicker(false)
    window.hexbuddy.setHudInteractive(false)
  }

  const handleCopyShopItemName = async (name: string): Promise<void> => {
    const res = await window.hexbuddy.copyShopItemText(name)
    const msg =
      res.restoredAfterSec > 0
        ? `✓ 已复制「${name}」（${res.restoredAfterSec}秒后还原原剪贴板）`
        : `✓ 已复制「${name}」，游戏商店 Ctrl+V 秒搜`
    setCopiedItemTip(msg)
    setTimeout(() => {
      setCopiedItemTip((prev) => (prev === msg ? null : prev))
    }, 2400)
  }

  const requestAiBrief = async (): Promise<void> => {
    const context = briefContext.current
    setAiBriefBusy(true)
    try {
      const result = await window.hexbuddy.askLlmAdvisor(heroId, '__MINI_BRIEF__')
      if (briefContext.current === context) setAiBrief(result.content)
    } catch {
      if (briefContext.current === context) setAiBrief('锦囊获取失败，请稍后重试')
    } finally { setAiBriefBusy(false) }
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
    setOcrBusy,
    aiBriefBusy,
    requestAiBrief,
    setAiBriefBusy,
    aiBrief,
    setAiBrief,
    hoveredBar,
    fountainCollapsed,
    setFountainCollapsed,
    manualDrawerOpen,
    setManualDrawerOpen,
    copiedItemTip,
    showAugPicker,
    setShowAugPicker,
    augSearchQuery,
    setAugSearchQuery,
    augSearchResults,
    enterInteractive,
    leaveInteractive,
    handleCopyShopItemName
  }
}
