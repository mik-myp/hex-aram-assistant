import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, type BrowserWindow, clipboard, session, type Tray } from 'electron'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  sanitizeAppSettings,
  sanitizeUserPreferences
} from '@shared/configSchema'
import type {
  AppSettings,
  CacheStatsInfo,
  GameLiveState,
  MatchOutcome,
  SeedBundle,
  ShortcutStatusMap,
  UserPreferences,
  WindowBoundsRect
} from '@shared/types'
import { DataSyncService } from '../data/syncService'
import type { LcuChampSelectSnapshot, ReadOnlyLcuWatcher } from '../game/lcuWatcher'
import type { LiveMatchSnapshot, ReadOnlyLiveWatcher } from '../game/liveWatcher'
import { getLogDirPath, logDiag } from '../logger/diagLogger'
import { AppUpdateService } from '../updater/updateService'

export const syncService = new DataSyncService()
export const updateService = new AppUpdateService()

export const runtime = {
  mainWindow: null as BrowserWindow | null,
  hudWindow: null as BrowserWindow | null,
  tray: null as Tray | null,
  isQuitting: false,

  lcuWatcher: null as ReadOnlyLcuWatcher | null,
  liveWatcher: null as ReadOnlyLiveWatcher | null,
  hudLoopTimer: null as NodeJS.Timeout | null,

  latestLcu: null as LcuChampSelectSnapshot | null,
  latestLive: null as LiveMatchSnapshot | null,
  simulatorActive: false,

  closedOfferMilestones: new Set<number>(),
  milestoneAttempts: new Map<number, number>(),
  ocrBusy: false,
  lastOcrScanAt: 0,
  emptyOfferScans: 0,
  manuallyHiddenHud: false,
  userPinnedHudWhileDisconnected: false,
  hudIdleDestroyTimer: null as NodeJS.Timeout | null,

  wasLiveInGame: false,
  liveGameId: null as string | null,
  eligibleMatchForHistory: false,
  wasInChampSelect: false,
  wasDeadInLive: false,
  lastRespawnedAt: 0,
  matchEnteredAt: 0,
  lastLiveMatchStats: null as {
    kills: number
    deaths: number
    assists: number
    gameTimeSec: number
    result: MatchOutcome
  } | null,
  lastTrackedDipBounds: undefined as WindowBoundsRect | undefined,
  lastTrackedPhysicalBounds: undefined as WindowBoundsRect | undefined,

  shortcutRecordingPaused: false,
  clipboardRestoreTimer: null as NodeJS.Timeout | null,
  shortcutStatus: {
    command: { accelerator: DEFAULT_APP_SETTINGS.shortcutCommand, registered: true },
    overlay: { accelerator: DEFAULT_APP_SETTINGS.shortcutOverlay, registered: false },
    ocr: { accelerator: DEFAULT_APP_SETTINGS.shortcutOcr, registered: false }
  } as ShortcutStatusMap,

  gameState: {
    connectionMode: 'disconnected',
    myHeroId: null,
    allyHeroIds: [],
    benchHeroIds: [],
    enemyHeroIds: [],
    enemyPlayers: [],
    currentLevel: 3,
    currentGold: 1400,
    isDead: false,
    isAugmentMilestone: false,
    currentItemIds: [],
    pickedAugmentIds: [],
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: Date.now()
  } as GameLiveState,

  currentSettings: { ...DEFAULT_APP_SETTINGS } as AppSettings,
  currentPrefs: { ...DEFAULT_USER_PREFERENCES } as UserPreferences
}

function getSettingsPath(): string {
  return join(app.getPath('userData'), 'hexbuddy-settings.json')
}

function getPrefsPath(): string {
  return join(app.getPath('userData'), 'hexbuddy-prefs-v3.json')
}

