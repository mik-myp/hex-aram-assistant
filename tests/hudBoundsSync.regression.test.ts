import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  tracked: vi.fn(), raise: vi.fn(), hitSync: vi.fn(), start: vi.fn(), stop: vi.fn()
}))
vi.mock('electron', () => ({ screen: {
  screenToDipRect: (_win: unknown, rect: unknown) => rect,
  getDisplayMatching: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } })
} }))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime }))
vi.mock('../src/main/game/windowTracker', () => ({ getActiveLeagueWindow: mocks.tracked, raiseWindowTopmostNoActivate: mocks.raise }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/window/hudInteraction', () => ({
  syncHudInteractiveFromCursor: mocks.hitSync, startHudCursorHitTestLoop: mocks.start, stopHudCursorHitTestLoop: mocks.stop
}))
import { syncHudBoundsToLeagueWindow } from '../src/main/window/hudBoundsSync'

const bounds = { x: 100, y: 80, width: 1280, height: 720 }
function windowFixture() {
  const win = {
    isDestroyed: vi.fn(() => false), isVisible: vi.fn(() => true),
    getBounds: vi.fn(() => bounds), setBounds: vi.fn(),
    getNativeWindowHandle: () => Buffer.from([1]), setAlwaysOnTop: vi.fn(), moveTop: vi.fn(),
    showInactive: vi.fn(() => { win.isVisible.mockReturnValue(true) }),
    hide: vi.fn(() => { win.isVisible.mockReturnValue(false) })
  }
  return win
}
let win: ReturnType<typeof windowFixture>
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks()
  win = windowFixture()
  Object.assign(mocks.runtime, {
    hudWindow: win, simulatorActive: false, manuallyHiddenHud: false,
    currentPrefs: { autoHideWhenUnfocused: true }, latestLive: { inGame: true },
    gameState: { cardSlots: ['urgent'] }
  })
  mocks.tracked.mockReturnValue(null)
  syncHudBoundsToLeagueWindow()
  win.isVisible.mockReturnValue(true)
  mocks.tracked.mockReturnValue({ physicalBounds: bounds, isForeground: true, kind: 'game' })
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('WIN-P0-1 HUD topmost maintenance', () => {
  it('raises fully on foreground transition, then uses one lightweight call per 6s with urgent cards', () => {
    syncHudBoundsToLeagueWindow()
    expect(win.moveTop).toHaveBeenCalledTimes(1)
    expect(win.setAlwaysOnTop).toHaveBeenCalledTimes(1)
    expect(mocks.raise).toHaveBeenCalledTimes(1)
    for (let tick = 0; tick < 19; tick++) {
      vi.advanceTimersByTime(300)
      syncHudBoundsToLeagueWindow()
    }
    expect(mocks.raise).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(300)
    syncHudBoundsToLeagueWindow()
    expect(mocks.raise).toHaveBeenCalledTimes(2)
    expect(win.moveTop).toHaveBeenCalledTimes(1)
    expect(win.setAlwaysOnTop).toHaveBeenCalledTimes(1)
    expect(mocks.hitSync).not.toHaveBeenCalled()
    syncHudBoundsToLeagueWindow(true)
    expect(win.moveTop).toHaveBeenCalledTimes(2)
    win.getBounds.mockReturnValue({ ...bounds, x: 200 })
    syncHudBoundsToLeagueWindow()
    expect(win.setBounds).toHaveBeenCalledWith(bounds, false)
    expect(win.moveTop).toHaveBeenCalledTimes(3)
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
