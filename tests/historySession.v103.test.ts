import type { EffectCallback } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalMatchHistorySummary } from '../src/shared/types'

const mocks = vi.hoisted(() => ({ effects: [] as EffectCallback[], setters: [] as Array<ReturnType<typeof vi.fn>>,
  read: vi.fn(), status: vi.fn(), clear: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), notify: vi.fn() }))
vi.mock('react', () => ({
  useState: (initial: unknown) => { const set = vi.fn(); mocks.setters.push(set); return [initial, set] },
  useRef: (current: unknown) => ({ current }), useCallback: (callback: unknown) => callback,
  useEffect: (effect: EffectCallback) => { mocks.effects.push(effect) }
}))
import { useMatchHistory } from '../src/renderer/src/features/history/useMatchHistory'

const summary = (totalMatches: number): LocalMatchHistorySummary => ({ totalMatches, wins: 0, losses: 0, decidedMatches: 0,
  records: [], topHeroes: [], topAugments: [], recapsById: {}, availablePatches: [], wishlistStats: [] })
const cleanup: Array<() => void> = []
function mount() {
  const session = useMatchHistory(mocks.notify)
  for (const effect of mocks.effects) { const dispose = effect(); if (dispose) cleanup.push(dispose) }
  return session
}
const update = () => { const callback = mocks.subscribe.mock.calls[0][0] as () => void; callback() }
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); mocks.effects.length = 0; mocks.setters.length = 0
  mocks.read.mockResolvedValue(summary(1)); mocks.status.mockResolvedValue(null); mocks.clear.mockResolvedValue(summary(0))
  mocks.subscribe.mockReturnValue(mocks.unsubscribe)
  vi.stubGlobal('window', { hexbuddy: { getMatchHistorySummary: mocks.read, getCnStatsStatus: mocks.status,
    clearMatchHistory: mocks.clear, onHistoryUpdated: mocks.subscribe } })
})
afterEach(() => { for (const dispose of cleanup.splice(0)) dispose(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('v1.0.3 history notification lifecycle', () => {
  it('silently refreshes after settlement without a loading flash, then releases IPC and polling on unmount', async () => {
    mount(); await vi.advanceTimersByTimeAsync(0)
    expect(mocks.setters[0]).toHaveBeenLastCalledWith(summary(1))
    const loadingBefore = mocks.setters[2].mock.calls.filter(([phase]) => phase === 'loading').length
    mocks.read.mockResolvedValue(summary(2)); update(); await vi.advanceTimersByTimeAsync(0)
    expect(mocks.setters[0]).toHaveBeenLastCalledWith(summary(2))
    expect(mocks.setters[2].mock.calls.filter(([phase]) => phase === 'loading')).toHaveLength(loadingBefore)
    expect(mocks.notify).not.toHaveBeenCalled()
    for (const dispose of cleanup.splice(0)) dispose()
    expect(mocks.unsubscribe).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('coalesces updates during a read into a subsequent read and never overlaps calls', async () => {
    let resolve!: (value: LocalMatchHistorySummary) => void
    mocks.read.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    mount(); update(); update()
    expect(mocks.read).toHaveBeenCalledOnce()
    resolve(summary(1)); await vi.advanceTimersByTimeAsync(0)
    expect(mocks.read).toHaveBeenCalledTimes(2)
  })
  it('retains a ready view on silent failures and ignores late results after unmount', async () => {
    mount(); await vi.advanceTimersByTimeAsync(0)
    mocks.read.mockRejectedValueOnce(new Error('unavailable')); update(); await vi.advanceTimersByTimeAsync(0)
    expect(mocks.notify).not.toHaveBeenCalled()
    expect(mocks.setters[2]).toHaveBeenLastCalledWith('ready')
    let resolve!: (value: LocalMatchHistorySummary) => void
    mocks.read.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    update()
    for (const dispose of cleanup.splice(0)) dispose()
    const calls = mocks.setters.map(set => set.mock.calls.length)
    resolve(summary(3)); await vi.advanceTimersByTimeAsync(0)
    expect(mocks.setters.map(set => set.mock.calls.length)).toEqual(calls)
  })
  it('retries a queued settlement notification even if the preceding read fails', async () => {
    let reject!: (error: Error) => void
    mocks.read.mockImplementationOnce(() => new Promise((_done, fail) => { reject = fail }))
    mount(); update(); reject(new Error('transient')); await vi.advanceTimersByTimeAsync(0)
    expect(mocks.read).toHaveBeenCalledTimes(2)
    expect(mocks.setters[0]).toHaveBeenLastCalledWith(summary(1))
  })
  it('queues refreshes behind a clear and prevents duplicate clear requests', async () => {
    const session = mount(); await vi.advanceTimersByTimeAsync(0)
    let resolve!: (value: LocalMatchHistorySummary) => void
    mocks.clear.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const pending = session.clear(); await session.clear(); update()
    expect(mocks.clear).toHaveBeenCalledOnce(); expect(mocks.read).toHaveBeenCalledOnce()
    mocks.read.mockResolvedValue(summary(0)); resolve(summary(0)); await pending; await vi.advanceTimersByTimeAsync(0)
    expect(mocks.read).toHaveBeenCalledTimes(2)
    expect(mocks.setters[0]).toHaveBeenLastCalledWith(summary(0))
  })
})
