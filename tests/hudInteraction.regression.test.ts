import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  runtime: { hudWindow: null as unknown, hudInteractiveHovered: false },
  cursor: vi.fn(() => ({ x: 0, y: 0 }))
}))
vi.mock('electron', () => ({ screen: { getCursorScreenPoint: mocks.cursor } }))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime }))
import {
  isHudDragActive,
  resetHudInteractiveState,
  setHudDragActive,
  setHudInteractiveRects,
  setHudRendererHover,
  startHudCursorHitTestLoop,
  stopHudCursorHitTestLoop,
  syncHudInteractiveFromCursor
} from '../src/main/window/hudInteraction'

function windowFixture() {
  return {
    isDestroyed: vi.fn(() => false),
    isVisible: vi.fn(() => true),
    getBounds: vi.fn(() => ({ x: 100, y: 50, width: 1280, height: 720 })),
    setIgnoreMouseEvents: vi.fn()
  }
}
let win: ReturnType<typeof windowFixture>
beforeEach(() => {
  vi.useFakeTimers()
  resetHudInteractiveState()
  vi.clearAllMocks()
  win = windowFixture()
  mocks.runtime.hudWindow = win
  mocks.cursor.mockReturnValue({ x: 0, y: 0 })
})
afterEach(() => {
  resetHudInteractiveState()
  vi.useRealTimers()
})

describe('WIN-P0-1 native HUD mouse passthrough', () => {
  it('uses no forwarding hook and applies native state only when the cursor crosses a boundary', () => {
    setHudInteractiveRects([{ x: 10, y: 10, width: 100, height: 32 }])
    expect(win.setIgnoreMouseEvents.mock.calls).toEqual([[true]])
    for (let i = 0; i < 50; i++) syncHudInteractiveFromCursor()
    startHudCursorHitTestLoop()
    expect(win.setIgnoreMouseEvents.mock.calls).toEqual([[true]])
    mocks.cursor.mockReturnValue({ x: 130, y: 70 })
    vi.advanceTimersByTime(65)
    expect(win.setIgnoreMouseEvents.mock.calls).toEqual([[true], [false]])
    setHudRendererHover(true)
    setHudRendererHover(false)
    vi.advanceTimersByTime(650)
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledTimes(2)
    mocks.cursor.mockReturnValue({ x: 900, y: 600 })
    vi.advanceTimersByTime(65)
    expect(win.setIgnoreMouseEvents.mock.calls).toEqual([[true], [false], [true]])
  })
  it('polls at 65ms only while visible with nonempty rectangles', () => {
    startHudCursorHitTestLoop()
    vi.advanceTimersByTime(650)
    expect(mocks.cursor).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    setHudInteractiveRects([{ x: 10, y: 10, width: 100, height: 32 }])
    mocks.cursor.mockClear()
    vi.advanceTimersByTime(64)
    expect(mocks.cursor).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(mocks.cursor).toHaveBeenCalledOnce()
    win.isVisible.mockReturnValue(false)
    mocks.cursor.mockClear()
    vi.advanceTimersByTime(650)
    expect(mocks.cursor).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('restores passthrough and stops polling when interactive regions disappear', () => {
    mocks.cursor.mockReturnValue({ x: 130, y: 70 })
    setHudInteractiveRects([{ x: 10, y: 10, width: 100, height: 32 }])
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
    setHudInteractiveRects([])
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    mocks.cursor.mockClear()
    vi.advanceTimersByTime(650)
    expect(mocks.cursor).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('deduplicates stop/start on the same window and initializes a replacement window', () => {
    setHudInteractiveRects([{ x: 10, y: 10, width: 100, height: 32 }])
    stopHudCursorHitTestLoop()
    startHudCursorHitTestLoop()
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledTimes(1)
    const replacement = windowFixture()
    mocks.runtime.hudWindow = replacement
    syncHudInteractiveFromCursor()
    expect(replacement.setIgnoreMouseEvents.mock.calls).toEqual([[true]])
  })
  it.each([true, false])(
    'clears hover on repeated stop calls with an active timer=%s',
    (hasTimer) => {
      if (hasTimer) {
        mocks.cursor.mockReturnValue({ x: 130, y: 70 })
        setHudInteractiveRects([{ x: 10, y: 10, width: 100, height: 32 }])
      } else {
        mocks.runtime.hudInteractiveHovered = true
      }
      expect(mocks.runtime.hudInteractiveHovered).toBe(true)
      expect(vi.getTimerCount()).toBe(hasTimer ? 1 : 0)

      stopHudCursorHitTestLoop()

      expect(mocks.runtime.hudInteractiveHovered).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
      mocks.runtime.hudInteractiveHovered = true

      stopHudCursorHitTestLoop()

      expect(mocks.runtime.hudInteractiveHovered).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    }
  )
  it('retries a failed native call rather than caching an unapplied state', () => {
    win.setIgnoreMouseEvents.mockImplementationOnce(() => {
      throw new Error('window teardown')
    })
    setHudInteractiveRects([{ x: 10, y: 10, width: 100, height: 32 }])
    syncHudInteractiveFromCursor()
    expect(win.setIgnoreMouseEvents.mock.calls).toEqual([[true], [true]])
  })

  it('keeps mouse events locked while a HUD drag is active and clears drag state on stop', () => {
    setHudInteractiveRects([{ x: 10, y: 10, width: 100, height: 32 }])
    mocks.cursor.mockReturnValue({ x: 0, y: 0 })
    setHudDragActive(true)
    expect(isHudDragActive()).toBe(true)
    expect(mocks.runtime.hudInteractiveHovered).toBe(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

    syncHudInteractiveFromCursor()
    expect(mocks.runtime.hudInteractiveHovered).toBe(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

    setHudDragActive(false)
    expect(isHudDragActive()).toBe(false)
    expect(mocks.runtime.hudInteractiveHovered).toBe(false)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

    setHudDragActive(true)
    stopHudCursorHitTestLoop()
    expect(isHudDragActive()).toBe(false)
    expect(mocks.runtime.hudInteractiveHovered).toBe(false)
  })

  it('retains more than 24 interactive HUD rects so ChampSelect footer buttons remain clickable with full bench', () => {
    const rects = Array.from({ length: 32 }, (_, idx) => ({
      x: 10 + (idx % 8) * 60,
      y: 10 + Math.floor(idx / 8) * 50,
      width: 48,
      height: 32
    }))
    setHudInteractiveRects(rects)
    mocks.cursor.mockReturnValue({ x: rects[31].x + 10, y: rects[31].y + 10 })
    syncHudInteractiveFromCursor()
    expect(mocks.runtime.hudInteractiveHovered).toBe(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
  })
})
