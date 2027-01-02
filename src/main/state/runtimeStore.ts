import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { uptime } from 'node:os'
import { dirname, join } from 'node:path'
import { app, type BrowserWindow, screen, session, type Tray } from 'electron'
import { DEFAULT_CN_STATS_ENDPOINT } from '@shared/cnStatsEndpoint'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  hasOlderConfigSchema,
  CURRENT_CONFIG_SCHEMA_VERSION,
  sanitizeAppSettings,
  sanitizeUserPreferences
} from '@shared/configSchema'
import type {
  AppSettings,
  CacheStatsInfo,
  GameLiveState,
  HudCaptureMaskRect,
  SeedBundle,
  ShortcutStatusMap,
  UserPreferences,
  WindowBoundsRect
} from '@shared/types'
import { DataSyncService } from '../data/syncService'
import { CnStatsCollector } from '../data/cnStatsCollector'
import { DiagnosticReportService } from '../diagnostics/diagnosticReportService'
import {
  isAutomaticDiagnosticReportingEligible,
  isDiagnosticReportNetworkBlocked
} from '../diagnostics/reportScheduling'
import { lcuReadOnlyGet } from '../game/lcuWatcher'
import { ExperimentalAutomationController } from '../game/experimentalAutomationController'
import { queryUnbiasedInterruptTimeMs } from '../game/win32Native'
import { hasActiveGameWindow } from '../game/windowTracker'
import type { LcuChampSelectSnapshot, ReadOnlyLcuWatcher } from '../game/lcuWatcher'
import type { LcuCredentials } from '../game/lcuCredentials'
import type { LiveMatchSnapshot, ReadOnlyLiveWatcher } from '../game/liveWatcher'
import { createMidGameRecoveryState, type MidGameRecoveryState } from '../game/midGameRecovery'
import { getLogDirPath, logDiag } from '../logger/diagLogger'
import { AppUpdateService } from '../updater/updateService'
import { updateWindowsStartupTask } from '../system/windowsStartupTask'
import { buildHudStateProjectionKey } from '@shared/hudProjection'
import { perfTelemetry } from '../logger/perfTelemetry'
import { getOcrTelemetryStats } from '../ocr/ocrTelemetry'
import {
  recordUsageAugmentAudit,
  setActiveUsageTelemetry,
  UsageTelemetryService
} from '../telemetry/usageTelemetry'
import { PostMatchAugmentAuditor } from '../telemetry/postMatchAugmentAudit'

import { createPickTracker } from '../game/augmentPickTracker'

export const syncService = new DataSyncService()
export const updateService = new AppUpdateService(
  () => runtime.currentPrefs.cnStatsEndpoint ?? DEFAULT_CN_STATS_ENDPOINT
)

