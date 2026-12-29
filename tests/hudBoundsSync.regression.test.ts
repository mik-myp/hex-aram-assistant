import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  broadcast: vi.fn(),
  tracked: vi.fn(),
  win32Unavailable: vi.fn(() => false),
  raise: vi.fn(),
  hitSync: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  clickObserver: vi.fn(),
  log: vi.fn()
}))
vi.mock('electron', () => ({
  screen: {
    screenToDipRect: (_win: unknown, rect: unknown) => rect,
    getDisplayMatching: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } })
  }
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/game/windowTracker', () => ({
  getActiveLeagueWindow: mocks.tracked,
  raiseWindowTopmostNoActivate: mocks.raise
}))
vi.mock('../src/main/game/win32Native', () => ({
  isWin32NativeUnavailable: mocks.win32Unavailable
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
vi.mock('../src/main/game/augmentClickObserver', () => ({
  syncAugmentClickObserver: mocks.clickObserver
}))
vi.mock('../src/main/window/hudInteraction', () => ({
  syncHudInteractiveFromCursor: mocks.hitSync,
  startHudCursorHitTestLoop: mocks.start,
  stopHudCursorHitTestLoop: mocks.stop,
  setHudDragActive: vi.fn(),
  isHudDragActive: () => false
}))
import {
  isLeagueCurrentlyForeground,
  syncHudBoundsToLeagueWindow,
  resetHudVisibility,
  registerHudRecreation
} from '../src/main/window/hudBoundsSync'
import { broadcastGameState } from '../src/main/state/runtimeStore'
import { perfTelemetry } from '../src/main/logger/perfTelemetry'

const bounds = { x: 100, y: 80, width: 1280, height: 720 }
function windowFixture() {
  const win = {
    isDestroyed: vi.fn(() => false),
    isVisible: vi.fn(() => true),
    getBounds: vi.fn(() => bounds),
    setBounds: vi.fn(),
    getNativeWindowHandle: () => Buffer.from([1]),
    setAlwaysOnTop: vi.fn(),
    moveTop: vi.fn(),
    showInactive: vi.fn(() => {
      win.isVisible.mockReturnValue(true)
    }),
    hide: vi.fn(() => {
      win.isVisible.mockReturnValue(false)
    })
  }
  return win
}
let win: ReturnType<typeof windowFixture>
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks()
  resetHudVisibility()
  registerHudRecreation(vi.fn())
  win = windowFixture()
  Object.assign(mocks.runtime, {
    hudWindow: win,
    simulatorActive: false,
    manuallyHiddenHud: false,
    userPinnedHudWhileDisconnected: false,
    manualChampSelectHudReveal: false,
    latestLcu: null,
    lastTrackedDipBounds: undefined,
    lastTrackedPhysicalBounds: undefined,
    manualCombatPeekActive: false,
    manualCombatPeekOpenedAt: 0,
    manualCombatPeekUntil: 0,
    manualCombatPeekInteractionActive: false,
    lastRespawnedAt: 0,
    hudInteractiveHovered: false,
    currentPrefs: { autoHideWhenUnfocused: true, autoHideDuringCombat: false, hudScale: 1 },
    latestLive: { inGame: true, modeSupport: { status: 'supported' } },
    hudLocalCaptureMaskRects: [],
    hudShoppingDrawerOpen: false,
    gameState: makeGameState({ connectionMode: 'live-in-game', candidateAugmentIds: ['urgent'] })
  })
  mocks.tracked.mockReturnValue(null)
  syncHudBoundsToLeagueWindow()
  win.isVisible.mockReturnValue(true)
  mocks.tracked.mockReturnValue({ physicalBounds: bounds, isForeground: true, kind: 'game' })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('WIN-P0-1 HUD topmost maintenance', () => {
  it('raises only on foreground, explicit force and bounds events, never a timed keepalive', () => {
    syncHudBoundsToLeagueWindow()
    expect(win.moveTop).toHaveBeenCalledTimes(1)
    expect(win.setAlwaysOnTop).toHaveBeenCalledTimes(1)
    expect(mocks.raise).toHaveBeenCalledTimes(1)
    for (let tick = 0; tick < 4; tick++) {
      vi.advanceTimersByTime(300)
      syncHudBoundsToLeagueWindow()
    }
    expect(mocks.raise).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(300)
    syncHudBoundsToLeagueWindow()
    expect(mocks.raise).toHaveBeenCalledTimes(1)
    expect(win.moveTop).toHaveBeenCalledTimes(1)
    expect(win.setAlwaysOnTop).toHaveBeenCalledTimes(1)
    expect(mocks.hitSync).not.toHaveBeenCalled()
    syncHudBoundsToLeagueWindow(true)
    expect(win.moveTop).toHaveBeenCalledTimes(2)
    win.getBounds.mockReturnValue({ ...bounds, x: 200 })
    syncHudBoundsToLeagueWindow()
    expect(win.setBounds).toHaveBeenCalledWith(bounds, false)
    expect(win.moveTop).toHaveBeenCalledTimes(3)
    // Fractional Windows DPI (125%/150%/175%) ±1 DIP rounding must not trigger repeated setBounds/topmost loops.
    win.getBounds.mockReturnValue({ ...bounds, width: bounds.width - 1, height: bounds.height + 1 })
    syncHudBoundsToLeagueWindow()
    expect(win.setBounds).toHaveBeenCalledTimes(1)
    expect(win.moveTop).toHaveBeenCalledTimes(3)
    expect(mocks.raise).toHaveBeenCalledTimes(3)
  })
  it('raises once when revealing a previously hidden window and stays hidden while unfocused', () => {
    win.isVisible.mockReturnValue(false)
    syncHudBoundsToLeagueWindow()
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.moveTop).toHaveBeenCalledTimes(1)
    mocks.tracked.mockReturnValue({ physicalBounds: bounds, isForeground: false, kind: 'game' })
    syncHudBoundsToLeagueWindow()
    vi.advanceTimersByTime(10_000)
    syncHudBoundsToLeagueWindow()
    expect(win.moveTop).toHaveBeenCalledTimes(1)
    expect(mocks.raise).toHaveBeenCalledTimes(1)
  })
})

describe('HUD recreation and bounds retention on Windows', () => {
  it('records why a selection window remains hidden even when mode support is known', () => {
    mocks.runtime.latestLive = null
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: null,
        ruleset: 'unverified',
        reason: ''
      },
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: ['14']
    }
    mocks.runtime.gameState = makeGameState({ connectionMode: 'lcu-champ-select' })
    win.isVisible.mockReturnValue(false)
    mocks.tracked.mockReturnValue({ physicalBounds: bounds, isForeground: false, kind: 'client' })
    mocks.log.mockClear()
    syncHudBoundsToLeagueWindow()
    const selectionLogs = () => mocks.log.mock.calls.filter((call) => call[0] === 'HUD-CHAMP')
    expect(selectionLogs()).toHaveLength(1)
    expect(selectionLogs()[0][1]).toContain('visibility mode=supported')
    expect(selectionLogs()[0][1]).toContain('window=client foreground=false')
    expect(selectionLogs()[0][1]).toContain('target=1280x720')
    for (let tick = 0; tick < 10; tick++) {
      vi.advanceTimersByTime(300)
      syncHudBoundsToLeagueWindow()
    }
    expect(selectionLogs().length).toBeLessThanOrEqual(2)
    vi.advanceTimersByTime(15_000)
    syncHudBoundsToLeagueWindow()
    expect(selectionLogs().length).toBeGreaterThan(1)
  })

  it('shows the champ-select HUD when a stale live snapshot belongs to another game', () => {
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: {
        status: 'unsupported',
        queueId: 420,
        gameId: 'old-game',
        ruleset: 'unverified',
        reason: ''
      },
      myHeroId: null,
      allyHeroIds: [],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 0,
      isDead: false,
      isAugmentMilestone: false,
      currentItemIds: [],
      gameTimeSec: 0
    }
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: 'new-game',
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: 'new-game',
        ruleset: 'unverified',
        reason: ''
      },
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'lcu-champ-select',
      modeSupport: mocks.runtime.latestLcu.modeSupport
    })
    win.isVisible.mockReturnValue(false)

    syncHudBoundsToLeagueWindow()

    expect(mocks.tracked).toHaveBeenLastCalledWith('client')
    expect(win.showInactive).toHaveBeenCalledOnce()
    expect(mocks.broadcast).toHaveBeenCalledWith({ forceHud: true })
  })

  it('keeps physical and DIP game bounds fresh while hiding the combat HUD', () => {
    mocks.runtime.currentPrefs.autoHideDuringCombat = true
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game' })
    mocks.runtime.lastTrackedPhysicalBounds = undefined
    mocks.runtime.lastTrackedDipBounds = undefined
    syncHudBoundsToLeagueWindow()
    expect(win.hide).toHaveBeenCalledOnce()
    expect(mocks.runtime.lastTrackedPhysicalBounds).toEqual(bounds)
    expect(mocks.runtime.lastTrackedDipBounds).toEqual(bounds)
    expect(win.setBounds).not.toHaveBeenCalled()
    expect(win.showInactive).not.toHaveBeenCalled()
    expect(mocks.raise).not.toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
    expect(win.isVisible()).toBe(false)
  })
  it.each(['offer', 'death', 'drawer', 'peek'] as const)(
    'reveals and forces a current state broadcast when %s becomes active',
    (signal) => {
      mocks.runtime.currentPrefs.autoHideDuringCombat = true
      mocks.broadcast.mockClear()
      mocks.runtime.gameState =
        signal === 'death'
          ? makeGameState({ connectionMode: 'live-in-game' })
          : signal === 'offer'
            ? makeGameState({ connectionMode: 'live-in-game', candidateAugmentIds: ['1048'] })
            : makeGameState({ connectionMode: 'live-in-game' })
      mocks.runtime.gameState.pendingAugmentConfirmation = undefined
      mocks.runtime.latestLive!.isDead = signal === 'death'
      mocks.runtime.hudShoppingDrawerOpen = signal === 'drawer'
      mocks.runtime.manualCombatPeekActive = signal === 'peek'
      mocks.runtime.manualCombatPeekOpenedAt = signal === 'peek' ? Date.now() : 0
      mocks.runtime.manualCombatPeekUntil = signal === 'peek' ? Date.now() + 12_000 : 0
      win.isVisible.mockReturnValue(false)
      syncHudBoundsToLeagueWindow()
      expect(win.showInactive).toHaveBeenCalledOnce()
      expect(mocks.broadcast).toHaveBeenCalledWith({ forceHud: true })
      expect(mocks.broadcast).toHaveBeenCalledOnce()
    }
  )
  it('updates physical and DIP bounds after the game window moves while combat HUD remains hidden', () => {
    mocks.runtime.currentPrefs.autoHideDuringCombat = true
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game' })
    const moved = { ...bounds, x: 400 }
    mocks.tracked.mockReturnValue({ physicalBounds: moved, isForeground: true, kind: 'game' })
    mocks.runtime.hudWindow = win as unknown as typeof mocks.runtime.hudWindow
    win.isVisible.mockReturnValue(true)
    syncHudBoundsToLeagueWindow()
    win.isVisible.mockReturnValue(false)
    win.hide.mockClear()
    syncHudBoundsToLeagueWindow()
    expect(win.hide).not.toHaveBeenCalled()
    expect(win.isVisible()).toBe(false)
    expect(mocks.runtime.lastTrackedPhysicalBounds).toEqual(moved)
    expect(mocks.runtime.lastTrackedDipBounds).toEqual(moved)
  })
  it('reveals during the seven-second respawn grace and hides once the boundary is reached', () => {
    mocks.runtime.currentPrefs.autoHideDuringCombat = true
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game' })
    mocks.runtime.lastRespawnedAt = Date.now() - 6999
    win.isVisible.mockReturnValue(false)

    syncHudBoundsToLeagueWindow()

    expect(win.showInactive).toHaveBeenCalledOnce()
    mocks.runtime.lastRespawnedAt = Date.now() - 7000
    win.isVisible.mockReturnValue(true)
    syncHudBoundsToLeagueWindow()

    expect(win.hide).toHaveBeenCalledOnce()
  })
  it.each(['hover', 'drawer'] as const)(
    'preserves the original twelve-second deadline after an early %s interaction',
    (interaction) => {
      mocks.runtime.currentPrefs.autoHideDuringCombat = true
      mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game' })
      mocks.runtime.manualCombatPeekActive = true
      mocks.runtime.manualCombatPeekOpenedAt = Date.now()
      const initialDeadline = Date.now() + 12_000
      mocks.runtime.manualCombatPeekUntil = initialDeadline
      win.isVisible.mockReturnValue(true)
      vi.advanceTimersByTime(1000)
      mocks.runtime.hudInteractiveHovered = interaction === 'hover'
      mocks.runtime.hudShoppingDrawerOpen = interaction === 'drawer'

      syncHudBoundsToLeagueWindow()

      expect(mocks.runtime.manualCombatPeekUntil).toBe(initialDeadline)
      mocks.runtime.hudInteractiveHovered = false
      mocks.runtime.hudShoppingDrawerOpen = false
      vi.advanceTimersByTime(1000)
      syncHudBoundsToLeagueWindow()
      expect(mocks.runtime.manualCombatPeekUntil).toBe(initialDeadline)
      expect(win.hide).not.toHaveBeenCalled()
      vi.advanceTimersByTime(10_000)
      syncHudBoundsToLeagueWindow()
      expect(win.hide).toHaveBeenCalledOnce()
    }
  )
  it.each(['hover', 'drawer'] as const)(
    'extends an expired manual peek through %s interaction and for three seconds after exit',
    (interaction) => {
      mocks.runtime.currentPrefs.autoHideDuringCombat = true
      mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game' })
      mocks.runtime.manualCombatPeekActive = true
      mocks.runtime.manualCombatPeekOpenedAt = Date.now() - 10_000
      mocks.runtime.manualCombatPeekUntil = Date.now() - 1
      mocks.runtime.hudInteractiveHovered = interaction === 'hover'
      mocks.runtime.hudShoppingDrawerOpen = interaction === 'drawer'
      win.isVisible.mockReturnValue(true)

      syncHudBoundsToLeagueWindow()

      expect(mocks.runtime.manualCombatPeekUntil).toBe(Date.now() + 3000)
      expect(win.hide).not.toHaveBeenCalled()
      mocks.runtime.hudInteractiveHovered = false
      mocks.runtime.hudShoppingDrawerOpen = false
      vi.advanceTimersByTime(1000)
      syncHudBoundsToLeagueWindow()
      expect(mocks.runtime.manualCombatPeekUntil).toBe(Date.now() + 3000)
      expect(win.hide).not.toHaveBeenCalled()
      vi.advanceTimersByTime(3000)
      syncHudBoundsToLeagueWindow()
      expect(mocks.runtime.manualCombatPeekActive).toBe(false)
      expect(mocks.runtime.manualCombatPeekUntil).toBe(0)
      expect(win.hide).toHaveBeenCalledOnce()
    }
  )
  it('clears a combat peek deadline when the three-tick unfocused rule hides the HUD', () => {
    mocks.runtime.currentPrefs.autoHideDuringCombat = true
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game' })
    mocks.runtime.manualCombatPeekActive = true
    mocks.runtime.manualCombatPeekOpenedAt = Date.now()
    mocks.runtime.manualCombatPeekUntil = Date.now() + 12_000
    mocks.runtime.manualCombatPeekInteractionActive = true
    mocks.runtime.hudInteractiveHovered = true
    mocks.tracked.mockReturnValue({ physicalBounds: bounds, isForeground: false, kind: 'game' })
    win.isVisible.mockReturnValue(true)

    syncHudBoundsToLeagueWindow()
    syncHudBoundsToLeagueWindow()
    syncHudBoundsToLeagueWindow()

    expect(mocks.runtime.manualCombatPeekActive).toBe(false)
    expect(mocks.runtime.manualCombatPeekOpenedAt).toBe(0)
    expect(mocks.runtime.manualCombatPeekUntil).toBe(0)
    expect(mocks.runtime.manualCombatPeekInteractionActive).toBe(false)
    expect(mocks.runtime.hudInteractiveHovered).toBe(false)
    expect(win.hide).toHaveBeenCalledOnce()
  })
  it('recreates a missing HUD on returning to the supported game', () => {
    const create = vi.fn(() => {
      mocks.runtime.hudWindow = win as unknown as typeof mocks.runtime.hudWindow
    })
    registerHudRecreation(create)
    mocks.runtime.hudWindow = null
    syncHudBoundsToLeagueWindow()
    expect(create).toHaveBeenCalledOnce()
  })
  it('does not clear OCR coordinates on one or two missing foreground ticks', () => {
    syncHudBoundsToLeagueWindow()
    mocks.tracked.mockReturnValue(null)
    syncHudBoundsToLeagueWindow()
    syncHudBoundsToLeagueWindow()
    expect(mocks.runtime.lastTrackedPhysicalBounds).toEqual(bounds)
    expect(win.hide).not.toHaveBeenCalled()
    syncHudBoundsToLeagueWindow()
    expect(win.hide).toHaveBeenCalledOnce()
    expect(mocks.runtime.lastTrackedPhysicalBounds).toBeUndefined()
  })
})

