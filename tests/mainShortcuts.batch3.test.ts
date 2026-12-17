import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ register: vi.fn(), toggle: vi.fn(),
  runtime: { currentPrefs: { autoSyncDataOnBoot: false }, mainWindow: null, hudWindow: null, tray: null,
    isQuitting: false, hudLoopTimer: null, lcuWatcher: null, liveWatcher: null } }))
vi.mock('electron', () => ({ app: { commandLine: { appendSwitch: vi.fn() }, requestSingleInstanceLock: () => true,
  whenReady: () => Promise.resolve(), on: vi.fn(), getVersion: () => '1.0.4', quit: vi.fn() },
  globalShortcut: { unregisterAll: vi.fn() }, Menu: { setApplicationMenu: vi.fn() },
  session: { defaultSession: { webRequest: { onHeadersReceived: vi.fn() } } } }))
vi.mock('../src/main/game/lcuWatcher', () => ({ ReadOnlyLcuWatcher: class { start = vi.fn(); stop = vi.fn() } }))
vi.mock('../src/main/game/liveWatcher', () => ({ ReadOnlyLiveWatcher: class { start = vi.fn(); stop = vi.fn() } }))
vi.mock('../src/main/game/modeProbe', () => ({ readGameflowMode: vi.fn() }))
vi.mock('../src/main/game/visionLoop', () => ({ recomputeRealGameState: vi.fn(), onInternalLiveTick: vi.fn(),
  tickSpatialVisionAndCursor: vi.fn(), triggerManualHudOcr: vi.fn() }))
vi.mock('../src/main/game/windowTracker', () => ({ startLeagueWindowTracker: vi.fn(), stopLeagueWindowTracker: vi.fn() }))
vi.mock('../src/main/ipc/registerIpcHandlers', () => ({ registerIpcHandlers: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn(), startPerfDisplayTracking: () => vi.fn() }))
vi.mock('../src/main/ocr/augmentOcr', () => ({ terminateOcrWorker: vi.fn() }))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({ healMissingIconFingerprints: vi.fn(), initIconFingerprintStore: vi.fn() }))
vi.mock('../src/main/shortcuts/shortcutManager', () => ({ registerGlobalShortcuts: mocks.register }))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime, loadSettingsAndPrefs: vi.fn(), initCnStats: vi.fn(),
  diagnosticReports: { init: diagnosticInit, stop: vi.fn(), capture: vi.fn(), suspendIfBlocked: vi.fn() },
  isInActiveMatchOrChampSelect: () => false, cnStatsCollector: { stop: vi.fn(), suspend: vi.fn(), onPhase: vi.fn(), canSync: () => false },
  syncService: { init: vi.fn(), suspendCnStats: vi.fn(), refreshCnStats: vi.fn() },
  updateService: { onStateChanged: vi.fn(), checkForUpdates: vi.fn() } }))
vi.mock('../src/main/window/windowManager', () => ({ clearHudIdleDestroyTimer: vi.fn(), createMainWindow: vi.fn(),
  createSystemTray: vi.fn(), showMainWindow: vi.fn(), toggleSpatialHud: mocks.toggle }))

const exceptionListeners = process.listeners('uncaughtException')
const rejectionListeners = process.listeners('unhandledRejection')
afterEach(() => {
  for (const listener of process.listeners('uncaughtException')) {
    if (!exceptionListeners.includes(listener)) process.removeListener('uncaughtException', listener)
  }
  for (const listener of process.listeners('unhandledRejection')) {
    if (!rejectionListeners.includes(listener)) process.removeListener('unhandledRejection', listener)
  }
  vi.clearAllTimers(); vi.useRealTimers()
})

it('registers the initial global HUD shortcut as a manual invocation', async () => {
  vi.useFakeTimers()
  await import('../src/main/index')
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expect(mocks.register).toHaveBeenCalledOnce()
  mocks.register.mock.calls[0][0].onToggleHud()
  expect(mocks.toggle).toHaveBeenCalledWith(undefined, true)
})
const diagnosticInit = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
