import { afterEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ effect: null }))
vi.mock('react', () => ({
  useEffect: (effect) => {
    mocks.effect = effect
  }
}))
import { useHudHitRegions } from '../src/renderer/src/features/hud/useHudHitRegions'
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('observes only HUD interaction, capture masks and geometry attributes with paired cleanup', () => {
  const observe = vi.fn(),
    disconnect = vi.fn(),
    remove = vi.fn(),
    clear = vi.fn()
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe = observe
      disconnect = disconnect
    }
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      disconnect = disconnect
    }
  )
  vi.stubGlobal('document', {
    body: { style: {}, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    querySelectorAll: () => []
  })
  vi.stubGlobal('window', {
    innerWidth: 1920,
    innerHeight: 1080,
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: vi.fn(),
    setInterval: vi.fn(() => 2),
    clearInterval: clear,
    addEventListener: vi.fn(),
    removeEventListener: remove,
    hexbuddy: {
      setHudInteractiveRects: vi.fn(),
      setHudCaptureMaskRects: vi.fn(),
      setHudInteractive: vi.fn()
    }
  })
  useHudHitRegions(vi.fn())
  const cleanup = mocks.effect()
  expect(observe).toHaveBeenCalledExactlyOnceWith(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-hud-interactive', 'data-hud-capture-mask', 'style', 'class']
  })
  expect(window.setInterval).not.toHaveBeenCalled()
  expect(document.body.addEventListener).toHaveBeenCalledWith('transitionend', expect.any(Function))
  cleanup()
  expect(disconnect).toHaveBeenCalledTimes(2)
  expect(clear).not.toHaveBeenCalled()
  expect(document.body.removeEventListener).toHaveBeenCalledWith(
    'transitionend',
    expect.any(Function)
  )
  expect(remove).toHaveBeenCalledWith('resize', expect.any(Function))
})