export const runtime = {
  mainWindow: null as BrowserWindow | null,
  hudWindow: null as BrowserWindow | null,
  hudWindowReady: true,
  tray: null as Tray | null,
  isQuitting: false,

  lcuWatcher: null as ReadOnlyLcuWatcher | null,
  liveWatcher: null as ReadOnlyLiveWatcher | null,
  hudLoopTimer: null as NodeJS.Timeout | null,

  latestLcu: null as LcuChampSelectSnapshot | null,
  latestLcuCredentials: null as LcuCredentials | null,
  latestLive: null as LiveMatchSnapshot | null,
  lcuClientConnected: false,
  simulatorActive: false,

  closedOfferMilestones: new Set<number>(),
  closedOfferAt: new Map<number, number>(),
  milestoneAttempts: new Map<number, number>(),
  midGameRecovery: createMidGameRecoveryState() as MidGameRecoveryState,
  pickTracker: createPickTracker(),
  ocrBusy: false,
  lastOcrScanAt: 0,
  emptyOfferScans: 0,
  manuallyHiddenHud: false,
  manualCombatPeekActive: false,
  manualCombatPeekOpenedAt: 0,
  manualCombatPeekUntil: 0,
  manualCombatPeekInteractionActive: false,
  manualChampSelectHudReveal: false,
  userPinnedHudWhileDisconnected: false,
  pendingUpdateRecheck: false,
  hudIdleDestroyTimer: null as NodeJS.Timeout | null,

  wasLiveInGame: false,
  manualModeSignature: '',
  manualChampModeSignature: '',
  liveGameId: null as string | null,
  wasInChampSelect: false,
  wasDeadInLive: false,
  lastRespawnedAt: 0,
  lastLeagueForegroundAt: 0,
  lastMainWindowShownAt: 0,
  liveProgressionComplete: false,
  lastTrackedDipBounds: undefined as WindowBoundsRect | undefined,
  lastTrackedPhysicalBounds: undefined as WindowBoundsRect | undefined,
  hudCaptureMaskRects: [] as HudCaptureMaskRect[],
  hudLocalCaptureMaskRects: [] as HudCaptureMaskRect[],
  hudShoppingDrawerOpen: false,
  hudInteractiveHovered: false,
  elevationMismatchActive: false,

  shortcutRecordingPaused: false,
  shortcutStatus: {
    command: { accelerator: DEFAULT_APP_SETTINGS.shortcutCommand, registered: true },
    overlay: { accelerator: DEFAULT_APP_SETTINGS.shortcutOverlay, registered: false },
    ocr: { accelerator: DEFAULT_APP_SETTINGS.shortcutOcr, registered: false }
  } as ShortcutStatusMap,

  gameState: {
    connectionMode: 'disconnected',
    lcuClientConnected: false,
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

export const experimentalController = new ExperimentalAutomationController({
  getPrefs: () => runtime.currentPrefs.experimentalClientWrite,
  getBundle: () => syncService.getBundle(),
  getCredentials: () => runtime.latestLcuCredentials,
  getChampSelectSnapshot: () => runtime.latestLcu,
  refreshChampSelect: () =>
    runtime.lcuWatcher ? runtime.lcuWatcher.refresh() : Promise.resolve(null),
  onFlowStateChanged: (experimentalFlow) => {
    runtime.gameState = { ...runtime.gameState, experimentalFlow }
    broadcastGameState()
  }
})

export const cnStatsCollector = new CnStatsCollector({
  getBundle: () => syncService.getBundle(),
  statePath: () => join(app.getPath('userData'), 'cn-stats-state.json'),
  preferences: () => runtime.currentPrefs,
  read: (creds, path) => lcuReadOnlyGet(creds, path, 12_000),
  development: () => !app.isPackaged,
  networkBlocked: () =>
    runtime.isQuitting ||
    runtime.latestLive?.inGame === true ||
    runtime.gameState.connectionMode === 'live-in-game' ||
    (process.platform === 'win32' && hasActiveGameWindow()),
  log: (message) => logDiag('CN-STATS', message)
})

export const usageTelemetry = new UsageTelemetryService({
  statePath: () => join(app.getPath('userData'), 'usage-telemetry-state.json'),
  version: () => app.getVersion(),
  preferences: () => runtime.currentPrefs,
  displayInfo: () => {
    try {
      const display = screen?.getPrimaryDisplay?.()
      if (!display) return {}
      const scale = display.scaleFactor || 1
      return {
        width: Math.round(display.size.width * scale),
        height: Math.round(display.size.height * scale),
        refreshHz: display.displayFrequency
      }
    } catch {
      return {}
    }
  },
  ocrStats: () => getOcrTelemetryStats(),
  networkBlocked: () =>
    runtime.isQuitting ||
    runtime.latestLcu?.inChampSelect === true ||
    isInActiveMatchOrChampSelect() ||
    runtime.latestLive?.inGame === true ||
    runtime.gameState.connectionMode === 'live-in-game' ||
    (process.platform === 'win32' && hasActiveGameWindow()),
  development: () => !app.isPackaged
})
setActiveUsageTelemetry(usageTelemetry)

export const postMatchAugmentAuditor = new PostMatchAugmentAuditor({
  read: (creds, path) => lcuReadOnlyGet(creds, path, 10_000),
  networkBlocked: () =>
    runtime.isQuitting ||
    runtime.latestLcu?.inChampSelect === true ||
    isInActiveMatchOrChampSelect() ||
    runtime.latestLive?.inGame === true ||
    runtime.gameState.connectionMode === 'live-in-game' ||
    (process.platform === 'win32' && hasActiveGameWindow()),
  recordResult: (result) => recordUsageAugmentAudit(result)
})

let diagnosticsBundleBuilder: () => Promise<Record<string, unknown>> = async () => ({})
let hudBoundsSyncTrigger: () => void = () => {}

export function registerDiagnosticsBundleBuilder(
  builder: () => Promise<Record<string, unknown>>
): void {
  diagnosticsBundleBuilder = builder
}

export function registerHudBoundsSyncTrigger(trigger: () => void): void {
  hudBoundsSyncTrigger = trigger
}

export const diagnosticReports = new DiagnosticReportService({
  directory: () => join(app.getPath('userData'), 'diagnostic-reports'),
  version: () => app.getVersion(),
  automaticEnabled: () =>
    isAutomaticDiagnosticReportingEligible({
      enabled: runtime.currentPrefs.enableAutomaticDiagnostics === true,
      isPackaged: app.isPackaged === true,
      platform: process.platform
    }),
  networkBlocked: () =>
    isDiagnosticReportNetworkBlocked({
      quitting: runtime.isQuitting,
      champSelect: runtime.latestLcu?.inChampSelect === true || isInActiveMatchOrChampSelect(),
      inGame: runtime.latestLive?.inGame === true,
      gameWindowActive: process.platform === 'win32' && hasActiveGameWindow(),
      platform: process.platform
    }),
  buildDiagnostics: () => diagnosticsBundleBuilder(),
  systemBootAt: () => Date.now() - Math.floor(uptime() * 1000),
  unbiasedUptimeMs: () => queryUnbiasedInterruptTimeMs(),
  log: (message) => logDiag('DIAGNOSTICS', message)
})

export async function initCnStats(): Promise<void> {
  await cnStatsCollector.init()
  syncService.configureCnStats({
    directory: app.getPath('userData'),
    preferences: () => runtime.currentPrefs,
    canSync: () => cnStatsCollector.canSync(),
    development: !app.isPackaged,
    onUpdated: broadcastCatalogUpdated,
    log: (reason) => logDiag('CN-STATS', `overlay-${reason}; using-local-data`)
  })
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
          logDiag(
            'SETTINGS',
            'Could not rewrite legacy settings; sanitized shortcut settings remain active'
          )
        })
      }
    } catch {
      runtime.currentSettings = { ...DEFAULT_APP_SETTINGS }
    }
  }
  const pp = getPrefsPath()
  if (existsSync(pp)) {
    try {
      const saved: unknown = JSON.parse(await readFile(pp, 'utf-8'))
      runtime.currentPrefs = sanitizeUserPreferences(saved)
      if (
        hasOlderConfigSchema(saved) ||
        JSON.stringify(saved) !== JSON.stringify(runtime.currentPrefs)
      ) {
        await writeConfigAtomically(pp, runtime.currentPrefs).catch(() => {
          logDiag(
            'PREFS',
            `Could not persist migrated preferences; sanitized v${CURRENT_CONFIG_SCHEMA_VERSION} preferences remain active`
          )
        })
      }
    } catch {
      runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES }
    }
  }
  if (runtime.currentPrefs.launchAtLogin) {
    await updateWindowsStartupTask(true)
  }
  await updateService.setChannel(runtime.currentPrefs.updateChannel ?? 'stable', false)
  perfTelemetry.updateEnvironment({
    autoHideDuringCombat: runtime.currentPrefs.autoHideDuringCombat
  })
}

