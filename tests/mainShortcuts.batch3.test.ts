import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const createBus = () => {
    const map = new Map<string, Array<(...args: unknown[]) => void>>()
    return {
      on: (event: string, listener: (...args: unknown[]) => void) => {
        const list = map.get(event) ?? []
        list.push(listener)
        map.set(event, list)
      },
      emit: (event: string, ...args: unknown[]) => {
        for (const listener of map.get(event) ?? []) listener(...args)
      }
    }
  }
  return {
    register: vi.fn(),
    stopShortcuts: vi.fn(),
    toggle: vi.fn(() => true),
    manualOcr: vi.fn().mockResolvedValue({ matchedAugmentIds: [] }),
    appEvents: createBus(),
    powerEvents: createBus(),
    createBus,
    stopDiagnostics: vi.fn(),
    suspendMarker: vi.fn(),
    resumeMarker: vi.fn(),
    runtime: {
      currentPrefs: { autoSyncDataOnBoot: false },
      mainWindow: null,
      hudWindow: null,
      tray: null,
      isQuitting: false,
      hudLoopTimer: null,
      lcuWatcher: null,
      liveWatcher: null
    }
  }
})
vi.mock('electron', () => ({
  app: {
    commandLine: { appendSwitch: vi.fn() },
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    on: (event: string, listener: (...args: unknown[]) => void) => {
      mocks.appEvents.on(event, listener)
    },
    getVersion: () => '1.0.4',
    quit: vi.fn()
  },
  powerMonitor: {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      mocks.powerEvents.on(event, listener)
    }
  },
  globalShortcut: { unregisterAll: vi.fn() },
  Menu: { setApplicationMenu: vi.fn() },
  session: { defaultSession: { webRequest: { onHeadersReceived: vi.fn() } } }
}))
vi.mock('../src/main/game/lcuWatcher', () => ({
  ReadOnlyLcuWatcher: class {
    start = vi.fn()
    stop = vi.fn()
  }
}))
vi.mock('../src/main/game/liveWatcher', () => ({
  ReadOnlyLiveWatcher: class {
    start = vi.fn()
    stop = vi.fn()
  }
}))
vi.mock('../src/main/game/modeProbe', () => ({ readGameflowMode: vi.fn() }))
vi.mock('../src/main/game/visionLoop', () => ({
  recomputeRealGameState: vi.fn(),
  onInternalLiveTick: vi.fn(),
  tickSpatialVisionAndCursor: vi.fn(),
  triggerManualHudOcr: mocks.manualOcr
}))
vi.mock('../src/main/game/windowTracker', () => ({
  startLeagueWindowTracker: vi.fn(),
  stopLeagueWindowTracker: vi.fn()
}))
vi.mock('../src/main/ipc/registerIpcHandlers', () => ({ registerIpcHandlers: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({
  logDiag: vi.fn(),
  buildSanitizedDiagnosticBundle: vi.fn(),
  startPerfDisplayTracking: () => vi.fn()
}))
vi.mock('../src/main/ocr/augmentOcr', () => ({
  terminateOcrWorker: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({
  healMissingIconFingerprints: vi.fn(),
  initIconFingerprintStore: vi.fn()
}))
vi.mock('../src/main/shortcuts/shortcutManager', () => ({
  registerGlobalShortcuts: mocks.register,
  stopGlobalShortcuts: mocks.stopShortcuts
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  loadSettingsAndPrefs: vi.fn(),
  initCnStats: vi.fn(),
  diagnosticReports: {
    init: diagnosticInit,
    stop: mocks.stopDiagnostics,
    capture: vi.fn(),
    suspendIfBlocked: vi.fn(),
    suspendMarker: mocks.suspendMarker,
    resumeMarker: mocks.resumeMarker
  },
  isInActiveMatchOrChampSelect: () => false,
  notifyDiagnosticsReadinessChanged: vi.fn(),
  registerDiagnosticsBundleBuilder: vi.fn(),
  registerHudBoundsSyncTrigger: vi.fn(),
  cnStatsCollector: { stop: vi.fn(), suspend: vi.fn(), onPhase: vi.fn(), canSync: () => false },
  experimentalController: {
    stop: vi.fn(),
    onPhase: vi.fn(),
    onChampSelectUpdate: vi.fn(),
    onPreferencesChanged: vi.fn()
  },
  syncService: {
    init: vi.fn(),
    suspendCnStats: vi.fn(),
    refreshCnStats: vi.fn(),
    resetLcuCatalogHealState: vi.fn(),
    healCatalogFromLcu: vi.fn().mockResolvedValue(null)
  },
  updateService: { onStateChanged: vi.fn(), checkForUpdates: vi.fn() }
}))
vi.mock('../src/main/window/windowManager', () => ({
  clearHudIdleDestroyTimer: vi.fn(),
  createMainWindow: vi.fn(),
  createSystemTray: vi.fn(),
  showMainWindow: vi.fn(),
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: mocks.toggle
}))

const exceptionListeners = process.listeners('uncaughtException')
const rejectionListeners = process.listeners('unhandledRejection')
const signalListeners = new Map(
  (['SIGINT', 'SIGTERM', 'SIGBREAK'] as const).map((signal) => [signal, process.listeners(signal)])
)
afterEach(() => {
  for (const listener of process.listeners('uncaughtException')) {
    if (!exceptionListeners.includes(listener))
      process.removeListener('uncaughtException', listener)
  }
  for (const listener of process.listeners('unhandledRejection')) {
    if (!rejectionListeners.includes(listener))
      process.removeListener('unhandledRejection', listener)
  }
  for (const [signal, initial] of signalListeners) {
    for (const listener of process.listeners(signal)) {
      if (!initial.includes(listener)) process.removeListener(signal, listener)
    }
  }
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('registers the initial global HUD shortcut as a manual invocation and stops diagnostics on OS shutdown/session-end/suspend', async () => {
  vi.useFakeTimers()
  await import('../src/main/index')
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expect(mocks.register).toHaveBeenCalledOnce()
  expect(mocks.register.mock.calls[0][0].onToggleHud()).toBe(true)
  expect(mocks.toggle).toHaveBeenCalledWith(undefined, true)
  await expect(mocks.register.mock.calls[0][0].onManualOcr()).resolves.toEqual({
    matchedAugmentIds: []
  })

  mocks.powerEvents.emit('suspend')
  expect(mocks.suspendMarker).toHaveBeenCalledOnce()
  mocks.powerEvents.emit('resume')
  expect(mocks.resumeMarker).toHaveBeenCalledOnce()

  const fakeWindow = mocks.createBus()
  mocks.appEvents.emit('browser-window-created', {}, fakeWindow)
  fakeWindow.emit('session-end')
  expect(mocks.runtime.isQuitting).toBe(true)
  expect(mocks.stopDiagnostics).toHaveBeenCalledOnce()

  mocks.powerEvents.emit('shutdown')
  expect(mocks.stopDiagnostics).toHaveBeenCalledTimes(2)

  const event = { preventDefault: vi.fn() }
  mocks.appEvents.emit('will-quit', event)
  expect(event.preventDefault).toHaveBeenCalledOnce()
  expect(mocks.stopShortcuts).toHaveBeenCalledOnce()
  mocks.appEvents.emit('will-quit', event)
  expect(mocks.stopShortcuts).toHaveBeenCalledOnce()
})
const diagnosticInit = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
