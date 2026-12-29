import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  focus: true,
  keyStates: [] as number[],
  point: { x: 0, y: 0 },
  tracked: {} as {
    physicalBounds: { x: number; y: number; width: number; height: number }
    isForeground: boolean
    kind: 'game'
  }
}))

vi.mock('electron', () => ({
  screen: {
    screenToDipRect: (_window: unknown, rect: unknown) => rect,
    getDisplayMatching: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } })
  }
}))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime }))
vi.mock('../src/main/game/windowTracker', () => ({
  getActiveLeagueWindow: () =>
    mocks.focus ? mocks.tracked : { ...mocks.tracked, isForeground: false },
  raiseWindowTopmostNoActivate: vi.fn()
}))
vi.mock('../src/main/game/win32Native', () => ({
  getWin32: () => ({
    GetAsyncKeyState: () => mocks.keyStates.shift() ?? 0,
    GetCursorPos: (point: { x: number; y: number }) => {
      point.x = mocks.point.x
      point.y = mocks.point.y
      return 1
    }
  }),
  getWin32InitError: () => null,
  isWin32NativeUnavailable: () => false
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/window/hudInteraction', () => ({
  startHudCursorHitTestLoop: vi.fn(),
  stopHudCursorHitTestLoop: vi.fn(),
  setHudDragActive: vi.fn(),
  isHudDragActive: () => false
}))

import { syncAugmentClickObserver } from '../src/main/game/augmentClickObserver'
import { resetHudVisibility, syncHudBoundsToLeagueWindow } from '../src/main/window/hudBoundsSync'

const bounds = { x: 100, y: 50, width: 1920, height: 1080 }
const card = {
  slotIndex: 0 as const,
  totalSlots: 4 as const,
  augmentId: '1048',
  xRatio: 0.18,
  yRatio: 0.4,
  cardWidthRatio: 0.16
}
const hud = {
  isDestroyed: vi.fn(() => false),
  isVisible: vi.fn(() => true),
  getBounds: vi.fn(() => bounds),
  setBounds: vi.fn(),
  getNativeWindowHandle: () => Buffer.from([1]),
  setAlwaysOnTop: vi.fn(),
  moveTop: vi.fn(),
  showInactive: vi.fn(),
  hide: vi.fn()
}

describe('foreground return resumes passive augment click observation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    resetHudVisibility()
    mocks.focus = true
    mocks.keyStates = []
    mocks.point = { x: bounds.x + 0.18 * bounds.width, y: bounds.y + 0.4 * bounds.height }
    mocks.tracked = { physicalBounds: bounds, isForeground: true, kind: 'game' }
    Object.assign(mocks.runtime, {
      simulatorActive: false,
      manuallyHiddenHud: false,
      userPinnedHudWhileDisconnected: false,
      hudWindow: hud,
      currentPrefs: { autoHideWhenUnfocused: true },
      latestLive: { inGame: true, modeSupport: { status: 'supported' } },
      latestLcu: null,
      gameState: { cardSlots: [card], offerTotalSlots: 4 },
      lastTrackedPhysicalBounds: undefined,
      pickTracker: { offerId: 'offer', lastRerollClickAt: 0, click: undefined }
    })
  })

  afterEach(() => {
    mocks.runtime.gameState.cardSlots = []
    syncAugmentClickObserver()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('stops on focus loss, restarts on foreground transition, then captures a card click', async () => {
    syncHudBoundsToLeagueWindow()
    await vi.advanceTimersByTimeAsync(25)

    mocks.focus = false
    mocks.tracked.isForeground = false
    mocks.keyStates = [0x8000]
    await vi.advanceTimersByTimeAsync(25)
    expect(mocks.runtime.pickTracker.click).toBeUndefined()
    syncHudBoundsToLeagueWindow()

    mocks.focus = true
    mocks.tracked.isForeground = true
    syncHudBoundsToLeagueWindow()
    mocks.keyStates = [0, 0x8001]
    await vi.advanceTimersByTimeAsync(50)

    expect(mocks.runtime.pickTracker.click).toMatchObject({ augmentId: '1048' })
  })
})
