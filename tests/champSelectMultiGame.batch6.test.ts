import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameLiveState } from '../src/shared/types'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { modeRestriction } from '../src/shared/gameMode'
import { computeClientBenchSlotLayout } from '../src/shared/layoutGeometry'

const mocks = vi.hoisted(() => {
  const browserWindows: Array<InstanceType<typeof BrowserWindowMock>> = []
  const apiWindows = new Map<
    bigint,
    { pid: number; width: number; height: number; visible: boolean; minimized: boolean }
  >()
  const exePaths = new Map<number, string>()
  const sockets: Array<InstanceType<typeof WebSocketMock>> = []

  class BrowserWindowMock {
    readonly options: Record<string, unknown>
    readonly events = new Map<
      string,
      Array<{ callback: (...args: unknown[]) => void; once: boolean }>
    >()
    destroyed = false
    visible = false
    bounds = { x: 0, y: 0, width: 1280, height: 720 }
    readonly showInactive = vi.fn(() => {
      this.visible = true
    })
    readonly hide = vi.fn(() => {
      this.visible = false
    })
    readonly destroy = vi.fn(() => {
      this.destroyed = true
      this.emit('closed')
    })
    readonly setBounds = vi.fn((bounds: typeof this.bounds) => {
      this.bounds = bounds
    })
    readonly setAlwaysOnTop = vi.fn()
    readonly moveTop = vi.fn()
    readonly setIgnoreMouseEvents = vi.fn()
    readonly getNativeWindowHandle = vi.fn(() => Buffer.from([1, 0, 0, 0]))
    readonly loadFile = vi.fn(() => Promise.resolve())
    readonly loadURL = vi.fn(() => Promise.resolve())
    readonly removeMenu = vi.fn()
    readonly webContents = {
      setWindowOpenHandler: vi.fn(),
      isDestroyed: vi.fn(() => false),
      send: vi.fn(),
      once: (event: string, callback: (...args: unknown[]) => void): void => {
        this.addEvent(`webContents:${event}`, callback, true)
      }
    }
    constructor(options: Record<string, unknown>) {
      this.options = options
      browserWindows.push(this)
    }
    on(event: string, callback: (...args: unknown[]) => void): this {
      this.addEvent(event, callback, false)
      return this
    }
    once(event: string, callback: (...args: unknown[]) => void): this {
      this.addEvent(event, callback, true)
      return this
    }
    addEvent(event: string, callback: (...args: unknown[]) => void, once: boolean): void {
      const handlers = this.events.get(event) ?? []
      handlers.push({ callback, once })
      this.events.set(event, handlers)
    }
    emit(event: string, ...args: unknown[]): void {
      const handlers = this.events.get(event) ?? []
      for (const handler of [...handlers]) {
        handler.callback(...args)
        if (handler.once) {
          const active = this.events.get(event) ?? []
          this.events.set(
            event,
            active.filter((item) => item !== handler)
          )
        }
      }
    }
    emitLoad(event: string): void {
      this.emit(`webContents:${event}`)
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    isVisible(): boolean {
      return this.visible
    }
    isMinimized(): boolean {
      return false
    }
    getBounds(): typeof this.bounds {
      return this.bounds
    }
  }

  class WebSocketMock {
    static OPEN = 1
    static CONNECTING = 0
    readyState = 1
    readonly events = new Map<string, Array<(...args: unknown[]) => void>>()
    readonly send = vi.fn()
    readonly close = vi.fn()
    readonly terminate = vi.fn()
    constructor(_url: string, _options: unknown) {
      sockets.push(this)
    }
    on(event: string, callback: (...args: unknown[]) => void): this {
      const handlers = this.events.get(event) ?? []
      handlers.push(callback)
      this.events.set(event, handlers)
      return this
    }
    emit(event: string, ...args: unknown[]): void {
      for (const callback of [...(this.events.get(event) ?? [])]) callback(...args)
    }
    removeAllListeners(): void {
      this.events.clear()
    }
  }

  const trackedApi = {
    FindWindowW: vi.fn(),
    FindWindowExW: vi.fn(),
    GetWindowThreadProcessId: vi.fn(),
    IsWindowVisible: vi.fn(),
    IsIconic: vi.fn(),
    GetClientRect: vi.fn(),
    ClientToScreen: vi.fn(),
    GetForegroundWindow: vi.fn(),
    SetWindowPos: vi.fn(() => 1),
    GetAsyncKeyState: vi.fn(() => 0),
    GetCursorPos: vi.fn(() => 1),
    CreateToolhelp32Snapshot: vi.fn(() => 0n),
    Process32FirstW: vi.fn(() => 0),
    Process32NextW: vi.fn(() => 0),
    GetCurrentProcess: vi.fn(() => 1n),
    OpenProcess: vi.fn(() => 0n),
    CloseHandle: vi.fn(() => 1),
    QueryFullProcessImageNameW: vi.fn(() => 0),
    OpenProcessToken: vi.fn(() => 0),
    GetTokenInformation: vi.fn(() => 0),
    ShellExecuteW: vi.fn(() => 0n)
  }
  const runtime = {} as typeof import('../src/main/state/runtimeStore').runtime
  return {
    BrowserWindowMock,
    WebSocketMock,
    browserWindows,
    apiWindows,
    exePaths,
    sockets,
    trackedApi,
    runtime,
    request: vi.fn(),
    credentials: vi.fn(),
    invalidate: vi.fn(),
    broadcast: vi.fn(),
    getBundle: vi.fn(),
    getWin32: vi.fn(() => trackedApi),
    queryExePathByPid: vi.fn((_api: unknown, pid: number) => exePaths.get(pid) ?? ''),
    raiseWindowTopmostNoActivate: vi.fn(() => true),
    ocrWorkerStop: vi.fn(() => Promise.resolve()),
    startCursorLoop: vi.fn(),
    stopCursorLoop: vi.fn(),
    resetInteractiveState: vi.fn(),
    appendMatch: vi.fn(),
    recordOrder: vi.fn(),
    toggleOrder: [] as string[],
    modeResolver: vi.fn((_snapshot: unknown, fallback: unknown) => fallback),
    updateWarning: vi.fn(),
    checkUpdates: vi.fn(() => Promise.resolve())
  }
})

vi.mock('electron', () => ({
  app: { getAppPath: () => '/app', getPath: () => '/data', isPackaged: true, quit: vi.fn() },
  BrowserWindow: mocks.BrowserWindowMock,
  nativeImage: { createFromPath: vi.fn(() => ({ isEmpty: () => false })) },
  screen: {
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    screenToDipRect: (_window: unknown, bounds: unknown) => bounds,
    getDisplayMatching: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } })
  },
  shell: { openExternal: vi.fn(() => Promise.resolve()) }
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle, getSeedBundle: mocks.getBundle },
  broadcastGameState: mocks.broadcast,
  updateService: { checkForUpdates: mocks.checkUpdates }
}))
vi.mock('../src/main/ocr/augmentOcr', () => ({
  terminateOcrWorker: mocks.ocrWorkerStop,
  resetAutoOcrVisualCache: vi.fn(),
  prewarmWindowsNativeOcr: vi.fn()
}))
vi.mock('../src/main/window/hudInteraction', () => ({
  resetHudInteractiveState: mocks.resetInteractiveState,
  startHudCursorHitTestLoop: mocks.startCursorLoop,
  stopHudCursorHitTestLoop: mocks.stopCursorLoop,
  setHudDragActive: vi.fn(),
  isHudDragActive: () => false
}))
vi.mock('../src/main/window/systemTray', () => ({
  createSystemTray: vi.fn(),
  updateSystemElevationWarning: vi.fn()
}))
vi.mock('../src/main/game/win32Native', () => ({
  getWin32: mocks.getWin32,
  getWin32InitError: () => null,
  isWin32NativeUnavailable: () => false,
  hwndAddr: (value: unknown) => (typeof value === 'bigint' ? value : 0n),
  queryExePathByPid: mocks.queryExePathByPid,
  PROCESS_QUERY_INFORMATION: 1,
  PROCESS_QUERY_LIMITED_INFORMATION: 2,
  TOKEN_ELEVATION_CLASS: 3,
  TOKEN_QUERY: 4
}))
vi.mock('node:https', () => ({
  default: {
    Agent: class {
      destroy = vi.fn()
    },
    request: mocks.request
  }
}))
vi.mock('ws', () => ({ default: mocks.WebSocketMock }))
vi.mock('../src/main/game/lcuCredentials', () => ({
  detectLcuCredentials: mocks.credentials,
  invalidateLcuCredentials: mocks.invalidate
}))
vi.mock('../src/main/ai/teamCompAnalyzer', () => ({
  analyzeTeamComposition: () => ({ resistanceFocus: undefined })
}))
vi.mock('../src/main/ai/buildPathTracker', () => ({ trackBuildPath: () => undefined }))
vi.mock('../src/main/game/itemAcquisitionTracker', () => ({
  updateItemAcquisitionOrder: mocks.recordOrder
}))
vi.mock('../src/main/game/augmentClickObserver', () => ({ syncAugmentClickObserver: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({ prewarmWindowsNativeOcr: vi.fn() }))
vi.mock('../src/main/game/elevationParityCache', () => ({
  cachedWindowsElevationMismatch: () => false
}))
vi.mock('../src/main/game/manualModeConfirmation', () => ({
  resolveManualChampSelectMode: mocks.modeResolver,
  resolveManualMode: mocks.modeResolver
}))
vi.mock('../src/main/game/pickPerceptionStats', () => ({
  recordPickPerceptionTransition: vi.fn(),
  resetPickPerceptionStats: vi.fn()
}))

import {
  assessChampSelectModeWithFallback,
  parseGameflowMode,
  parseLobbyMode
} from '../src/main/game/gameflowMode'
import { ReadOnlyLcuWatcher, type LcuChampSelectSnapshot } from '../src/main/game/lcuWatcher'
import { findMainLeagueClientWindow, getActiveLeagueWindow } from '../src/main/game/windowTracker'
import { createPickTracker } from '../src/main/game/augmentPickTracker'
import { syncHudBoundsToLeagueWindow, resetHudVisibility } from '../src/main/window/hudBoundsSync'
import * as hudBoundsSync from '../src/main/window/hudBoundsSync'
import * as windowManager from '../src/main/window/windowManager'
import { recomputeRealGameState } from '../src/main/game/visionLoop'
import { refreshChampSelectHud } from '../src/main/game/champSelectRecovery'
import { readSeedBundle } from './helpers/regressionFixtures'

const mayhemMode = {
  status: 'supported' as const,
  queueId: 2400,
  gameId: '200',
  ruleset: 'unverified' as const,
  reason: 'verified queue'
}
const gameflow = (phase: string, gameId: number, queueId = 2400, customGame = false) =>
  parseGameflowMode(
    { phase, gameData: { gameId, queue: { id: queueId }, isCustomGame: customGame } },
    10_000
  )!

function configureWindows(): void {
  const api = mocks.trackedApi
  const visibleHwnds = [11n, 12n, 13n, 99n]
  api.FindWindowW.mockImplementation((className: string) =>
    className === 'RiotWindowClass' ? 99n : 0n
  )
  api.FindWindowExW.mockImplementation((_parent: unknown, previous: unknown) => {
    const index = previous == null ? -1 : visibleHwnds.indexOf(previous as bigint)
    return visibleHwnds[index + 1] ?? 0n
  })
  mocks.apiWindows.clear()
  mocks.exePaths.clear()
  mocks.apiWindows.set(11n, { pid: 101, width: 900, height: 600, visible: true, minimized: false })
  mocks.apiWindows.set(12n, { pid: 102, width: 1600, height: 900, visible: true, minimized: false })
  mocks.apiWindows.set(13n, {
    pid: 103,
    width: 2200,
    height: 1200,
    visible: true,
    minimized: false
  })
  mocks.apiWindows.set(99n, {
    pid: 199,
    width: 1920,
    height: 1080,
    visible: true,
    minimized: false
  })
  mocks.exePaths.set(101, 'C:\\Riot Games\\LeagueClientUx.exe')
  mocks.exePaths.set(102, 'C:\\Riot Games\\LeagueClientUx.exe')
  mocks.exePaths.set(103, 'C:\\Tools\\Other.exe')
  mocks.exePaths.set(199, 'C:\\Riot Games\\League of Legends.exe')
  api.GetWindowThreadProcessId.mockImplementation((hwnd: bigint, output: [number]) => {
    output[0] = mocks.apiWindows.get(hwnd)?.pid ?? 0
    return 1
  })
  api.IsWindowVisible.mockImplementation((hwnd: bigint) =>
    mocks.apiWindows.get(hwnd)?.visible ? 1 : 0
  )
  api.IsIconic.mockImplementation((hwnd: bigint) => (mocks.apiWindows.get(hwnd)?.minimized ? 1 : 0))
  api.GetClientRect.mockImplementation(
    (hwnd: bigint, rect: { left: number; top: number; right: number; bottom: number }) => {
      const item = mocks.apiWindows.get(hwnd)
      if (!item) return 0
      Object.assign(rect, { left: 0, top: 0, right: item.width, bottom: item.height })
      return 1
    }
  )
  api.ClientToScreen.mockImplementation((_hwnd: bigint, point: { x: number; y: number }) => {
    Object.assign(point, { x: 100, y: 80 })
    return 1
  })
  api.GetForegroundWindow.mockReturnValue(99n)
}

function setupRuntime(overrides: Partial<GameLiveState> = {}): void {
  Object.assign(mocks.runtime, {
    mainWindow: null,
    hudWindow: null,
    hudWindowReady: true,
    hudIdleDestroyTimer: null,
    tray: null,
    isQuitting: false,
    simulatorActive: false,
    latestLcu: null,
    latestLive: null,
    closedOfferMilestones: new Set<number>(),
    closedOfferAt: new Map<number, number>(),
    milestoneAttempts: new Map<number, number>(),
    midGameRecovery: undefined,
    pickTracker: undefined,
    ocrBusy: false,
    lastOcrScanAt: 0,
    emptyOfferScans: 0,
    manuallyHiddenHud: false,
    manualCombatPeekActive: false,
    manualCombatPeekOpenedAt: 0,
    manualCombatPeekUntil: 0,
    manualCombatPeekInteractionActive: false,
    hudInteractiveHovered: false,
    manualChampSelectHudReveal: false,
    pendingUpdateRecheck: false,
    userPinnedHudWhileDisconnected: false,
    wasLiveInGame: false,
    wasInChampSelect: false,
    wasDeadInLive: false,
    liveGameId: null,
    lastTrackedDipBounds: undefined,
    lastTrackedPhysicalBounds: undefined,
    hudLocalCaptureMaskRects: [],
    hudShoppingDrawerOpen: false,
    hudCaptureMaskRects: [],
    elevationMismatchActive: false,
    manualModeSignature: '',
    manualChampModeSignature: '',
    lastRespawnedAt: 0,
    currentPrefs: { autoHideWhenUnfocused: false, releaseMainOnMatch: false },
    currentSettings: {},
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
      lastUpdatedAt: 0,
      ...overrides
    }
  })
  resetHudVisibility()
  mocks.getBundle.mockReturnValue(readSeedBundle())
  mocks.broadcast.mockClear()
  mocks.request.mockReset()
  mocks.invalidate.mockReset()
  mocks.credentials.mockResolvedValue({ port: '12345', token: 'test-token' })
  mocks.sockets.length = 0
  mocks.apiWindows.clear()
  mocks.exePaths.clear()
  configureWindows()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  vi.clearAllMocks()
  mocks.browserWindows.length = 0
  setupRuntime()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Batch 6 cross-game champ-select stability', () => {
  it('automatically shows bench badges when fresh Mayhem flow and lobby corroborate differing selection IDs', async () => {
    const values: Record<string, unknown> = {
      '/lol-gameflow/v1/gameflow-phase': 'ChampSelect',
      '/lol-champ-select/v1/session': {
        gameId: 200,
        localPlayerCellId: 1,
        benchEnabled: true,
        myTeam: [{ cellId: 1, championId: 22 }],
        benchChampions: [99, 14, 54, 16, 63].map((championId) => ({ championId }))
      },
      '/lol-gameflow/v1/session': {
        phase: 'ChampSelect',
        gameData: { gameId: 100, queue: { id: 2400 }, isCustomGame: false }
      },
      '/lol-lobby/v2/lobby': { gameConfig: { queueId: 2400, isCustom: false } }
    }
    mocks.request.mockImplementation(
      (options: { path: string }, callback: (response: EventEmitter) => void) =>
        Object.assign(new EventEmitter(), {
          destroy: vi.fn(),
          end: () => {
            const response = Object.assign(new EventEmitter(), { statusCode: 200, resume: vi.fn() })
            callback(response)
            response.emit('data', Buffer.from(JSON.stringify(values[options.path] ?? null)))
            response.emit('end')
          }
        })
    )
    mocks.trackedApi.GetForegroundWindow.mockReturnValue(12n)
    mocks.runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES, releaseMainOnMatch: false }
    const watcher = new ReadOnlyLcuWatcher((snapshot) => {
      mocks.runtime.latestLcu = snapshot
      recomputeRealGameState()
    })
    const refresh = vi.spyOn(watcher, 'refresh')
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.runtime.gameState).toMatchObject({
        connectionMode: 'lcu-champ-select',
        modeSupport: { status: 'supported', queueId: 2400, gameId: '200' }
      })
      const hud = mocks.browserWindows.at(-1)!
      hud.emit('ready-to-show')
      expect(hud.isVisible()).toBe(true)
      expect(mocks.runtime.gameState.targetWindowKind).toBe('client')
      expect(modeRestriction(mocks.runtime.gameState)).toBeNull()
      expect(mocks.runtime.gameState.modeSupport?.manualConfirmed).not.toBe(true)
      expect(mocks.runtime.manualChampModeSignature).toBe('')
      expect(refresh).not.toHaveBeenCalled()
      const snapshot = mocks.runtime.latestLcu!
      expect(snapshot?.benchHeroIds).toHaveLength(5)
      for (const benchIndex of snapshot?.benchHeroIds.map((_, index) => index) ?? []) {
        const slot = computeClientBenchSlotLayout(1600, 900, benchIndex, 0, 0)
        expect(slot.centerX).toBeGreaterThan(0)
        expect(slot.centerX).toBeLessThan(1600)
        expect(slot.badgeTopY).toBeGreaterThan(0)
        expect(slot.badgeTopY).toBeLessThan(900)
      }
    } finally {
      watcher.stop()
    }
  })

  it.each(['Lobby', 'Matchmaking', 'ReadyCheck', 'EndOfGame', 'None'])(
    'ignores a previous gameflow gameId in stale %s while honoring the fresh Mayhem lobby',
    (phase) => {
      const flow = gameflow(phase, 100, 450, true)
      const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, 10_000)
      expect(assessChampSelectModeWithFallback(flow, lobby, 200, 10_000).status).toBe('supported')
      expect(assessChampSelectModeWithFallback(flow, lobby, 200, 10_000).gameId).toBe('200')
    }
  )

  it('keeps the same-gameId mismatch guard without current Lobby evidence', () => {
    const flow = gameflow('ChampSelect', 100)
    expect(assessChampSelectModeWithFallback(flow, null, 200, 10_000).status).toBe('unknown')
  })

  it('ranks the largest visible LeagueClientUx canvas and prefers it over a leftover game window', () => {
    expect(findMainLeagueClientWindow(mocks.trackedApi)).toBe(12n)
    expect(getActiveLeagueWindow()).toMatchObject({ kind: 'game' })
    expect(getActiveLeagueWindow('client')).toMatchObject({
      kind: 'client',
      physicalBounds: { width: 1600, height: 900 }
    })
  })

  it('waits for HUD readiness, then shows and synchronizes exactly once', () => {
    const champSnapshot: LcuChampSelectSnapshot = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.latestLcu = champSnapshot
    Object.assign(mocks.runtime, {
      gameState: {
        ...mocks.runtime.gameState,
        connectionMode: 'lcu-champ-select',
        modeSupport: mayhemMode
      }
    })

    expect(windowManager.toggleSpatialHud(true, false)).toBe(true)
    const hud = mocks.browserWindows.at(-1)!
    expect(mocks.runtime.hudWindowReady).toBe(false)
    syncHudBoundsToLeagueWindow(true)
    expect(hud.showInactive).not.toHaveBeenCalled()

    hud.emit('ready-to-show')
    expect(mocks.runtime.hudWindowReady).toBe(true)
    expect(hud.showInactive).toHaveBeenCalledOnce()
    expect(mocks.broadcast).toHaveBeenCalledTimes(2)
    expect(mocks.broadcast).toHaveBeenLastCalledWith({ forceHud: true })
    hud.emitLoad('did-finish-load')
    expect(mocks.broadcast).toHaveBeenCalledTimes(2)
    expect(mocks.runtime.gameState.targetWindowKind).toBe('client')
  })

  it('reveals a manually recovered unknown-mode HUD after loading and returning to the client', () => {
    const mode = { ...mayhemMode, status: 'unknown' as const }
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mode,
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.gameState = {
      ...mocks.runtime.gameState,
      connectionMode: 'lcu-champ-select',
      modeSupport: mode
    }
    mocks.runtime.currentPrefs.autoHideWhenUnfocused = true
    mocks.runtime.manualChampSelectHudReveal = true
    mocks.trackedApi.GetForegroundWindow.mockReturnValue(13n)

    windowManager.toggleSpatialHud(true, true)
    const hud = mocks.browserWindows.at(-1)!
    syncHudBoundsToLeagueWindow(true, true)
    hud.emit('ready-to-show')
    expect(hud.isVisible()).toBe(false)
    mocks.trackedApi.GetForegroundWindow.mockReturnValue(12n)
    syncHudBoundsToLeagueWindow()

    expect(hud.showInactive).toHaveBeenCalledOnce()
    expect(mocks.runtime.gameState.modeSupport?.status).toBe('unknown')
    expect(mocks.runtime.gameState.modeSupport?.manualConfirmed).not.toBe(true)
  })

  it.each([undefined, false] as const)(
    'clears manual champion-select admission when hiding with %s',
    (forceShow) => {
      const mode = { ...mayhemMode, status: 'unknown' as const }
      mocks.runtime.latestLcu = {
        inChampSelect: true,
        gameId: '200',
        modeSupport: mode,
        myHeroId: '22',
        allyHeroIds: ['22'],
        benchHeroIds: []
      }
      mocks.runtime.gameState = {
        ...mocks.runtime.gameState,
        connectionMode: 'lcu-champ-select',
        modeSupport: mode
      }
      mocks.runtime.manualChampSelectHudReveal = true
      windowManager.toggleSpatialHud(true, true)
      const hud = mocks.browserWindows.at(-1)!
      hud.emit('ready-to-show')
      expect(hud.isVisible()).toBe(true)

      expect(windowManager.toggleSpatialHud(forceShow, true)).toBe(false)
      expect(mocks.runtime.manualChampSelectHudReveal).toBe(false)
      expect(hud.isVisible()).toBe(false)
      syncHudBoundsToLeagueWindow()
      expect(hud.isVisible()).toBe(false)
      mocks.runtime.manuallyHiddenHud = false
      syncHudBoundsToLeagueWindow()
      expect(hud.isVisible()).toBe(false)
    }
  )

  it('cancels manual champion-select admission before an unready HUD can open', () => {
    mocks.runtime.manualChampSelectHudReveal = true
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.gameState = {
      ...mocks.runtime.gameState,
      connectionMode: 'lcu-champ-select',
      modeSupport: mayhemMode
    }
    windowManager.toggleSpatialHud(true, true)
    const hud = mocks.browserWindows.at(-1)!
    windowManager.toggleSpatialHud(false, true)
    hud.emit('ready-to-show')
    expect(mocks.runtime.manualChampSelectHudReveal).toBe(false)
    expect(hud.showInactive).not.toHaveBeenCalled()
  })

  it.each(['lcu-champ-select', 'live-in-game'] as const)(
    'defers a channel recheck until %s ends',
    (connectionMode) => {
      mocks.runtime.pendingUpdateRecheck = true
      if (connectionMode === 'lcu-champ-select') {
        mocks.runtime.latestLcu = {
          inChampSelect: true,
          gameId: '200',
          modeSupport: mayhemMode,
          myHeroId: '22',
          allyHeroIds: ['22'],
          benchHeroIds: []
        }
      } else {
        mocks.runtime.latestLive = {
          inGame: true,
          modeSupport: mayhemMode,
          myHeroId: '22',
          allyHeroIds: [],
          enemyHeroIds: [],
          enemyPlayers: [],
          currentLevel: 3,
          currentGold: 1000,
          isDead: false,
          isAugmentMilestone: false,
          currentItemIds: [],
          gameTimeSec: 100
        }
      }
      recomputeRealGameState()
      expect(mocks.checkUpdates).not.toHaveBeenCalled()
      expect(mocks.runtime.pendingUpdateRecheck).toBe(true)

      mocks.runtime.latestLcu = null
      mocks.runtime.latestLive = null
      recomputeRealGameState()
      expect(mocks.runtime.gameState.connectionMode).toBe('disconnected')
      expect(mocks.runtime.pendingUpdateRecheck).toBe(false)
      expect(mocks.checkUpdates).toHaveBeenCalledOnce()
      recomputeRealGameState()
      expect(mocks.checkUpdates).toHaveBeenCalledOnce()
    }
  )

  it.each([undefined, false] as const)(
    'closes a combat peek with %s without permanently hiding future offers',
    (forceShow) => {
      const liveMode = { ...mayhemMode }
      mocks.runtime.latestLive = {
        inGame: true,
        modeSupport: liveMode,
        myHeroId: '22',
        allyHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 3,
        currentGold: 1000,
        isDead: false,
        isAugmentMilestone: false,
        currentItemIds: [],
        gameTimeSec: 100
      }
      mocks.runtime.currentPrefs = {
        ...DEFAULT_USER_PREFERENCES,
        autoHideWhenUnfocused: false,
        autoHideDuringCombat: true,
        releaseMainOnMatch: false
      }
      mocks.runtime.manuallyHiddenHud = true
      mocks.runtime.gameState = {
        ...mocks.runtime.gameState,
        connectionMode: 'live-in-game',
        modeSupport: liveMode,
        isDead: false,
        candidateAugmentIds: [],
        cardSlots: []
      }
      expect(windowManager.toggleSpatialHud(undefined, true)).toBe(true)
      const hud = mocks.browserWindows.at(-1)!
      hud.emit('ready-to-show')
      expect(mocks.runtime.manualCombatPeekActive).toBe(true)
      expect(hud.isVisible()).toBe(true)

      expect(windowManager.toggleSpatialHud(forceShow, true)).toBe(false)
      expect(mocks.runtime.manualCombatPeekActive).toBe(false)
      expect(mocks.runtime.hudShoppingDrawerOpen).toBe(false)
      expect(mocks.runtime.manuallyHiddenHud).toBe(false)
      expect(hud.isVisible()).toBe(false)

      mocks.runtime.gameState = { ...mocks.runtime.gameState, candidateAugmentIds: ['1048'] }
      expect(windowManager.toggleSpatialHud(true, false)).toBe(true)
      expect(mocks.runtime.manuallyHiddenHud).toBe(false)
      expect(hud.isVisible()).toBe(true)
    }
  )

  it.each([undefined, false] as const)(
    'keeps a respawn-grace HUD hidden after user hide %s until the next death',
    (forceShow) => {
      mocks.runtime.latestLive = {
        inGame: true,
        modeSupport: mayhemMode,
        myHeroId: '22',
        allyHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 7,
        currentGold: 1000,
        isDead: false,
        isAugmentMilestone: false,
        currentItemIds: [],
        gameTimeSec: 100
      }
      mocks.runtime.currentPrefs = {
        ...DEFAULT_USER_PREFERENCES,
        autoHideWhenUnfocused: false,
        autoHideDuringCombat: true,
        releaseMainOnMatch: false
      }
      mocks.runtime.gameState = {
        ...mocks.runtime.gameState,
        connectionMode: 'live-in-game',
        modeSupport: mayhemMode,
        isDead: false,
        candidateAugmentIds: [],
        cardSlots: []
      }
      mocks.runtime.lastRespawnedAt = Date.now() - 1000
      windowManager.toggleSpatialHud(true, false)
      const hud = mocks.browserWindows.at(-1)!
      hud.emit('ready-to-show')
      expect(hud.isVisible()).toBe(true)

      expect(windowManager.toggleSpatialHud(forceShow, true)).toBe(false)
      expect(hud.isVisible()).toBe(false)
      for (let tick = 0; tick < 3; tick++) {
        vi.advanceTimersByTime(300)
        syncHudBoundsToLeagueWindow()
        expect(hud.isVisible()).toBe(false)
      }
      expect(mocks.runtime.lastRespawnedAt).toBe(0)
      expect(mocks.runtime.manuallyHiddenHud).toBe(false)

      mocks.runtime.latestLive = { ...mocks.runtime.latestLive, isDead: true }
      mocks.runtime.gameState = { ...mocks.runtime.gameState, isDead: true }
      syncHudBoundsToLeagueWindow()
      expect(hud.isVisible()).toBe(true)
      expect(mocks.runtime.manuallyHiddenHud).toBe(false)
    }
  )

  it.each([undefined, false] as const)(
    'keeps an alive HUD hidden after user hide %s when combat auto-hide is disabled',
    (forceShow) => {
      mocks.runtime.latestLive = {
        inGame: true,
        modeSupport: mayhemMode,
        myHeroId: '22',
        allyHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 7,
        currentGold: 1000,
        isDead: false,
        isAugmentMilestone: false,
        currentItemIds: [],
        gameTimeSec: 100
      }
      mocks.runtime.currentPrefs = {
        ...DEFAULT_USER_PREFERENCES,
        autoHideWhenUnfocused: false,
        autoHideDuringCombat: false,
        releaseMainOnMatch: false
      }
      mocks.runtime.gameState = {
        ...mocks.runtime.gameState,
        connectionMode: 'live-in-game',
        modeSupport: mayhemMode,
        isDead: false,
        candidateAugmentIds: [],
        cardSlots: []
      }
      windowManager.toggleSpatialHud(true, false)
      const hud = mocks.browserWindows.at(-1)!
      hud.emit('ready-to-show')
      expect(hud.isVisible()).toBe(true)

      expect(windowManager.toggleSpatialHud(forceShow, true)).toBe(false)
      expect(hud.isVisible()).toBe(false)
      for (let tick = 0; tick < 3; tick++) {
        vi.advanceTimersByTime(300)
        syncHudBoundsToLeagueWindow()
        expect(hud.isVisible()).toBe(false)
      }
      expect(mocks.runtime.manuallyHiddenHud).toBe(true)
      expect(windowManager.toggleSpatialHud(true, false)).toBe(false)

      expect(windowManager.toggleSpatialHud(undefined, true)).toBe(true)
      expect(hud.isVisible()).toBe(true)
      expect(mocks.runtime.manuallyHiddenHud).toBe(false)
    }
  )

  it('reopens an invisible combat peek on the next shortcut even with stale active state', () => {
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: [],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 1000,
      isDead: false,
      isAugmentMilestone: false,
      currentItemIds: [],
      gameTimeSec: 100
    }
    mocks.runtime.currentPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      autoHideWhenUnfocused: false,
      autoHideDuringCombat: true,
      releaseMainOnMatch: false
    }
    mocks.runtime.gameState = {
      ...mocks.runtime.gameState,
      connectionMode: 'live-in-game',
      modeSupport: mayhemMode,
      isDead: false,
      candidateAugmentIds: [],
      cardSlots: []
    }
    windowManager.toggleSpatialHud(undefined, true)
    const hud = mocks.browserWindows.at(-1)!
    hud.emit('ready-to-show')
    hud.hide()
    expect(mocks.runtime.manualCombatPeekActive).toBe(true)

    expect(windowManager.toggleSpatialHud(undefined, true)).toBe(true)
    expect(hud.isVisible()).toBe(true)
    expect(mocks.runtime.manuallyHiddenHud).toBe(false)
  })

  it.each([undefined, false] as const)(
    'handles %s on an unready combat peek without suppressing the next offer',
    (forceShow) => {
      const liveMode = { ...mayhemMode }
      mocks.runtime.latestLive = {
        inGame: true,
        modeSupport: liveMode,
        myHeroId: '22',
        allyHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 3,
        currentGold: 1000,
        isDead: false,
        isAugmentMilestone: false,
        currentItemIds: [],
        gameTimeSec: 100
      }
      mocks.runtime.currentPrefs = {
        ...DEFAULT_USER_PREFERENCES,
        autoHideWhenUnfocused: false,
        autoHideDuringCombat: true,
        releaseMainOnMatch: false
      }
      mocks.runtime.manuallyHiddenHud = true
      mocks.runtime.gameState = {
        ...mocks.runtime.gameState,
        connectionMode: 'live-in-game',
        modeSupport: liveMode,
        isDead: false,
        candidateAugmentIds: [],
        cardSlots: []
      }

      expect(windowManager.toggleSpatialHud(undefined, true)).toBe(true)
      const hud = mocks.browserWindows.at(-1)!
      expect(mocks.runtime.manualCombatPeekActive).toBe(true)
      expect(hud.showInactive).not.toHaveBeenCalled()

      const shouldShow = forceShow !== false
      expect(windowManager.toggleSpatialHud(forceShow, true)).toBe(shouldShow)
      expect(mocks.runtime.manualCombatPeekActive).toBe(shouldShow)
      expect(mocks.runtime.manuallyHiddenHud).toBe(false)
      hud.emit('ready-to-show')
      expect(hud.showInactive).toHaveBeenCalledTimes(shouldShow ? 1 : 0)
      expect(hud.isVisible()).toBe(shouldShow)

      mocks.runtime.gameState = { ...mocks.runtime.gameState, candidateAugmentIds: ['1048'] }
      expect(windowManager.toggleSpatialHud(true, false)).toBe(true)
      expect(hud.isVisible()).toBe(true)
    }
  )

  it.each([undefined, false] as const)(
    'honors user hiding an active augment offer with %s',
    (forceShow) => {
      mocks.runtime.latestLive = {
        inGame: true,
        modeSupport: { ...mayhemMode },
        myHeroId: '22',
        allyHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 3,
        currentGold: 1000,
        isDead: false,
        isAugmentMilestone: false,
        currentItemIds: [],
        gameTimeSec: 100
      }
      mocks.runtime.currentPrefs = {
        ...DEFAULT_USER_PREFERENCES,
        autoHideWhenUnfocused: false,
        autoHideDuringCombat: true,
        releaseMainOnMatch: false
      }
      mocks.runtime.manuallyHiddenHud = true
      mocks.runtime.gameState = {
        ...mocks.runtime.gameState,
        connectionMode: 'live-in-game',
        modeSupport: mayhemMode,
        isDead: false,
        candidateAugmentIds: [],
        cardSlots: []
      }
      windowManager.toggleSpatialHud(undefined, true)
      const hud = mocks.browserWindows.at(-1)!
      hud.emit('ready-to-show')
      expect(hud.isVisible()).toBe(true)

      mocks.runtime.gameState = { ...mocks.runtime.gameState, candidateAugmentIds: ['1048'] }
      expect(windowManager.toggleSpatialHud(forceShow, true)).toBe(false)

      expect(mocks.runtime.manualCombatPeekActive).toBe(false)
      expect(mocks.runtime.manuallyHiddenHud).toBe(true)
      expect(hud.isVisible()).toBe(false)
    }
  )

  it.each(['death', 'offer'] as const)(
    'starts a complete manual peek when opening during %s',
    (revealReason) => {
      const isDead = revealReason === 'death'
      mocks.runtime.latestLive = {
        inGame: true,
        modeSupport: mayhemMode,
        myHeroId: '22',
        allyHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 7,
        currentGold: 1000,
        isDead,
        isAugmentMilestone: false,
        currentItemIds: [],
        gameTimeSec: 100
      }
      mocks.runtime.currentPrefs = {
        ...DEFAULT_USER_PREFERENCES,
        autoHideWhenUnfocused: false,
        autoHideDuringCombat: true,
        releaseMainOnMatch: false
      }
      mocks.runtime.gameState = {
        ...mocks.runtime.gameState,
        connectionMode: 'live-in-game',
        modeSupport: mayhemMode,
        isDead,
        candidateAugmentIds: isDead ? [] : ['1048'],
        cardSlots: []
      }
      mocks.runtime.manuallyHiddenHud = true

      expect(windowManager.toggleSpatialHud(undefined, true)).toBe(true)
      const hud = mocks.browserWindows.at(-1)!
      hud.emit('ready-to-show')

      expect(hud.isVisible()).toBe(true)
      expect(mocks.runtime.manualCombatPeekActive).toBe(true)
      expect(mocks.runtime.manualCombatPeekOpenedAt).toBe(Date.now())
      expect(mocks.runtime.manualCombatPeekUntil).toBe(Date.now() + 12_000)
      expect(mocks.runtime.manuallyHiddenHud).toBe(false)

      expect(windowManager.toggleSpatialHud(undefined, true)).toBe(false)
      expect(mocks.runtime.manuallyHiddenHud).toBe(true)
      expect(mocks.runtime.manualCombatPeekUntil).toBe(0)
    }
  )

  it('keeps a combat HUD hidden when its precreated renderer becomes ready', () => {
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: { ...mayhemMode },
      myHeroId: '22',
      allyHeroIds: [],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 1000,
      isDead: false,
      isAugmentMilestone: false,
      currentItemIds: [],
      gameTimeSec: 100
    }
    mocks.runtime.currentPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      autoHideWhenUnfocused: false,
      autoHideDuringCombat: true,
      releaseMainOnMatch: false
    }
    mocks.runtime.gameState = {
      ...mocks.runtime.gameState,
      connectionMode: 'live-in-game',
      modeSupport: mayhemMode,
      isDead: false,
      cardSlots: [],
      candidateAugmentIds: []
    }

    expect(windowManager.toggleSpatialHud(true, false)).toBe(true)
    const hud = mocks.browserWindows.at(-1)!
    hud.emit('ready-to-show')
    expect(hud.showInactive).not.toHaveBeenCalled()
    expect(hud.isVisible()).toBe(false)

    mocks.runtime.gameState = { ...mocks.runtime.gameState, isDead: true }
    syncHudBoundsToLeagueWindow()
    expect(hud.showInactive).toHaveBeenCalledOnce()
    expect(mocks.broadcast).toHaveBeenCalledWith({ forceHud: true })
  })

  it('reveals the HUD when the next champ-select follows a live match without a disconnected tick', () => {
    const firstChampSelect: LcuChampSelectSnapshot = {
      inChampSelect: true,
      gameId: '199',
      modeSupport: { ...mayhemMode, gameId: '199' },
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.latestLcu = firstChampSelect
    recomputeRealGameState()
    const hud = mocks.browserWindows.at(-1)!
    hud.emit('ready-to-show')
    expect(hud.isVisible()).toBe(true)

    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: { ...mayhemMode, gameId: '199' },
      myHeroId: '22',
      allyHeroIds: ['22'],
      enemyHeroIds: ['1', '2', '3'],
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      gameTimeSec: 30
    }
    mocks.runtime.currentPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      autoHideDuringCombat: true,
      releaseMainOnMatch: false
    }
    recomputeRealGameState()
    expect(hud.isVisible()).toBe(false)
    expect(mocks.runtime.wasInChampSelect).toBe(false)

    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: { ...mayhemMode, gameId: '200' },
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    recomputeRealGameState()

    expect(hud.isVisible()).toBe(true)
    expect(mocks.runtime.gameState.connectionMode).toBe('lcu-champ-select')
    expect(mocks.runtime.latestLive).toBeNull()
    expect(hud.showInactive).toHaveBeenCalledTimes(2)
    expect(mocks.runtime.gameState.targetWindowKind).toBe('client')
  })

  it('reveals the next champ-select when the previous live snapshot had no game id', () => {
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: { ...mayhemMode, gameId: null },
      myHeroId: '22',
      allyHeroIds: ['22', '1', '2', '3', '4'],
      enemyHeroIds: ['5', '6', '7', '8', '9'],
      enemyPlayers: [],
      currentLevel: 15,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      gameTimeSec: 1200
    }
    mocks.runtime.currentPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      autoHideDuringCombat: true,
      releaseMainOnMatch: false
    }
    mocks.runtime.wasLiveInGame = true
    mocks.runtime.liveGameId = null
    mocks.runtime.gameState = {
      ...mocks.runtime.gameState,
      connectionMode: 'live-in-game',
      modeSupport: { ...mayhemMode, gameId: null }
    }
    mocks.runtime.midGameRecovery = { ...mocks.runtime.midGameRecovery!, lastLevel: 15 }
    mocks.runtime.pickTracker = createPickTracker()
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '201',
      modeSupport: { ...mayhemMode, gameId: '201' },
      myHeroId: '22',
      allyHeroIds: ['22', '11', '12', '13', '14'],
      benchHeroIds: ['14']
    }

    recomputeRealGameState()

    const hud = mocks.browserWindows.at(-1)!
    hud.emit('ready-to-show')
    expect(mocks.runtime.gameState.connectionMode).toBe('lcu-champ-select')
    expect(mocks.runtime.latestLive).toBeNull()
    expect(mocks.runtime.gameState.benchHeroIds).toEqual(['14'])
    expect(mocks.runtime.gameState.targetWindowKind).toBe('client')
    expect(hud.isVisible()).toBe(true)
  })

  it('keeps the active live match when a stale champ-select snapshot has the same game id', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: { ...mayhemMode, gameId: '200' },
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: { ...mayhemMode, gameId: '200' },
      myHeroId: '22',
      allyHeroIds: ['22'],
      enemyHeroIds: ['1', '2', '3'],
      enemyPlayers: [],
      currentLevel: 7,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      gameTimeSec: 300
    }
    recomputeRealGameState()
    expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
  })

  it('reveals a new champ-select roster when its game id is unavailable', () => {
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: { ...mayhemMode, gameId: '199' },
      myHeroId: '22',
      allyHeroIds: ['22', '1', '2', '3', '4'],
      enemyHeroIds: ['5', '6', '7', '8', '9'],
      enemyPlayers: [],
      currentLevel: 15,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      gameTimeSec: 1200
    }
    recomputeRealGameState()
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: null,
      modeSupport: { ...mayhemMode, gameId: null },
      myHeroId: '22',
      allyHeroIds: ['22', '11', '12', '13', '14'],
      benchHeroIds: ['15']
    }

    recomputeRealGameState()

    const hud = mocks.browserWindows.at(-1)!
    hud.emit('ready-to-show')
    expect(mocks.runtime.gameState.connectionMode).toBe('lcu-champ-select')
    expect(mocks.runtime.latestLive).toBeNull()
    expect(mocks.runtime.gameState.targetWindowKind).toBe('client')
    expect(mocks.runtime.gameState.benchHeroIds).toEqual(['15'])
    expect(hud.isVisible()).toBe(true)
  })

  it.each([null, '200'])(
    'keeps an active live match with a stale same-roster champ-select and live id %s',
    (liveGameId) => {
      mocks.runtime.latestLcu = {
        inChampSelect: true,
        gameId: null,
        modeSupport: { ...mayhemMode, gameId: null },
        myHeroId: '22',
        allyHeroIds: ['22', '1', '2', '3', '4'],
        benchHeroIds: []
      }
      mocks.runtime.latestLive = {
        inGame: true,
        modeSupport: { ...mayhemMode, gameId: liveGameId },
        myHeroId: '22',
        allyHeroIds: ['22', '1', '2', '3', '4'],
        enemyHeroIds: ['5', '6', '7', '8', '9'],
        enemyPlayers: [],
        currentLevel: 7,
        currentGold: 1400,
        isDead: false,
        isAugmentMilestone: true,
        currentItemIds: [],
        gameTimeSec: 300
      }
      recomputeRealGameState()
      expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
    }
  )

  it('uses the remembered live game id when a mode probe temporarily omits it', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: ['22'],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 7,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      gameTimeSec: 300
    }
    recomputeRealGameState()
    mocks.runtime.latestLive = {
      ...mocks.runtime.latestLive,
      modeSupport: { ...mayhemMode, gameId: null }
    }
    recomputeRealGameState()
    expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
    expect(mocks.runtime.liveGameId).toBe('200')
  })

  it('enters live play without a game id while the preceding champ-select snapshot is still present', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: ['22', '1', '2', '3', '4'],
      benchHeroIds: []
    }
    recomputeRealGameState()
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: { ...mayhemMode, gameId: null },
      myHeroId: '22',
      allyHeroIds: ['22', '1', '2', '3', '4'],
      enemyHeroIds: ['5', '6', '7', '8', '9'],
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      gameTimeSec: 30
    }

    recomputeRealGameState()
    recomputeRealGameState()

    expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
    expect(mocks.runtime.latestLive).not.toBeNull()
    expect(mocks.runtime.liveGameId).toBe('200')
    expect(mocks.runtime.gameState.targetWindowKind).toBe('game')
  })

  it('respects a manual hide that occurs while the recreated HUD is loading', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: [],
      benchHeroIds: []
    }
    mocks.runtime.gameState = {
      ...mocks.runtime.gameState,
      connectionMode: 'lcu-champ-select',
      modeSupport: mayhemMode
    }
    windowManager.toggleSpatialHud(true, false)
    const hud = mocks.browserWindows.at(-1)!
    windowManager.toggleSpatialHud(false, true)
    hud.emit('ready-to-show')
    expect(mocks.runtime.hudWindowReady).toBe(true)
    expect(hud.showInactive).not.toHaveBeenCalled()
    expect(mocks.runtime.manuallyHiddenHud).toBe(true)
  })

  it('hibernates disconnected HUDs after 120 seconds and clears readiness on close', async () => {
    const resetVisibility = vi.spyOn(hudBoundsSync, 'resetHudVisibility')
    const hud = new mocks.BrowserWindowMock({ show: true })
    hud.visible = true
    mocks.runtime.hudWindow = hud as unknown as typeof mocks.runtime.hudWindow
    mocks.runtime.hudWindowReady = true

    windowManager.scheduleIdleHudHibernation()
    await vi.advanceTimersByTimeAsync(119_999)
    expect(hud.destroy).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(hud.destroy).toHaveBeenCalledOnce()
    expect(mocks.runtime.hudWindow).toBeNull()
    expect(mocks.runtime.hudWindowReady).toBe(false)
    expect(mocks.resetInteractiveState).toHaveBeenCalledOnce()
    expect(resetVisibility).toHaveBeenCalledOnce()
  })

  it('recreates a ready HUD for each of three champ-select sessions after the first idle hibernation', async () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '199',
      modeSupport: { ...mayhemMode, gameId: '199' },
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    recomputeRealGameState()
    const firstHud = mocks.browserWindows.at(-1)!
    firstHud.emit('ready-to-show')
    expect(firstHud.isVisible()).toBe(true)
    mocks.runtime.latestLcu = null
    recomputeRealGameState()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(firstHud.destroy).toHaveBeenCalledOnce()
    expect(mocks.runtime.hudWindow).toBeNull()

    for (const matchNumber of [2, 3, 4]) {
      const snapshot: LcuChampSelectSnapshot = {
        inChampSelect: true,
        gameId: String(198 + matchNumber),
        modeSupport: { ...mayhemMode, gameId: String(198 + matchNumber) },
        myHeroId: '22',
        allyHeroIds: ['22'],
        benchHeroIds: []
      }
      mocks.runtime.latestLcu = snapshot
      recomputeRealGameState()
      const hud = mocks.browserWindows.at(-1)!
      expect(mocks.runtime.hudWindowReady, `match ${matchNumber} starts unready`).toBe(false)
      syncHudBoundsToLeagueWindow(true)
      expect(hud.showInactive, `match ${matchNumber} waits for rendering`).not.toHaveBeenCalled()
      if (matchNumber === 4) {
        hud.emitLoad('did-finish-load')
        hud.emit('ready-to-show')
      } else {
        hud.emit('ready-to-show')
        hud.emitLoad('did-finish-load')
      }
      expect(mocks.runtime.hudWindowReady, `match ${matchNumber} becomes ready`).toBe(true)
      expect(hud.showInactive, `match ${matchNumber} shows after readiness`).toHaveBeenCalledOnce()
      if (matchNumber < 4) {
        const resetVisibility = vi.spyOn(hudBoundsSync, 'resetHudVisibility')
        hud.destroy()
        expect(resetVisibility).toHaveBeenCalled()
        expect(mocks.runtime.hudWindowReady).toBe(false)
        mocks.runtime.latestLcu = null
        recomputeRealGameState()
      }
    }
  })

  it('does not call showInactive from bounds sync before the BrowserWindow is ready', () => {
    const hud = new mocks.BrowserWindowMock({ show: false })
    mocks.runtime.hudWindow = hud as unknown as typeof mocks.runtime.hudWindow
    mocks.runtime.hudWindowReady = false
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: [],
      benchHeroIds: []
    }
    mocks.runtime.gameState = {
      ...mocks.runtime.gameState,
      connectionMode: 'lcu-champ-select',
      modeSupport: mayhemMode
    }

    syncHudBoundsToLeagueWindow(true)

    expect(mocks.trackedApi.GetWindowThreadProcessId).toHaveBeenCalled()
    expect(hud.showInactive).not.toHaveBeenCalled()
  })

  it('broadcasts champ-select state before toggling and attaching the HUD', () => {
    const order: string[] = []
    mocks.broadcast.mockImplementation(() => {
      order.push(`broadcast:${mocks.runtime.gameState.connectionMode}`)
    })
    const toggle = vi.spyOn(windowManager, 'toggleSpatialHud').mockImplementation(() => {
      order.push(`toggle:${mocks.runtime.gameState.connectionMode}`)
      return true
    })
    const sync = vi.spyOn(windowManager, 'syncHudBoundsToLeagueWindow').mockImplementation(() => {
      order.push(`sync:${mocks.runtime.gameState.connectionMode}`)
    })
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '200',
      modeSupport: mayhemMode,
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.wasInChampSelect = false

    recomputeRealGameState()

    expect(order).toEqual([
      'broadcast:lcu-champ-select',
      'toggle:lcu-champ-select',
      'sync:lcu-champ-select'
    ])
    toggle.mockRestore()
    sync.mockRestore()
  })

  it('keeps valid LCU credentials after a WebSocket error and immediately polls a ChampSelect push', async () => {
    const phase = 'ChampSelect'
    const session = { gameId: 200, localPlayerCellId: 1, myTeam: [{ cellId: 1, championId: 22 }] }
    const flow = { phase, gameData: { gameId: 200, queue: { id: 2400 }, isCustomGame: false } }
    const values: Record<string, unknown> = {
      '/lol-gameflow/v1/gameflow-phase': phase,
      '/lol-champ-select/v1/session': session,
      '/lol-gameflow/v1/session': flow,
      '/lol-lobby/v2/lobby': null
    }
    const pollPaths: string[] = []
    mocks.request.mockImplementation(
      (options: { path: string }, callback: (response: unknown) => void) => {
        pollPaths.push(options.path)
        const responseEvents = new Map<string, Array<(...args: unknown[]) => void>>()
        const response = {
          statusCode: 200,
          resume: vi.fn(),
          on: (event: string, handler: (...args: unknown[]) => void) => {
            const handlers = responseEvents.get(event) ?? []
            handlers.push(handler)
            responseEvents.set(event, handlers)
            return response
          }
        }
        const requestEvents = new Map<string, Array<(...args: unknown[]) => void>>()
        const request = {
          on: (event: string, handler: (...args: unknown[]) => void) => {
            const handlers = requestEvents.get(event) ?? []
            handlers.push(handler)
            requestEvents.set(event, handlers)
            return request
          },
          destroy: vi.fn(),
          end: () => {
            callback(response)
            queueMicrotask(() => {
              for (const handler of responseEvents.get('data') ?? []) {
                handler(Buffer.from(JSON.stringify(values[options.path] ?? null)))
              }
              for (const handler of responseEvents.get('end') ?? []) handler()
            })
          }
        }
        return request
      }
    )
    const updates: Array<LcuChampSelectSnapshot | null> = []
    const watcher = new ReadOnlyLcuWatcher((snapshot) => updates.push(snapshot))
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    const initialPhasePolls = pollPaths.filter(
      (path) => path === '/lol-gameflow/v1/gameflow-phase'
    ).length

    mocks.sockets[0].emit('error', new Error('transient socket failure'))
    expect(mocks.invalidate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3500)
    expect(mocks.sockets).toHaveLength(2)
    expect(mocks.invalidate).not.toHaveBeenCalled()

    const beforePush = pollPaths.filter((path) => path === '/lol-gameflow/v1/gameflow-phase').length
    mocks.sockets[1].emit(
      'message',
      Buffer.from(
        JSON.stringify([
          8,
          '',
          {
            uri: '/lol-gameflow/v1/gameflow-phase',
            data: 'ChampSelect'
          }
        ])
      )
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(pollPaths.filter((path) => path === '/lol-gameflow/v1/gameflow-phase').length).toBe(
      beforePush + 1
    )
    expect(initialPhasePolls).toBeGreaterThan(0)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
    watcher.stop()
  })

  it('binds lobby evidence to session.gameId when flow.gameId diverges, avoiding redundant lobby polls and stale dodge carryover', async () => {
    const values: Record<string, unknown> = {
      '/lol-gameflow/v1/gameflow-phase': 'ReadyCheck',
      '/lol-champ-select/v1/session': null,
      '/lol-gameflow/v1/session': {
        phase: 'ReadyCheck',
        gameData: { gameId: 9001, queue: { id: 2400 }, isCustomGame: false }
      },
      '/lol-lobby/v2/lobby': { gameConfig: { queueId: 2400, isCustom: false } }
    }
    const pollPaths: string[] = []
    mocks.request.mockImplementation(
      (options: { path: string }, callback: (response: unknown) => void) => {
        pollPaths.push(options.path)
        const responseEvents = new Map<string, Array<(...args: unknown[]) => void>>()
        const response = {
          statusCode: 200,
          resume: vi.fn(),
          on: (event: string, handler: (...args: unknown[]) => void) => {
            const handlers = responseEvents.get(event) ?? []
            handlers.push(handler)
            responseEvents.set(event, handlers)
            return response
          }
        }
        const request = {
          on: () => request,
          destroy: vi.fn(),
          end: () => {
            callback(response)
            queueMicrotask(() => {
              for (const handler of responseEvents.get('data') ?? []) {
                handler(Buffer.from(JSON.stringify(values[options.path] ?? null)))
              }
              for (const handler of responseEvents.get('end') ?? []) handler()
            })
          }
        }
        return request
      }
    )

    const updates: Array<LcuChampSelectSnapshot | null> = []
    const watcher = new ReadOnlyLcuWatcher((snapshot) => updates.push(snapshot))
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(pollPaths.filter((path) => path === '/lol-lobby/v2/lobby')).toHaveLength(1)

    // Enter ChampSelect where flow.gameId (9001) !== session.gameId (7701) and live lobby GET transiently returns null.
    values['/lol-gameflow/v1/gameflow-phase'] = 'ChampSelect'
    values['/lol-champ-select/v1/session'] = {
      gameId: 7701,
      localPlayerCellId: 1,
      benchEnabled: true,
      benchChampions: [{ championId: 22 }],
      myTeam: [{ cellId: 1, championId: 1 }]
    }
    values['/lol-gameflow/v1/session'] = {
      phase: 'ChampSelect',
      gameData: { gameId: 9001, queue: { id: 2400 }, isCustomGame: false }
    }
    values['/lol-lobby/v2/lobby'] = null
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
    const lobbyPollsAfterEntry = pollPaths.filter((path) => path === '/lol-lobby/v2/lobby').length
    expect(lobbyPollsAfterEntry).toBe(1)

    // Subsequent poll in the same mismatched-gameId session reuses cached lobby evidence without another lobby GET.
    values['/lol-champ-select/v1/session'] = {
      gameId: 7701,
      localPlayerCellId: 1,
      benchEnabled: true,
      benchChampions: [{ championId: 22 }, { championId: 99 }],
      myTeam: [{ cellId: 1, championId: 1 }]
    }
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
    expect(pollPaths.filter((path) => path === '/lol-lobby/v2/lobby')).toHaveLength(
      lobbyPollsAfterEntry
    )

    // A dodge / new ChampSelect with a different session.gameId (7702) must NOT reuse 7701's lobby evidence.
    values['/lol-champ-select/v1/session'] = {
      gameId: 7702,
      localPlayerCellId: 1,
      benchEnabled: true,
      benchChampions: [{ championId: 22 }],
      myTeam: [{ cellId: 1, championId: 1 }]
    }
    values['/lol-lobby/v2/lobby'] = { gameConfig: { queueId: 450, isCustom: false } }
    await vi.advanceTimersByTimeAsync(3500)
    expect(pollPaths.filter((path) => path === '/lol-lobby/v2/lobby')).toHaveLength(
      lobbyPollsAfterEntry + 1
    )
    expect(updates.at(-1)?.modeSupport?.status).toBe('unknown')

    // Once gameflow also reflects the non-Mayhem queue, ChampSelect settles to unsupported.
    values['/lol-gameflow/v1/session'] = {
      phase: 'ChampSelect',
      gameData: { gameId: 7702, queue: { id: 450 }, isCustomGame: false }
    }
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('unsupported')
    watcher.stop()
  })
})
