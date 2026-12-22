import type { ItemRecipe } from '@shared/seedExtensions'
import { useEffect, useRef, useState } from 'react'
import type {
  AppSettings,
  AppUpdateState,
  AugmentMeta,
  DatasetMetadata,
  GameLiveState,
  HeroDetailGuide,
  HeroMeta,
  ItemMeta,
  ShortcutStatusMap,
  UserPreferences
} from '@shared/types'

export function useWorkspaceBootstrap() {
  const [meta, setMeta] = useState<DatasetMetadata | null>(null)
  const [heroes, setHeroes] = useState<Record<string, HeroMeta>>({})
  const [augments, setAugments] = useState<Record<string, AugmentMeta>>({})
  const [items, setItems] = useState<Record<string, ItemMeta>>({})
  const [itemRecipes, setItemRecipes] = useState<Record<string, ItemRecipe>>({})
  const [catalogRevision, setCatalogRevision] = useState(0)
  const [gameState, setGameState] = useState<GameLiveState | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [prefs, setPrefs] = useState<UserPreferences | null>(null)
  const [shortcutStatus, setShortcutStatus] = useState<ShortcutStatusMap | null>(null)
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null)

  const [selectedHeroId, setSelectedHeroId] = useState<string | null>(null)
  const [heroGuide, setHeroGuide] = useState<HeroDetailGuide | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncSeqRef = useRef(0)

  const showNotice = (msg: string): void => {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current)
      toastTimer.current = null
    }
    setToast(msg)
    toastTimer.current = setTimeout(() => {
      toastTimer.current = null
      setToast((prev) => (prev === msg ? null : prev))
    }, 3200)
  }

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    },
    []
  )

  useEffect(() => {
    let mounted = true
    const updated = { catalog: false, game: false, prefs: false, settings: false, updater: false }
    let shortcutRequest = 0
    const applyCatalog = (catalog: {
      meta: DatasetMetadata
      heroes: Record<string, HeroMeta>
      augments: Record<string, AugmentMeta>
      items: Record<string, ItemMeta>
      itemRecipes?: Record<string, ItemRecipe>
    }): void => {
      setMeta(catalog.meta)
      setHeroes(catalog.heroes)
      setAugments(catalog.augments)
      setItems(catalog.items)
      setItemRecipes(catalog.itemRecipes ?? {})
      setSelectedHeroId(
        (previous) =>
          previous ||
          Object.values(catalog.heroes).sort(
            (left, right) => right.smoothedWinRate - left.smoothedWinRate
          )[0]?.id ||
          null
      )
    }
    window.hexbuddy
      .getBootstrap()
      .then((boot) => {
        if (!mounted) return
        if (!updated.catalog) applyCatalog(boot)
        if (!updated.game) setGameState(boot.gameState)
        if (!updated.settings) {
          setSettings(boot.settings)
          setShortcutStatus(boot.shortcutStatus)
        }
        if (!updated.prefs) setPrefs(boot.prefs)
        if (!updated.updater) setUpdateState(boot.updateState)
      })
      .catch(() => {
        if (mounted) showNotice('初始化数据加载失败，请重启软件重试')
      })

    const unsubGame = window.hexbuddy.onGameStateUpdated((nextState) => {
      if (!mounted) return
      updated.game = true
      setGameState(nextState)
    })
    const unsubPrefs = window.hexbuddy.onPrefsUpdated((nextPrefs) => {
      if (!mounted) return
      updated.prefs = true
      setPrefs(nextPrefs)
    })
    const unsubSettings = window.hexbuddy.onSettingsUpdated((nextSettings) => {
      if (!mounted) return
      updated.settings = true
      setSettings(nextSettings)
      const request = ++shortcutRequest
      window.hexbuddy
        .getShortcutStatus()
        .then((status) => {
          if (mounted && request === shortcutRequest) setShortcutStatus(status)
        })
        .catch(() => {})
    })
    const unsubUpdater = window.hexbuddy.onUpdateStateChanged((nextState) => {
      if (!mounted) return
      updated.updater = true
      setUpdateState(nextState)
    })
    const unsubCatalog = window.hexbuddy.onCatalogUpdated((cat) => {
      if (!mounted) return
      updated.catalog = true
      applyCatalog(cat)
      setCatalogRevision((revision) => revision + 1)
    })

    return () => {
      mounted = false
      unsubGame()
      unsubPrefs()
      unsubSettings()
      unsubUpdater()
      unsubCatalog()
    }
  }, [])

  useEffect(() => {
    if (!selectedHeroId) return
    let current = true
    setHeroGuide(null)
    window.hexbuddy
      .getHeroGuide(selectedHeroId)
      .then((guide) => {
        if (current) setHeroGuide(guide)
      })
      .catch(() => {
        if (current) showNotice('攻略读取失败，请重新选择英雄后重试')
      })
    return () => {
      current = false
    }
  }, [selectedHeroId, meta?.patch, meta?.seq, meta?.mode, meta?.activeBand, catalogRevision])

  const handleSyncNow = async (): Promise<void> => {
    const seq = ++syncSeqRef.current
    setSyncing(true)
    try {
      const res = await window.hexbuddy.syncNow(false)
      if (seq !== syncSeqRef.current) return
      setMeta(res.meta)
      setHeroes(res.heroes)
      setAugments(res.augments)
      setItems(res.items)
      setItemRecipes(res.itemRecipes ?? {})
      setCatalogRevision((revision) => revision + 1)
      showNotice(res.message)
    } catch (err) {
      if (seq === syncSeqRef.current) {
        showNotice(`同步失败：${err instanceof Error ? err.message : String(err)}`)
      }
    } finally {
      if (seq === syncSeqRef.current) setSyncing(false)
    }
  }

  const handleCacheCleared = (payload: {
    meta: DatasetMetadata
    heroes: Record<string, HeroMeta>
    augments: Record<string, AugmentMeta>
    items: Record<string, ItemMeta>
    itemRecipes?: Record<string, ItemRecipe>
  }): void => {
    setMeta(payload.meta)
    setHeroes(payload.heroes)
    setAugments(payload.augments)
    setItems(payload.items)
    setItemRecipes(payload.itemRecipes ?? {})
    setCatalogRevision((revision) => revision + 1)
  }

  const handleToggleFavoriteHero = async (hid: string): Promise<void> => {
    if (!prefs) return
    const exists = prefs.favoriteHeroIds.includes(hid)
    const next = exists
      ? prefs.favoriteHeroIds.filter((x) => x !== hid)
      : [...prefs.favoriteHeroIds, hid]
    try {
      const updated = await window.hexbuddy.savePrefs({ favoriteHeroIds: next })
      setPrefs(updated)
    } catch {
      showNotice('保存收藏失败，请重试')
    }
  }

  return {
    meta,
    setMeta,
    heroes,
    augments,
    items,
    itemRecipes,
    gameState,
    settings,
    setSettings,
    prefs,
    setPrefs,
    shortcutStatus,
    setShortcutStatus,
    updateState,
    selectedHeroId,
    setSelectedHeroId,
    heroGuide,
    syncing,
    toast,
    showNotice,
    handleSyncNow,
    handleCacheCleared,
    handleToggleFavoriteHero
  }
}
