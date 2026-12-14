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

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
  }, [])

  useEffect(() => {
    let mounted = true
    window.hexbuddy
      .getBootstrap()
      .then((boot) => {
        if (!mounted) return
        setMeta(boot.meta)
        setHeroes(boot.heroes)
        setAugments(boot.augments)
        setItems(boot.items)
        setGameState(boot.gameState)
        setSettings(boot.settings)
        setPrefs(boot.prefs)
        setShortcutStatus(boot.shortcutStatus)
        setUpdateState(boot.updateState)

        const sorted = Object.values(boot.heroes).sort(
          (a, b) => b.smoothedWinRate - a.smoothedWinRate
        )
        setSelectedHeroId((prev) => prev || sorted[0]?.id || null)
      })
      .catch(() => {
        if (mounted) showNotice('初始化数据加载失败，请重启软件重试')
      })

    const unsubGame = window.hexbuddy.onGameStateUpdated(setGameState)
    const unsubPrefs = window.hexbuddy.onPrefsUpdated(setPrefs)
    const unsubSettings = window.hexbuddy.onSettingsUpdated((nextSettings) => {
      setSettings(nextSettings)
      window.hexbuddy.getShortcutStatus().then(setShortcutStatus).catch(() => {})
    })
    const unsubUpdater = window.hexbuddy.onUpdateStateChanged(setUpdateState)
    const unsubCatalog = window.hexbuddy.onCatalogUpdated((cat) => {
      setMeta(cat.meta)
      setHeroes(cat.heroes)
      setAugments(cat.augments)
      setItems(cat.items)
      setCatalogRevision(revision => revision + 1)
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
    window.hexbuddy.getHeroGuide(selectedHeroId)
      .then((guide) => { if (current) setHeroGuide(guide) })
      .catch(() => { if (current) showNotice('攻略读取失败，请重新选择英雄后重试') })
    return () => { current = false }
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
      setCatalogRevision(revision => revision + 1)
      showNotice(res.message)
    } catch (err) {
      if (seq === syncSeqRef.current) {
        showNotice(`同步失败：${err instanceof Error ? err.message : String(err)}`)
      }
    } finally {
      if (seq === syncSeqRef.current) setSyncing(false)
    }
  }

  const handleSwitchDataset = async (path: string, band: 'all' | 'high'): Promise<void> => {
    const seq = ++syncSeqRef.current
    setSyncing(true)
    try {
      const res = await window.hexbuddy.switchDataset(path, band)
      if (seq !== syncSeqRef.current) return
      if (!res.ok) { showNotice(res.message); return }
      setMeta(res.meta)
      setHeroes(res.heroes)
      setAugments(res.augments)
      setItems(res.items)
      setCatalogRevision(revision => revision + 1)
      showNotice(res.message)
    } catch (err) {
      if (seq === syncSeqRef.current) {
        showNotice(`切换数据集失败：${err instanceof Error ? err.message : String(err)}`)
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
  }): void => {
    setMeta(payload.meta)
    setHeroes(payload.heroes)
    setAugments(payload.augments)
    setItems(payload.items)
    setCatalogRevision(revision => revision + 1)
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
    handleSwitchDataset,
    handleCacheCleared,
    handleToggleFavoriteHero
  }
}