describe('Windows unknown-mode manual HUD confirmation', () => {
  function setMode(status: 'unknown' | 'unsupported') {
    mocks.runtime.latestLive!.modeSupport = {
      status,
      queueId: null,
      gameId: '123',
      ruleset: 'unverified',
      reason: ''
    }
  }
  it('keeps a manually shown HUD visible through 300ms ticks and maintains native topmost/bounds', () => {
    setMode('unknown')
    for (let tick = 0; tick < 6; tick++) {
      syncHudBoundsToLeagueWindow()
      vi.advanceTimersByTime(300)
    }
    expect(win.isVisible()).toBe(true)
    expect(win.hide).not.toHaveBeenCalled()
    expect(mocks.stop).not.toHaveBeenCalled()
    expect(mocks.runtime.lastTrackedPhysicalBounds).toEqual(bounds)
    expect(mocks.raise).toHaveBeenCalledOnce()
  })
  it.each(['hidden', 'missing'] as const)(
    'does not automatically show an unknown-mode %s HUD',
    (kind) => {
      setMode('unknown')
      const create = vi.fn()
      registerHudRecreation(create)
      win.isVisible.mockReturnValue(false)
      if (kind === 'missing') mocks.runtime.hudWindow = null
      syncHudBoundsToLeagueWindow()
      expect(create).not.toHaveBeenCalled()
      expect(win.showInactive).not.toHaveBeenCalled()
    }
  )
  it('allows explicit manual reveal in unknown mode so the confirmation bar remains accessible', () => {
    setMode('unknown')
    win.isVisible.mockReturnValue(false)
    syncHudBoundsToLeagueWindow(true, true)
    expect(win.showInactive).toHaveBeenCalledOnce()
    expect(win.hide).not.toHaveBeenCalled()
    expect(mocks.raise).toHaveBeenCalledTimes(1)
    expect(mocks.broadcast).toHaveBeenCalledWith({ forceHud: true })
  })
  it('keeps a manually recovered unknown-mode HUD admitted after the immediate reveal call', () => {
    setMode('unknown')
    mocks.runtime.manualChampSelectHudReveal = true
    win.isVisible.mockReturnValue(false)
    syncHudBoundsToLeagueWindow(true)
    win.isVisible.mockReturnValue(true)
    mocks.runtime.latestLive = null
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      modeSupport: {
        status: 'unknown',
        queueId: null,
        gameId: '123',
        ruleset: 'unverified',
        reason: ''
      },
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: []
    }
    syncHudBoundsToLeagueWindow()
    expect(win.hide).not.toHaveBeenCalled()
  })
  it('hides an unknown-mode HUD when manually hidden or after three unfocused ticks', () => {
    setMode('unknown')
    mocks.runtime.manuallyHiddenHud = true
    syncHudBoundsToLeagueWindow()
    expect(win.hide).toHaveBeenCalledOnce()
    mocks.runtime.manuallyHiddenHud = false
    win.isVisible.mockReturnValue(true)
    mocks.tracked.mockReturnValue({ physicalBounds: bounds, isForeground: false, kind: 'game' })
    for (let tick = 0; tick < 3; tick++) {
      syncHudBoundsToLeagueWindow()
      expect(win.hide).toHaveBeenCalledTimes(tick < 2 ? 1 : 2)
    }
    expect(win.hide).toHaveBeenCalledTimes(2)
    expect(mocks.stop).toHaveBeenCalledTimes(2)
  })
  it('continues automatic admission for an unknown result with an explicit manual confirmation', () => {
    setMode('unknown')
    mocks.runtime.gameState.modeSupport = {
      ...mocks.runtime.latestLive!.modeSupport!,
      status: 'supported',
      manualConfirmed: true
    }
    win.isVisible.mockReturnValue(false)
    syncHudBoundsToLeagueWindow()
    expect(win.showInactive).toHaveBeenCalledOnce()
    expect(mocks.start).toHaveBeenCalledOnce()
  })
  it('forces unsupported HUDs hidden even with stale manual confirmation or disconnected pinning', () => {
    setMode('unsupported')
    mocks.runtime.gameState.modeSupport = {
      ...mocks.runtime.latestLive!.modeSupport!,
      status: 'supported',
      manualConfirmed: true
    }
    mocks.runtime.userPinnedHudWhileDisconnected = true
    syncHudBoundsToLeagueWindow()
    expect(win.hide).toHaveBeenCalledOnce()
    expect(mocks.stop).toHaveBeenCalledOnce()
    expect(win.showInactive).not.toHaveBeenCalled()
  })
  it('auto-hides dead/fountain HUD once augments and full build are complete, while still allowing manual shortcut peek', () => {
    mocks.runtime.currentPrefs.autoHideDuringCombat = false
    mocks.runtime.liveProgressionComplete = true
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', isDead: true })
    mocks.runtime.latestLive!.isDead = true
    win.isVisible.mockReturnValue(true)

    syncHudBoundsToLeagueWindow()

    expect(win.hide).toHaveBeenCalledOnce()
    expect(mocks.log).toHaveBeenCalledWith(
      'HUD',
      expect.stringContaining('reason=build-complete-auto-hide')
    )

    win.isVisible.mockReturnValue(false)
    mocks.runtime.manualCombatPeekActive = true
    mocks.runtime.manualCombatPeekOpenedAt = Date.now()
    mocks.runtime.manualCombatPeekUntil = Date.now() + 12_000

    syncHudBoundsToLeagueWindow(true, true)

    expect(win.showInactive).toHaveBeenCalledOnce()
    mocks.runtime.liveProgressionComplete = false
  })

  it('falls back to primary display bounds and foreground when Win32 native FFI (koffi) failed to initialize (Issue #22)', () => {
    mocks.tracked.mockReturnValue(null)
    mocks.win32Unavailable.mockReturnValue(true)
    mocks.runtime.currentPrefs.autoHideDuringCombat = false
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', isDead: true })
    mocks.runtime.latestLive!.isDead = true
    win.isVisible.mockReturnValue(false)

    expect(isLeagueCurrentlyForeground()).toBe(true)
    syncHudBoundsToLeagueWindow()

    expect(win.showInactive).toHaveBeenCalledOnce()
    expect(mocks.runtime.lastTrackedDipBounds).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(mocks.log).toHaveBeenCalledWith(
      'HUD',
      expect.stringContaining('degraded-bounds reason=win32-native-unavailable')
    )
    mocks.win32Unavailable.mockReturnValue(false)
  })
})
