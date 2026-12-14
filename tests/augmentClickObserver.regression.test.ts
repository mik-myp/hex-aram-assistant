import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAugmentClickRegions, containsPoint } from '../src/main/game/augmentClickGeometry'
import type { CardSlotAnchor } from '../src/shared/types'

const slot: CardSlotAnchor = { slotIndex: 0, totalSlots: 4, augmentId: '1048',
  xRatio: 0.18, yRatio: 0.4, cardWidthRatio: 0.16 }

describe('measured passive click geometry', () => {
  it('uses the observed compact-card center and width, and excludes the expanded reroll region', () => {
    const [region] = buildAugmentClickRegions(1920, 1080, [slot], 4)
    expect(region.card.x + region.card.width / 2).toBeCloseTo(0.18 * 1920)
    expect(region.card.width).toBeCloseTo(0.16 * 1920)
    expect(region.card.y).toBeCloseTo(226.8)
    expect(region.card.height).toBeCloseTo(475.2)
    expect(region.card.y + region.card.height).toBeCloseTo(0.65 * 1080)
    expect(region.card.y + region.card.height).toBeLessThan(region.reroll.y)
    expect(region.reroll.width).toBeGreaterThan(0.46 * region.card.width)
    const center = region.card.x + region.card.width / 2
    const rerollY = region.reroll.y + region.reroll.height / 2
    expect(containsPoint(region.reroll, center, rerollY)).toBe(true)
    expect(containsPoint(region.card, center, rerollY)).toBe(false)
    expect(containsPoint(region.card, region.reroll.x + 1, rerollY)).toBe(false)
  })
})

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  keyStates: [] as number[], point: { x: 0, y: 0 }
}))
vi.mock('../src/main/game/win32Native', () => ({ getWin32: () => ({
  GetAsyncKeyState: () => mocks.keyStates.shift() ?? 0,
  GetCursorPos: (point: { x: number; y: number }) => { point.x = mocks.point.x; point.y = mocks.point.y; return 1 }
}) }))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime }))
vi.mock('../src/main/game/windowTracker', () => ({
  getActiveLeagueWindow: () => ({ isForeground: true }), raiseWindowTopmostNoActivate: vi.fn()
}))
import { syncAugmentClickObserver } from '../src/main/game/augmentClickObserver'

describe('25ms key-state edge observer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    mocks.keyStates = []
    mocks.point = { x: 0, y: 0 }
    Object.assign(mocks.runtime, { gameState: { cardSlots: [slot], offerTotalSlots: 4 },
      lastTrackedPhysicalBounds: { x: 100, y: 50, width: 1920, height: 1080 },
      pickTracker: { offerId: 'offer', lastRerollClickAt: 0, click: undefined } })
  })
  afterEach(() => { mocks.runtime.gameState.cardSlots = []; syncAugmentClickObserver(); vi.restoreAllMocks(); vi.useRealTimers() })

  it('clears the startup edge, records a later quick press and clears it when reroll is clicked', async () => {
    mocks.point = { x: 100 + 0.18 * 1920, y: 50 + 0.4 * 1080 }
    mocks.keyStates = [0x0000, 0x8001]
    syncAugmentClickObserver()
    await vi.advanceTimersByTimeAsync(25)
    expect(mocks.runtime.pickTracker.click).toBeUndefined()
    await vi.advanceTimersByTimeAsync(25)
    expect(mocks.runtime.pickTracker.click).toMatchObject({ augmentId: '1048' })
    mocks.runtime.gameState.cardSlots = [{ ...slot, xRatio: 0.18 }]
    mocks.runtime.pickTracker.click = { augmentId: '1048', at: Date.now() }
    mocks.point = { x: 100 + 0.18 * 1920, y: 50 + 0.68 * 1080 }
    mocks.keyStates = [0x0000, 0x8001]
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.runtime.pickTracker.click).toBeUndefined()
    expect(mocks.runtime.pickTracker.lastRerollClickAt).toBeGreaterThan(0)
    mocks.runtime.gameState.cardSlots = []
    syncAugmentClickObserver()
  })
  it('treats the widened reroll edge as reroll and blocks a stale card 900ms later', async () => {
    const [region] = buildAugmentClickRegions(1920, 1080, [slot], 4)
    mocks.point = { x: 100 + region.reroll.x + 1, y: 50 + region.reroll.y + region.reroll.height / 2 }
    mocks.keyStates = [0, 1]
    syncAugmentClickObserver()
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.runtime.pickTracker.rerolledSlots?.[0]).toMatchObject({ oldAugmentId: '1048', at: Date.now() })
    mocks.point = { x: 100 + slot.xRatio * 1920, y: 50 + 0.4 * 1080 }
    await vi.advanceTimersByTimeAsync(850)
    mocks.keyStates = [0, 1]
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.runtime.pickTracker.click).toBeUndefined()
    mocks.runtime.gameState.cardSlots = [{ ...slot, slotIndex: 1, augmentId: '1329' }]
    mocks.keyStates = [0, 1]
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.runtime.pickTracker.click?.augmentId).toBe('1329')
    mocks.runtime.gameState.cardSlots = [{ ...slot, augmentId: '1329' }]
    mocks.keyStates = [0, 1]
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.runtime.pickTracker.click?.augmentId).toBe('1329')
  })

  it('clears a missing frame recorded 300ms before a newly observed card click', async () => {
    vi.setSystemTime(10_000)
    mocks.runtime.pickTracker.firstMissingAt = 9750
    mocks.point = { x: 100 + slot.xRatio * 1920, y: 50 + 0.4 * 1080 }
    mocks.keyStates = [0, 1]
    syncAugmentClickObserver()
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.runtime.pickTracker.click).toEqual({ augmentId: '1048', at: 10_050 })
    expect(mocks.runtime.pickTracker.firstMissingAt).toBe(0)
  })

  it('requests one nonblocking scan 190ms after a valid click and cleans it up when cards close', async () => {
    const rescan = vi.fn().mockResolvedValue(undefined)
    mocks.point = { x: 100 + slot.xRatio * 1920, y: 50 + 0.4 * 1080 }
    mocks.keyStates = [0, 1]
    syncAugmentClickObserver(rescan)
    await vi.advanceTimersByTimeAsync(50)
    await vi.advanceTimersByTimeAsync(189)
    expect(rescan).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(rescan).toHaveBeenCalledOnce()
    mocks.keyStates = [0, 1]
    await vi.advanceTimersByTimeAsync(50)
    mocks.runtime.gameState.cardSlots = []
    syncAugmentClickObserver()
    await vi.advanceTimersByTimeAsync(500)
    expect(rescan).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never schedules the accelerated scan for a reroll or stale card click', async () => {
    const rescan = vi.fn().mockResolvedValue(undefined)
    const [region] = buildAugmentClickRegions(1920, 1080, [slot], 4)
    mocks.point = { x: 100 + region.reroll.x + 1, y: 50 + region.reroll.y + region.reroll.height / 2 }
    mocks.keyStates = [0, 1]
    syncAugmentClickObserver(rescan)
    await vi.advanceTimersByTimeAsync(200)
    mocks.point = { x: 100 + slot.xRatio * 1920, y: 50 + 0.4 * 1080 }
    mocks.keyStates = [0, 1]
    await vi.advanceTimersByTimeAsync(200)
    expect(rescan).not.toHaveBeenCalled()
  })
})