async function writeConfigAtomically(path: string, value: object): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  await writeFile(temporary, JSON.stringify(value, null, 2), 'utf-8')
  await rename(temporary, path)
}

let settingsQueue: Promise<void> = Promise.resolve()
let prefsQueue: Promise<void> = Promise.resolve()

export class StartupTaskUpdateError extends Error {
  override name = 'StartupTaskUpdateError'
}

export function saveSettingsToDisk(
  next: Partial<AppSettings>,
  onAfterSave?: () => void
): Promise<AppSettings> {
  const result = settingsQueue.then(() => persistSettings(next, onAfterSave))
  settingsQueue = result.then(
    () => {},
    () => {}
  )
  return result
}

export function savePrefsToDisk(next: Partial<UserPreferences>): Promise<UserPreferences> {
  const result = prefsQueue.then(() => persistPrefs(next))
  prefsQueue = result.then(
    () => {},
    () => {}
  )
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
  const previousPrefs = runtime.currentPrefs
  const prevLaunch = Boolean(runtime.currentPrefs.launchAtLogin)
  const prefs = sanitizeUserPreferences({ ...runtime.currentPrefs, ...next })
  const nextLaunch = Boolean(prefs.launchAtLogin)
  const launchChanged = nextLaunch !== prevLaunch
  if (launchChanged) {
    const startupUpdated = await updateWindowsStartupTask(nextLaunch)
    if (!startupUpdated) {
      throw new StartupTaskUpdateError(
        nextLaunch
          ? '无法创建 Windows 开机自启计划任务，请以管理员身份重试'
          : '无法移除 Windows 开机自启计划任务，请以管理员身份重试'
      )
    }
  }
  try {
    await writeConfigAtomically(getPrefsPath(), prefs)
  } catch (err) {
    if (launchChanged) await updateWindowsStartupTask(prevLaunch)
    throw err
  }
  runtime.currentPrefs = prefs
  if (prefs.updateChannel !== previousPrefs.updateChannel) {
    const deferRecheck = isInActiveMatchOrChampSelect()
    runtime.pendingUpdateRecheck = deferRecheck
    void updateService
      .setChannel(prefs.updateChannel ?? 'stable', !deferRecheck)
      .catch(() => logDiag('UPDATER', 'Channel changed; automatic recheck failed'))
  }
  if (prefs.enableAutomaticDiagnostics !== previousPrefs.enableAutomaticDiagnostics) {
    await diagnosticReports.preferencesChanged()
  }
  if (
    next.autoHideDuringCombat !== undefined ||
    next.autoHideWhenUnfocused !== undefined ||
    next.hudLiveTopBarPos !== undefined
  ) {
    perfTelemetry.updateEnvironment({ autoHideDuringCombat: prefs.autoHideDuringCombat })
    hudBoundsSyncTrigger()
  }
  if (
    next.hideHudFromCapture !== undefined &&
    runtime.hudWindow &&
    !runtime.hudWindow.isDestroyed()
  ) {
    try {
      runtime.hudWindow.setContentProtection?.(
        Boolean(prefs.hideHudFromCapture) && !runtime.simulatorActive
      )
    } catch {
      // ignore unsupported window error
    }
  }
  cnStatsCollector.preferencesChanged(previousPrefs)
  if (
    prefs.enableCnStatsOverlay !== previousPrefs.enableCnStatsOverlay ||
    prefs.cnStatsEndpoint !== previousPrefs.cnStatsEndpoint
  ) {
    await syncService.cnPreferencesChanged()
  }
  if (
    JSON.stringify(prefs.experimentalClientWrite) !==
    JSON.stringify(previousPrefs.experimentalClientWrite)
  ) {
    experimentalController.onPreferencesChanged()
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
        items: bundle.items,
        itemRecipes: bundle.itemRecipes ?? {}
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

let deliveredHud: BrowserWindow | null = null
let deliveredHudKey = ''

export function broadcastGameState(options: { forceHud?: boolean } = {}): void {
  runtime.gameState = { ...runtime.gameState, lastUpdatedAt: Date.now() }
  postMatchAugmentAuditor.observeLiveState(runtime.gameState, runtime.liveGameId)
  for (const win of [runtime.mainWindow, runtime.hudWindow]) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      const isHud = win === runtime.hudWindow
      if (isHud && !options.forceHud && !win.isVisible()) {
        perfTelemetry.record('hudBroadcastSuppressedCount')
        continue
      }
      if (!isHud && (!win.isVisible() || win.isMinimized())) continue
      const key = isHud
        ? buildHudStateProjectionKey(runtime.gameState, runtime.hudShoppingDrawerOpen)
        : ''
      if (isHud && !options.forceHud && deliveredHud === win && deliveredHudKey === key) {
        perfTelemetry.record('hudBroadcastSuppressedCount')
        continue
      }
      try {
        win.webContents.send('game:state-updated', runtime.gameState)
        if (isHud) {
          deliveredHud = win
          deliveredHudKey = key
          perfTelemetry.record('hudBroadcastSentCount')
        }
      } catch {
        // ignore transient renderer teardown race
      }
    }
  }
}

export function notifyDiagnosticsReadinessChanged(): void {
  const mainWin = runtime.mainWindow
  if (!mainWin || mainWin.isDestroyed() || mainWin.webContents.isDestroyed()) return
  if (!mainWin.isVisible() || mainWin.isMinimized()) return
  try {
    mainWin.webContents.send('diagnostics:readiness-changed')
  } catch {
    // ignore transient teardown race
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