export async function loadSettingsAndPrefs(): Promise<void> {
  const sp = getSettingsPath()
  if (existsSync(sp)) {
    try {
      const saved: unknown = JSON.parse(await readFile(sp, 'utf-8'))
      runtime.currentSettings = sanitizeAppSettings(saved)
      if (JSON.stringify(saved) !== JSON.stringify(runtime.currentSettings)) {
        // Rewrite old settings with the current whitelist, removing obsolete credentials.
        await saveSettingsToDisk(runtime.currentSettings).catch(() => {
          logDiag('SETTINGS', 'Could not rewrite legacy settings; sanitized shortcut settings remain active')
        })
      }
    } catch {
      runtime.currentSettings = { ...DEFAULT_APP_SETTINGS }
    }
  }
  const pp = getPrefsPath()
  if (existsSync(pp)) {
    try {
      runtime.currentPrefs = sanitizeUserPreferences(JSON.parse(await readFile(pp, 'utf-8')))
    } catch {
      runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES }
    }
  }
}

async function writeConfigAtomically(path: string, value: object): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  await writeFile(temporary, JSON.stringify(value, null, 2), 'utf-8')
  await rename(temporary, path)
}

let settingsQueue: Promise<void> = Promise.resolve()
let prefsQueue: Promise<void> = Promise.resolve()

export function saveSettingsToDisk(next: Partial<AppSettings>, onAfterSave?: () => void): Promise<AppSettings> {
  const result = settingsQueue.then(() => persistSettings(next, onAfterSave))
  settingsQueue = result.then(() => {}, () => {})
  return result
}

export function savePrefsToDisk(next: Partial<UserPreferences>): Promise<UserPreferences> {
  const result = prefsQueue.then(() => persistPrefs(next))
  prefsQueue = result.then(() => {}, () => {})
  return result
}

async function persistSettings(
  next: Partial<AppSettings>,
  onAfterSave?: () => void
): Promise<AppSettings> {
  const settings = sanitizeAppSettings({ ...runtime.currentSettings, ...next })
  await writeConfigAtomically(getSettingsPath(), settings)
  runtime.currentSettings = settings
  onAfterSave?.()
  for (const win of [runtime.mainWindow, runtime.hudWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('settings:updated', runtime.currentSettings)
    }
  }
  return runtime.currentSettings
}

async function persistPrefs(next: Partial<UserPreferences>): Promise<UserPreferences> {
  const prevLaunch = Boolean(runtime.currentPrefs.launchAtLogin)
  const prefs = sanitizeUserPreferences({ ...runtime.currentPrefs, ...next })
  await writeConfigAtomically(getPrefsPath(), prefs)
  runtime.currentPrefs = prefs

  if (app.isPackaged && Boolean(runtime.currentPrefs.launchAtLogin) !== prevLaunch) {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(runtime.currentPrefs.launchAtLogin),
        args: ['--hidden']
      })
      logDiag(
        'PREFS',
        `Updated launchAtLogin=${Boolean(runtime.currentPrefs.launchAtLogin)} (--hidden)`
      )
    } catch {
      // ignore on unsupported environments
    }
  }

  if (
    process.platform === 'win32' &&
    next.excludeHudFromCapture !== undefined &&
    runtime.hudWindow &&
    !runtime.hudWindow.isDestroyed()
  ) {
    try {
      runtime.hudWindow.setContentProtection(Boolean(runtime.currentPrefs.excludeHudFromCapture))
    } catch {
      // ignore on unsupported OS builds
    }
  }

  for (const win of [runtime.mainWindow, runtime.hudWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('prefs:updated', runtime.currentPrefs)
    }
  }
  return runtime.currentPrefs
}

export function buildSlimHudCatalogs(bundle: SeedBundle): {
  heroes: SeedBundle['heroes']
  augments: SeedBundle['augments']
  items: SeedBundle['items']
} {
  const heroes: SeedBundle['heroes'] = {}
  for (const [id, h] of Object.entries(bundle.heroes)) {
    heroes[id] = { ...h, title: '', topShoes: undefined, pinyinFull: '', pinyinInitials: '' }
  }
  const augments: SeedBundle['augments'] = {}
  for (const [id, a] of Object.entries(bundle.augments)) {
    augments[id] = { ...a, pinyinFull: '', pinyinInitials: '' }
  }
  const items: SeedBundle['items'] = {}
  for (const [id, im] of Object.entries(bundle.items)) {
    items[id] = { ...im, fullDesc: '' }
  }
  return { heroes, augments, items }
}

