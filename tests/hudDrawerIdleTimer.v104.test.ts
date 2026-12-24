import type { EffectCallback } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeGameState } from './helpers/regressionFixtures'
const harness = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  index: 0,
  effect: null as EffectCallback | null
}))
vi.mock('react', () => ({
  useRef: (value: unknown) =>
    harness.refs[harness.index++] ?? (harness.refs[harness.index - 1] = { current: value }),
  useEffect: (effect: EffectCallback) => {
    harness.effect = effect
  }
}))
import { useHudDrawerIdleTimer } from '../src/renderer/src/features/hud/useHudDrawerIdleTimer'
let dispose: ReturnType<EffectCallback>
afterEach(() => {
  if (dispose) dispose()
  dispose = undefined
  harness.refs = []
  vi.useRealTimers()
})
describe('respawn drawer idle grace', () => {
  it('holds through hovering, cancels an outstanding timer on reentry, and restarts eight seconds on exit', () => {
    vi.useFakeTimers()
    const collapse = vi.fn()
    const render = (isDead: boolean, hovered: boolean) => {
      if (dispose) dispose()
      harness.index = 0
      useHudDrawerIdleTimer(makeGameState({ isDead }), 'expanded', hovered, collapse)
      dispose = harness.effect!()
    }
    render(true, false)
    render(false, true)
    vi.advanceTimersByTime(20000)
    expect(collapse).not.toHaveBeenCalled()
    render(false, false)
    vi.advanceTimersByTime(7999)
    expect(collapse).not.toHaveBeenCalled()
    render(false, true)
    vi.advanceTimersByTime(10000)
    expect(collapse).not.toHaveBeenCalled()
    render(false, false)
    vi.advanceTimersByTime(8000)
    expect(collapse).toHaveBeenCalledOnce()
  })

  it('auto-collapses after eight seconds even when opened while alive, and stays open in simulator', () => {
    vi.useFakeTimers()
    const collapse = vi.fn()
    const render = (connectionMode: 'live-in-game' | 'simulator', hovered: boolean) => {
      if (dispose) dispose()
      harness.index = 0
      useHudDrawerIdleTimer(
        makeGameState({ connectionMode, isDead: false }),
        'expanded',
        hovered,
        collapse
      )
      dispose = harness.effect!()
    }

    render('live-in-game', false)
    vi.advanceTimersByTime(7999)
    expect(collapse).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(collapse).toHaveBeenCalledOnce()

    collapse.mockClear()
    render('simulator', false)
    vi.advanceTimersByTime(30000)
    expect(collapse).not.toHaveBeenCalled()
  })
})
