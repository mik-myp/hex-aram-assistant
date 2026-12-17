import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { applyTrackedPick, createPickTracker, rememberAutoInferredPick, trackOffer } from '../src/main/game/augmentPickTracker'
import { createMidGameRecoveryState } from '../src/main/game/midGameRecovery'
import type { CardSlotAnchor, OcrRecognizeResult } from '../src/shared/types'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn(),
  broadcast: vi.fn(),
  capture: vi.fn()
}))

vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/game/augmentClickObserver', () => ({ syncAugmentClickObserver: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/ocr/augmentOcr', () => ({ captureScreenAndRecognizeAugments: mocks.capture }))
vi.mock('../src/main/window/windowManager', () => ({
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: vi.fn(() => true),
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))

import { handleCurrentOffer, resetVisionOfferPollingState, tickSpatialOfferRecognition } from '../src/main/game/visionOfferLoop'

const originalIds = ['1048', '1006', '1001']
function slots(ids: string[]): CardSlotAnchor[] {
  return ids.map((augmentId, index) => ({
    slotIndex: index as 0 | 1 | 2,
    totalSlots: 3,
    augmentId,
    xRatio: 0.2 + index * 0.3,
    yRatio: 0.4
  }))
}

function observation(ids: string[], matchedSlots = slots(ids)): OcrRecognizeResult {
  return {
    success: true,
    matchedAugmentIds: ids,
    cardSlots: matchedSlots,
    totalSlots: 3,
    rawTexts: [],
    confidence: 0.95,
    elapsedMs: 1
  }
}

function setupOffer(): void {
  const bundle = readSeedBundle()
  const state = observeAugmentOffer(makeGameState({
    connectionMode: 'live-in-game',
    myHeroId: '22',
    currentLevel: 3,
    currentGold: 1000,
    liveStats: {
      observedAt: 9000,
      gameTime: 300,
      stats: { attackRange: 600, critChance: 0 },
      summonerSpells: ['flash', 'snowball'],
      lastCombatEventAt: null
    }
  }), originalIds, slots(originalIds))
  Object.assign(mocks.runtime, {
    gameState: { ...state, offerTotalSlots: 3 },
    pickTracker: trackOffer(createPickTracker(), state),
    midGameRecovery: { ...createMidGameRecoveryState(0), lastCompleteOfferAt: 10_000 },
    emptyOfferScans: 0,
    manuallyHiddenHud: true,
    manualCombatPeekActive: false,
    hudWindow: null,
    closedOfferMilestones: new Set<number>(),
    closedOfferAt: new Map<number, number>()
  })
  mocks.getBundle.mockReturnValue(bundle)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.capture.mockReset()
  resetVisionOfferPollingState()
  setupOffer()
})

describe('vision offer residual handling', () => {
  it.each(['timeout', 'ocr-error', 'capture-error'] as const)(
    'keeps reliable icon observations when title OCR reports %s', diagnosticReason => {
      const refreshed = ['1205', '1041', '1030']
      const result = { ...observation(refreshed), diagnosticReason, iconMatchCount: 3 }
      handleCurrentOffer(result, 13_000)
      handleCurrentOffer(result, 13_500)
      expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(refreshed)
      expect(mocks.runtime.emptyOfferScans).toBe(0)
    }
  )

  it('clears a stale missing timestamp through a partial flash and infers the later clicked pick', () => {
    mocks.runtime.pickTracker = { ...mocks.runtime.pickTracker, firstMissingAt: 10_500 }
    handleCurrentOffer(observation(['1048', '1006'], slots(originalIds.slice(0, 2))), 11_000)
    expect(mocks.runtime.pickTracker.firstMissingAt).toBe(0)

    handleCurrentOffer(observation(originalIds), 12_000)
    mocks.runtime.pickTracker = { ...mocks.runtime.pickTracker, click: { augmentId: '1048', at: 17_000 } }
    handleCurrentOffer({ ...observation([]), cardSlots: [], totalSlots: 3 }, 17_400)
    handleCurrentOffer({ ...observation([]), cardSlots: [], totalSlots: 3 }, 17_600)

    expect(mocks.runtime.gameState.pickedAugments?.at(-1)).toMatchObject({
      augmentId: '1048',
      source: 'auto-inferred',
      confidence: 0.86
    })
  })

  it('keeps the complete offer and click tracker when only its original cards remain visible', () => {
    const click = { augmentId: '1048', at: 12_500 }
    mocks.runtime.pickTracker = { ...mocks.runtime.pickTracker, click }
    const originalSlots = [...mocks.runtime.gameState.cardSlots]

    handleCurrentOffer(observation(['1048', '1006'], slots(originalIds.slice(0, 2))), 13_000)

    expect(mocks.runtime.gameState.cardSlots).toEqual(originalSlots)
    expect(mocks.runtime.pickTracker.click).toEqual(click)
  })

  it('publishes a stable partial refresh only after it contains new card ids', () => {
    const refreshed = ['1205', '1041']
    const partial = observation(refreshed, slots(refreshed))

    handleCurrentOffer(partial, 13_000)
    expect(mocks.runtime.gameState.cardSlots.map(slot => slot.augmentId)).toEqual(originalIds)
    handleCurrentOffer(partial, 13_500)

    expect(mocks.runtime.gameState.cardSlots.map(slot => slot.augmentId)).toEqual(refreshed)
  })

  it('retracts an inferred refresh misread and records the real pick three seconds later', () => {
    vi.useFakeTimers()
    vi.setSystemTime(13_500)
    const wrongPick = { augmentId: '1310', milestone: 3, source: 'auto-inferred' as const,
      confidence: 0.86, evidence: 'read-only click', pickedAt: 12_000 }
    mocks.runtime.gameState = applyTrackedPick(mocks.runtime.gameState, wrongPick)
    mocks.runtime.pickTracker = rememberAutoInferredPick(
      mocks.runtime.pickTracker, wrongPick, mocks.runtime.pickTracker.offerId, originalIds
    )
    const refreshed = ['1048', '1006', '1030']

    handleCurrentOffer(observation(refreshed), 13_000)
    handleCurrentOffer(observation(refreshed), 13_500)

    expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1310')
    expect(mocks.runtime.pickTracker.lastAutoInferredPick).toBeUndefined()
    expect(mocks.runtime.gameState.cardSlots.map(slot => slot.augmentId)).toEqual(refreshed)

    mocks.runtime.pickTracker = { ...mocks.runtime.pickTracker,
      click: { augmentId: '1048', at: 16_500 } }
    const empty = { ...observation([]), cardSlots: [], totalSlots: 3 as const }
    handleCurrentOffer(empty, 16_600)
    handleCurrentOffer(empty, 16_700)

    expect(mocks.runtime.gameState.pickedAugmentIds).toContain('1048')
    expect(mocks.runtime.gameState.pickedAugments?.at(-1)).toMatchObject({
      augmentId: '1048', source: 'auto-inferred', confidence: 0.86
    })
  })
})