export function broadcastCatalogUpdated(): void {
  const bundle = syncService.getBundle()
  const mainWin = runtime.mainWindow
  if (mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isDestroyed()) {
    try {
      mainWin.webContents.send('data:catalog-updated', {
        meta: bundle.meta,
        heroes: bundle.heroes,
        augments: bundle.augments,
        items: bundle.items
      })
    } catch {
      // ignore transient teardown race
    }
  }
  const hudWin = runtime.hudWindow
  if (hudWin && !hudWin.isDestroyed() && !hudWin.webContents.isDestroyed()) {
    try {
      hudWin.webContents.send('data:catalog-updated', {
        meta: bundle.meta,
        ...buildSlimHudCatalogs(bundle)
      })
    } catch {
      // ignore transient teardown race
    }
  }
}

export function broadcastGameState(): void {
  runtime.gameState = { ...runtime.gameState, lastUpdatedAt: Date.now() }
  for (const win of [runtime.mainWindow, runtime.hudWindow]) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      try {
        win.webContents.send('game:state-updated', runtime.gameState)
      } catch {
        // ignore transient renderer teardown race
      }
    }
  }
}

export function isInActiveMatchOrChampSelect(): boolean {
  return (
    runtime.gameState.connectionMode === 'lcu-champ-select' ||
    runtime.gameState.connectionMode === 'live-in-game'
  )
}

export async function computeCacheStats(): Promise<CacheStatsInfo> {
  const bundleBytes = await syncService.getCachedBundleBytes()
  let logBytes = 0
  const logDir = getLogDirPath()
  if (existsSync(logDir)) {
    const names = await readdir(logDir).catch(() => [])
    for (const n of names) {
      const st = await stat(join(logDir, n)).catch(() => null)
      if (st?.isFile()) logBytes += st.size
    }
  }
  const chromiumCacheBytes = await session.defaultSession.getCacheSize().catch(() => 0)
  return {
    bundleBytes,
    logBytes,
    chromiumCacheBytes,
    totalBytes: bundleBytes + logBytes + chromiumCacheBytes
  }
}

let clipboardQueue: Promise<void> = Promise.resolve()
let clipboardRevision = 0
let pendingOriginalClipboard: string | null = null
let lastWrittenShopItem: string | null = null

export function copyShopItemWithOptionalRestore(itemName: string): Promise<{ restoredAfterSec: number }> {
  if (typeof itemName !== 'string' || !itemName) return Promise.resolve({ restoredAfterSec: 0 })
  const revision = ++clipboardRevision
  if (runtime.clipboardRestoreTimer) {
    clearTimeout(runtime.clipboardRestoreTimer)
    runtime.clipboardRestoreTimer = null
  }
  const result = clipboardQueue.then(async () => {
    const restore = runtime.currentPrefs.restoreClipboardAfterCopy
    if (restore) {
      const currentClip = await clipboard.readText()
      if (pendingOriginalClipboard === null || currentClip !== lastWrittenShopItem) {
        pendingOriginalClipboard = currentClip
      }
    } else {
      pendingOriginalClipboard = null
      lastWrittenShopItem = null
    }
    const previous = pendingOriginalClipboard ?? ''
    await clipboard.writeText(itemName)
    lastWrittenShopItem = restore ? itemName : null
    if (!restore || revision !== clipboardRevision) return { restoredAfterSec: 0 }
    const restorePreviousText = async (): Promise<void> => {
      try {
        if (revision === clipboardRevision && await clipboard.readText() === itemName &&
            revision === clipboardRevision) {
          await clipboard.writeText(previous)
        }
      } catch {
        logDiag('CLIPBOARD', 'Could not restore previous clipboard text')
      } finally {
        if (revision === clipboardRevision) {
          runtime.clipboardRestoreTimer = null
          pendingOriginalClipboard = null
          lastWrittenShopItem = null
        }
      }
    }
    runtime.clipboardRestoreTimer = setTimeout(() => {
      // A restoration already writing must finish before a newer copy writes.
      const restoration = clipboardQueue.then(restorePreviousText)
      clipboardQueue = restoration.then(() => {}, () => {})
    }, 10_000)
    return { restoredAfterSec: 10 }
  })
  clipboardQueue = result.then(() => {}, () => {})
  return result
}