describe('slow OCR completion timestamps', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(20_000)
    Object.assign(mocks.runtime, {
      simulatorActive: false, ocrBusy: false, lastOcrScanAt: 0, lastRespawnedAt: 0,
      manuallyHiddenHud: false,
      latestLive: { ...mocks.runtime.gameState, inGame: true, currentLevel: 3, isDead: false },
      currentPrefs: { autoOcrOnMilestone: true, ocrEngineMode: 'auto', excludeHudFromCapture: true },
      hudCaptureMaskRects: []
    })
  })

  it('pauses capture only for a manual hide, not for automatic combat hiding', async () => {
    mocks.runtime.manuallyHiddenHud = true
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()

    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.currentPrefs.autoHideDuringCombat = true
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, 3)
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.simulatorActive = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.lastOcrScanAt = 0
    mocks.capture.mockResolvedValueOnce(observation(originalIds))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(3)
    expect(mocks.runtime.manualCombatPeekActive).toBe(false)
  })

  it('keeps the 2800ms cold window stable after repeated deaths once a milestone is picked', async () => {
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: 7,
      pickedAugmentIds: ['1048', '1006'] })
    mocks.runtime.latestLive = { ...mocks.runtime.gameState, inGame: true, currentLevel: 7,
      gameTimeSec: 100, isDead: false }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, 7)
    mocks.runtime.closedOfferAt = new Map([[7, 1]])
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.currentPrefs.excludeHudFromCapture = true
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.lastOcrScanAt = 20_000
    vi.setSystemTime(24_000)
    mocks.capture.mockResolvedValueOnce(observation([]))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })

    mocks.capture.mockClear()
    if (mocks.runtime.latestLive) mocks.runtime.latestLive.isDead = true
    vi.setSystemTime(25_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    if (mocks.runtime.latestLive) mocks.runtime.latestLive.isDead = false
    mocks.runtime.lastRespawnedAt = Date.now()
    vi.setSystemTime(26_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(mocks.runtime.lastOcrScanAt).toBe(24_000)
  })

  it('returns to a 2800ms cold scan immediately after the last pending milestone offer closes', async () => {
    const picked = ['1048', '1006']
    const initial = makeGameState({ connectionMode: 'live-in-game', currentLevel: 7,
      pickedAugmentIds: picked })
    const offered = observeAugmentOffer(initial, originalIds, slots(originalIds))
    mocks.runtime.gameState = { ...offered, offerTotalSlots: 3 }
    mocks.runtime.latestLive = { ...mocks.runtime.gameState, inGame: true, currentLevel: 7,
      gameTimeSec: 100, isDead: false }
    mocks.runtime.pickTracker = trackOffer(createPickTracker(), offered)
    mocks.runtime.midGameRecovery = { ...createMidGameRecoveryState(0, 7), bootstrapUntil: 60_000,
      progressHotUntil: 60_000 }
    mocks.runtime.closedOfferAt = new Map()
    handleCurrentOffer({ ...observation([]), cardSlots: [], totalSlots: 3 }, 20_000)
    handleCurrentOffer({ ...observation([]), cardSlots: [], totalSlots: 3 }, 20_100)
    expect(mocks.runtime.midGameRecovery.bootstrapUntil).toBe(0)

    mocks.runtime.lastOcrScanAt = 20_000
    mocks.capture.mockResolvedValueOnce(observation([]))
    vi.setSystemTime(22_800)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })
  })

  it.each([4, 5])('uses the 3500ms cold window after %i picks while retaining one final discovery scan', async pickedCount => {
    const pickedAugmentIds = ['a', 'b', 'c', 'd', 'e'].slice(0, pickedCount)
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: 15,
      pickedAugmentIds })
    mocks.runtime.latestLive = { ...mocks.runtime.gameState, inGame: true, currentLevel: 15,
      gameTimeSec: 100, isDead: false }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, 15)
    mocks.runtime.closedOfferAt = new Map([[15, 1]])
    mocks.runtime.lastOcrScanAt = 20_000
    vi.setSystemTime(24_000)
    mocks.capture.mockResolvedValueOnce(observation([]))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })
    mocks.capture.mockClear()
    vi.setSystemTime(27_499)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    vi.setSystemTime(27_500)
    mocks.capture.mockResolvedValueOnce(observation([]))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
  })

  it('stops discovery after the sixth recorded augment', async () => {
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: 18,
      pickedAugmentIds: ['a', 'b', 'c', 'd', 'e', 'f'] })
    mocks.runtime.latestLive = { ...mocks.runtime.gameState, inGame: true, currentLevel: 18,
      gameTimeSec: 100, isDead: false }
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it.each([3, 7, 11, 15])('keeps recovery hot for an unpicked milestone at level %i', async level => {
    const picked = level >= 15 ? 3 : level >= 11 ? 2 : level >= 7 ? 1 : 0
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: level,
      pickedAugmentIds: Array.from({ length: picked }, (_, index) => String(index)) })
    mocks.runtime.latestLive = { ...mocks.runtime.gameState, inGame: true, currentLevel: level,
      gameTimeSec: 100, isDead: false }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, level)
    mocks.runtime.closedOfferAt = new Map([[level, 1]])
    mocks.runtime.lastOcrScanAt = 0
    vi.setSystemTime(40_000)
    mocks.capture.mockResolvedValueOnce(observation(originalIds))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: expect.any(String) })
  })

  it('anchors a missing frame after a click made during 2500ms OCR and records the closed pick', async () => {
    mocks.capture.mockImplementationOnce(() => new Promise(resolve => {
      setTimeout(() => {
        mocks.runtime.pickTracker = { ...mocks.runtime.pickTracker, click: { augmentId: '1048', at: Date.now() } }
      }, 1000)
      setTimeout(() => resolve(observation([])), 2500)
    }))
    const scanning = tickSpatialOfferRecognition()
    await vi.advanceTimersByTimeAsync(2500)
    await scanning
    expect(mocks.runtime.pickTracker.firstMissingAt).toBe(22_500)
    expect(mocks.runtime.pickTracker.firstMissingAt).toBeGreaterThan(mocks.runtime.pickTracker.click!.at)
    expect(mocks.runtime.gameState.pickedAugments?.at(-1)).toMatchObject({
      augmentId: '1048', source: 'auto-inferred', pickedAt: 22_500
    })
    expect(mocks.runtime.closedOfferAt.get(3)).toBe(22_500)
  })

  it.each([true, false])('starts the complete-offer grace at OCR completion (already open=%s)', async open => {
    if (!open) {
      mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 })
      mocks.runtime.pickTracker = createPickTracker()
    }
    mocks.capture.mockImplementationOnce(() => new Promise(resolve => {
      setTimeout(() => resolve(observation(originalIds)), 2500)
    }))
    const scanning = tickSpatialOfferRecognition()
    await vi.advanceTimersByTimeAsync(2500)
    await scanning
    expect(mocks.runtime.midGameRecovery.lastCompleteOfferAt).toBe(22_500)

    await vi.advanceTimersByTimeAsync(400)
    mocks.capture.mockResolvedValue(observation([]))
    await tickSpatialOfferRecognition()
    await vi.advanceTimersByTimeAsync(400)
    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(originalIds)
    expect(mocks.runtime.closedOfferAt.size).toBe(0)
    await vi.advanceTimersByTimeAsync(400)
    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
  })

  it.each([true, false])('starts a partial-offer hold at OCR completion (already open=%s)', async open => {
    const partial = observation(originalIds.slice(0, 2))
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0)
    mocks.runtime.gameState = open
      ? observeAugmentOffer(makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 }),
        originalIds.slice(0, 2), slots(originalIds.slice(0, 2)))
      : makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 })
    mocks.capture.mockImplementationOnce(() => new Promise(resolve => {
      setTimeout(() => resolve(partial), 2500)
    }))
    const scanning = tickSpatialOfferRecognition()
    await vi.advanceTimersByTimeAsync(2500)
    await scanning
    expect(mocks.runtime.midGameRecovery.partialHoldUntil).toBe(23_400)
  })
})

afterEach(() => { vi.useRealTimers() })
