import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import {
  applyTrackedPick,
  createPickTracker,
  rememberAutoInferredPick,
  trackOffer
} from '../src/main/game/augmentPickTracker'
import {
  createMidGameRecoveryState,
  resolveVisionPollIntervalMs,
  observeMidGameProgress
} from '../src/main/game/midGameRecovery'
import { recordCardClick } from '../src/main/game/augmentPickTracker'
import type { CardSlotAnchor, OcrRecognizeResult } from '../src/shared/types'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn(),
  broadcast: vi.fn(),
  capture: vi.fn(),
  foreground: vi.fn(() => true)
}))

vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/game/augmentClickObserver', () => ({ syncAugmentClickObserver: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/ocr/augmentOcr', () => ({
  captureScreenAndRecognizeAugments: mocks.capture,
  resetAutoOcrVisualCache: vi.fn()
}))
vi.mock('../src/main/window/windowManager', () => ({
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: mocks.foreground,
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))

import {
  handleCurrentOffer,
  resetVisionOfferPollingState,
  tickSpatialOfferRecognition
} from '../src/main/game/visionOfferLoop'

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
  const state = observeAugmentOffer(
    makeGameState({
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
    }),
    originalIds,
    slots(originalIds)
  )
  Object.assign(mocks.runtime, {
    gameState: { ...state, offerTotalSlots: 3 },
    pickTracker: trackOffer(createPickTracker(), state),
    midGameRecovery: { ...createMidGameRecoveryState(0), lastCompleteOfferAt: 10_000 },
    emptyOfferScans: 0,
    manuallyHiddenHud: true,
    manualCombatPeekActive: false,
    manualCombatPeekOpenedAt: 0,
    manualCombatPeekUntil: 0,
    manualCombatPeekInteractionActive: false,
    hudWindow: null,
    closedOfferMilestones: new Set<number>(),
    closedOfferAt: new Map<number, number>()
  })
  mocks.getBundle.mockReturnValue(bundle)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.foreground.mockReturnValue(true)
  mocks.capture.mockReset()
  resetVisionOfferPollingState()
  setupOffer()
})

describe('vision offer residual handling', () => {
  it.each(['timeout', 'ocr-error', 'capture-error'] as const)(
    'keeps reliable icon observations when title OCR reports %s',
    (diagnosticReason) => {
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
    mocks.runtime.pickTracker = {
      ...mocks.runtime.pickTracker,
      click: { augmentId: '1048', at: 17_000 }
    }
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
    expect(mocks.runtime.gameState.cardSlots.map((slot) => slot.augmentId)).toEqual(originalIds)
    handleCurrentOffer(partial, 13_500)

    expect(mocks.runtime.gameState.cardSlots.map((slot) => slot.augmentId)).toEqual(refreshed)
  })

  it('retracts an inferred refresh misread and records the real pick three seconds later', () => {
    vi.useFakeTimers()
    vi.setSystemTime(13_500)
    const wrongPick = {
      augmentId: '1310',
      milestone: 3,
      source: 'auto-inferred' as const,
      confidence: 0.86,
      evidence: 'read-only click',
      pickedAt: 12_000
    }
    mocks.runtime.gameState = applyTrackedPick(mocks.runtime.gameState, wrongPick)
    mocks.runtime.pickTracker = rememberAutoInferredPick(
      mocks.runtime.pickTracker,
      wrongPick,
      mocks.runtime.pickTracker.offerId,
      originalIds
    )
    const refreshed = ['1048', '1006', '1030']

    handleCurrentOffer(observation(refreshed), 13_000)
    handleCurrentOffer(observation(refreshed), 13_500)

    expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1310')
    expect(mocks.runtime.pickTracker.lastAutoInferredPick).toBeUndefined()
    expect(mocks.runtime.gameState.cardSlots.map((slot) => slot.augmentId)).toEqual(refreshed)

    mocks.runtime.pickTracker = {
      ...mocks.runtime.pickTracker,
      click: { augmentId: '1048', at: 16_500 }
    }
    const empty = { ...observation([]), cardSlots: [], totalSlots: 3 as const }
    handleCurrentOffer(empty, 16_600)
    handleCurrentOffer(empty, 16_700)

    expect(mocks.runtime.gameState.pickedAugmentIds).toContain('1048')
    expect(mocks.runtime.gameState.pickedAugments?.at(-1)).toMatchObject({
      augmentId: '1048',
      source: 'auto-inferred',
      confidence: 0.86
    })
  })

  it('retains an unexpired manual HUD peek when its last OCR offer closes', () => {
    vi.useFakeTimers()
    vi.setSystemTime(30_000)
    mocks.runtime.manualCombatPeekActive = true
    mocks.runtime.manualCombatPeekOpenedAt = 20_000
    mocks.runtime.manualCombatPeekUntil = 42_000

    const empty = { ...observation([]), cardSlots: [], totalSlots: 3 as const }
    handleCurrentOffer(empty, 30_000)
    handleCurrentOffer(empty, 30_100)

    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    expect(mocks.runtime.manualCombatPeekActive).toBe(true)
    expect(mocks.runtime.manualCombatPeekOpenedAt).toBe(20_000)
    expect(mocks.runtime.manualCombatPeekUntil).toBe(42_000)
  })

  it('keeps OCR-only offer closure silent and clears stale or expired peek state', () => {
    vi.useFakeTimers()
    vi.setSystemTime(30_000)
    mocks.runtime.manualCombatPeekActive = false
    mocks.runtime.manualCombatPeekOpenedAt = 20_000
    mocks.runtime.manualCombatPeekUntil = 29_999
    mocks.runtime.manualCombatPeekInteractionActive = true

    const empty = { ...observation([]), cardSlots: [], totalSlots: 3 as const }
    handleCurrentOffer(empty, 30_000)
    handleCurrentOffer(empty, 30_100)

    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    expect(mocks.runtime.manualCombatPeekActive).toBe(false)
    expect(mocks.runtime.manualCombatPeekOpenedAt).toBe(0)
    expect(mocks.runtime.manualCombatPeekUntil).toBe(0)
    expect(mocks.runtime.manualCombatPeekInteractionActive).toBe(false)
  })
})

describe('slow OCR completion timestamps', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(20_000)
    Object.assign(mocks.runtime, {
      simulatorActive: false,
      ocrBusy: false,
      lastOcrScanAt: 0,
      lastRespawnedAt: 0,
      manuallyHiddenHud: false,
      latestLive: { ...mocks.runtime.gameState, inGame: true, currentLevel: 3, isDead: false },
      currentPrefs: {
        ...mocks.runtime.currentPrefs,
        autoOcrOnMilestone: true,
        ocrEngineMode: 'auto'
      },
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

  it('uses the 7-second cold window after a picked milestone', async () => {
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      pickedAugmentIds: ['1048', '1006']
    })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 7,
      gameTimeSec: 100,
      isDead: false
    }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, 7)
    mocks.runtime.closedOfferAt = new Map([[7, 1]])
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.lastOcrScanAt = 20_000
    vi.setSystemTime(27_000)
    mocks.capture.mockResolvedValueOnce(observation([]))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })

    mocks.capture.mockClear()
    if (mocks.runtime.latestLive) mocks.runtime.latestLive.isDead = true
    vi.setSystemTime(28_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    if (mocks.runtime.latestLive) mocks.runtime.latestLive.isDead = false
    mocks.runtime.lastRespawnedAt = Date.now()
    vi.setSystemTime(28_399)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(mocks.runtime.lastOcrScanAt).toBe(27_000)
  })

  it('returns to a 2800ms cold scan immediately after the last pending milestone offer closes', async () => {
    const picked = ['1048', '1006']
    const initial = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      pickedAugmentIds: picked
    })
    const offered = observeAugmentOffer(initial, originalIds, slots(originalIds))
    mocks.runtime.gameState = { ...offered, offerTotalSlots: 3 }
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 7,
      gameTimeSec: 100,
      isDead: false
    }
    mocks.runtime.pickTracker = trackOffer(createPickTracker(), offered)
    mocks.runtime.midGameRecovery = {
      ...createMidGameRecoveryState(0, 7),
      bootstrapUntil: 60_000,
      progressHotUntil: 60_000
    }
    mocks.runtime.closedOfferAt = new Map()
    handleCurrentOffer({ ...observation([]), cardSlots: [], totalSlots: 3 }, 20_000)
    handleCurrentOffer({ ...observation([]), cardSlots: [], totalSlots: 3 }, 20_100)
    expect(mocks.runtime.midGameRecovery.bootstrapUntil).toBe(0)

    mocks.runtime.lastOcrScanAt = 20_000
    mocks.capture.mockResolvedValueOnce(observation([]))
    vi.setSystemTime(30_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })
  })

  it.each([4, 5])(
    'uses the 7-second cold window after %i picks while retaining one final discovery scan',
    async (pickedCount) => {
      const pickedAugmentIds = ['a', 'b', 'c', 'd', 'e'].slice(0, pickedCount)
      mocks.runtime.gameState = makeGameState({
        connectionMode: 'live-in-game',
        currentLevel: 15,
        pickedAugmentIds
      })
      mocks.runtime.latestLive = {
        ...mocks.runtime.gameState,
        inGame: true,
        currentLevel: 15,
        gameTimeSec: 100,
        isDead: false
      }
      mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, 15)
      mocks.runtime.closedOfferAt = new Map([[15, 1]])
      mocks.runtime.lastOcrScanAt = 20_000
      vi.setSystemTime(27_000)
      mocks.capture.mockResolvedValueOnce(observation([]))
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledOnce()
      expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })
      mocks.capture.mockClear()
      vi.setSystemTime(33_999)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).not.toHaveBeenCalled()
      vi.setSystemTime(34_000)
      mocks.capture.mockResolvedValueOnce(observation([]))
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledOnce()
    }
  )

  it('stops discovery after the sixth recorded augment', async () => {
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 18,
      pickedAugmentIds: ['a', 'b', 'c', 'd', 'e', 'f']
    })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 18,
      gameTimeSec: 100,
      isDead: false
    }
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it.each([3, 7, 11, 15])(
    'keeps recovery hot for an unpicked milestone at level %i',
    async (level) => {
      const picked = level >= 15 ? 3 : level >= 11 ? 2 : level >= 7 ? 1 : 0
      mocks.runtime.gameState = makeGameState({
        connectionMode: 'live-in-game',
        currentLevel: level,
        pickedAugmentIds: Array.from({ length: picked }, (_, index) => String(index))
      })
      mocks.runtime.latestLive = {
        ...mocks.runtime.gameState,
        inGame: true,
        currentLevel: level,
        gameTimeSec: 100,
        isDead: false
      }
      mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, level)
      mocks.runtime.closedOfferAt = new Map([[level, 1]])
      mocks.runtime.lastOcrScanAt = 0
      vi.setSystemTime(40_000)
      mocks.capture.mockResolvedValueOnce(observation(originalIds))
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledOnce()
      expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: expect.any(String) })
    }
  )

  it('anchors a missing frame after a click made during 2500ms OCR and records the closed pick', async () => {
    mocks.capture.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            mocks.runtime.pickTracker = {
              ...mocks.runtime.pickTracker,
              click: { augmentId: '1048', at: Date.now() }
            }
          }, 1000)
          setTimeout(() => resolve(observation([])), 2500)
        })
    )
    const scanning = tickSpatialOfferRecognition()
    await vi.advanceTimersByTimeAsync(2500)
    await scanning
    expect(mocks.runtime.pickTracker.firstMissingAt).toBe(22_500)
    expect(mocks.runtime.pickTracker.firstMissingAt).toBeGreaterThan(
      mocks.runtime.pickTracker.click!.at
    )
    expect(mocks.runtime.gameState.pickedAugments?.at(-1)).toMatchObject({
      augmentId: '1048',
      source: 'auto-inferred',
      pickedAt: 22_500
    })
    expect(mocks.runtime.closedOfferAt.get(3)).toBe(22_500)
  })

  it.each([true, false])(
    'starts the complete-offer grace at OCR completion (already open=%s)',
    async (open) => {
      if (!open) {
        mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 })
        mocks.runtime.pickTracker = createPickTracker()
      }
      mocks.capture.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(observation(originalIds)), 2500)
          })
      )
      const scanning = tickSpatialOfferRecognition()
      await vi.advanceTimersByTimeAsync(2500)
      await scanning
      expect(mocks.runtime.midGameRecovery.lastCompleteOfferAt).toBe(22_500)

      await vi.advanceTimersByTimeAsync(700)
      mocks.capture.mockResolvedValue(observation([]))
      await tickSpatialOfferRecognition()
      expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(originalIds)
      await vi.advanceTimersByTimeAsync(700)
      await tickSpatialOfferRecognition()
      expect(mocks.runtime.gameState.cardSlots).toEqual([])
    }
  )

  it.each([true, false])(
    'starts a partial-offer hold at OCR completion (already open=%s)',
    async (open) => {
      const partial = observation(originalIds.slice(0, 2))
      mocks.runtime.midGameRecovery = createMidGameRecoveryState(0)
      mocks.runtime.gameState = open
        ? observeAugmentOffer(
            makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 }),
            originalIds.slice(0, 2),
            slots(originalIds.slice(0, 2))
          )
        : makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 })
      mocks.capture.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(partial), 2500)
          })
      )
      const scanning = tickSpatialOfferRecognition()
      await vi.advanceTimersByTimeAsync(2500)
      await scanning
      expect(mocks.runtime.midGameRecovery.partialHoldUntil).toBe(23_400)
    }
  )
})

describe('bounded automatic scan scheduling', () => {
  it('sets short warm, death, pending, and response-focused polling intervals by state', () => {
    const resolve = (overrides: Partial<Parameters<typeof resolveVisionPollIntervalMs>[0]> = {}) =>
      resolveVisionPollIntervalMs({
        offerOpen: false,
        pendingCandidate: false,
        recoveryHot: false,
        isDead: false,
        recentlyRespawned: false,
        pendingMilestone: true,
        milestoneClosed: false,
        ...overrides
      })
    expect(resolve({ recoveryHot: true })).toBe(700)
    expect(resolve({ pendingCandidate: true })).toBe(700)
    expect(resolve({ isDead: true })).toBe(1400)
    expect(resolve({ recentlyRespawned: true })).toBe(1400)
    expect(resolve()).toBe(3500)
    expect(resolve({ pendingMilestone: false })).toBe(7000)
    expect(resolve({ milestoneClosed: true })).toBe(7000)
    // Do not hammer 1.4s GDI captures on death/respawn when no augment is pending or progression is complete
    expect(resolve({ isDead: true, pendingMilestone: false })).toBe(7000)
    expect(resolve({ isDead: true, milestoneClosed: true })).toBe(7000)
    expect(resolve({ recentlyRespawned: true, milestoneClosed: true })).toBe(7000)
    expect(resolve({ isDead: true, progressionComplete: true })).toBe(15_000)
    expect(resolve({ progressionComplete: true })).toBe(15_000)
  })

  it('runs a 20-minute automatic polling replay through four milestones and ten death cycles', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    mocks.runtime.gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 3,
      gameTimeSec: 0,
      isDead: false
    }
    mocks.runtime.midGameRecovery = observeMidGameProgress(createMidGameRecoveryState(0, 3), {
      now: 0,
      level: 3,
      currentItemIds: [],
      enteredNewMatch: true
    })
    mocks.runtime.closedOfferAt = new Map()
    mocks.runtime.closedOfferMilestones = new Set()
    mocks.runtime.currentPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      autoOcrOnMilestone: true,
      ocrEngineMode: 'auto'
    }
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.lastOcrScanAt = -10_000

    const milestoneStarts = new Map([
      [3, 0],
      [7, 180_000],
      [11, 360_000],
      [15, 540_000]
    ])
    const offerIds = new Map([
      [3, ['1048', '1006', '1001']],
      [7, ['1030', '1041', '1205']],
      [11, ['1310', '1018', '1026']],
      [15, ['1079', '1225', '1244']]
    ])
    const clickedMilestones = new Set([3, 7, 15])
    const deathStarts = Array.from({ length: 10 }, (_, index) => 30_000 + index * 54_000)
    const deathBudgetByMilestone = new Map<number, number>()
    const milestonesWhoseDeathBudgetWasRechecked = new Set<number>()
    let lastMilestone = 3
    let previousDead = false
    let clickRecordedForMilestone = 0

    mocks.capture.mockImplementation(async () => {
      const now = Date.now()
      const currentMilestone = lastMilestone
      const startedAt = milestoneStarts.get(currentMilestone) ?? 0
      const offerIdsForMilestone = offerIds.get(currentMilestone) ?? originalIds
      const closesAt = startedAt + 1800
      return now < closesAt
        ? observation(offerIdsForMilestone)
        : { ...observation([]), cardSlots: [], totalSlots: 3 }
    })

    const totalDurationMs = 20 * 60 * 1000
    const replayStepMs = 300
    for (let now = replayStepMs; now <= totalDurationMs; now += replayStepMs) {
      const level =
        now < (milestoneStarts.get(7) ?? 0)
          ? 3
          : now < (milestoneStarts.get(11) ?? 0)
            ? 7
            : now < (milestoneStarts.get(15) ?? 0)
              ? 11
              : 15
      const milestone = level
      const isDead = deathStarts.some((start) => now >= start && now < start + 6000)
      mocks.runtime.gameState.currentLevel = level
      mocks.runtime.latestLive = {
        ...mocks.runtime.latestLive!,
        currentLevel: level,
        isDead,
        gameTimeSec: now / 1000
      }
      if (level !== lastMilestone) {
        lastMilestone = level
        mocks.runtime.midGameRecovery = observeMidGameProgress(mocks.runtime.midGameRecovery, {
          now,
          level,
          currentItemIds: []
        })
      }
      if (isDead && !previousDead) {
        const priorBudget = deathBudgetByMilestone.get(milestone)
        if (priorBudget !== undefined) milestonesWhoseDeathBudgetWasRechecked.add(milestone)
      } else if (!isDead && previousDead) {
        mocks.runtime.lastRespawnedAt = now
      }
      previousDead = isDead
      vi.setSystemTime(now)
      await tickSpatialOfferRecognition()

      if (mocks.runtime.gameState.cardSlots.length > 0) {
        const offerMilestone = mocks.runtime.gameState.augmentSelection?.milestone ?? milestone
        const startedAt = milestoneStarts.get(offerMilestone) ?? 0
        if (
          clickedMilestones.has(offerMilestone) &&
          clickRecordedForMilestone !== offerMilestone &&
          now >= startedAt + 1800
        ) {
          const clickedId = mocks.runtime.gameState.cardSlots[0]?.augmentId
          if (clickedId) {
            mocks.runtime.pickTracker = recordCardClick(
              mocks.runtime.pickTracker,
              clickedId,
              now,
              0
            )
            clickRecordedForMilestone = offerMilestone
          }
        }
      }
      for (const deathMilestone of milestonesWhoseDeathBudgetWasRechecked) {
        expect(mocks.runtime.midGameRecovery.deathRecoveryMilestone).toBeGreaterThanOrEqual(
          deathMilestone
        )
        if (mocks.runtime.midGameRecovery.deathRecoveryMilestone === deathMilestone) {
          const priorBudget = deathBudgetByMilestone.get(deathMilestone)
          if (priorBudget !== undefined)
            expect(mocks.runtime.midGameRecovery.deathRecoveryUntil).toBe(priorBudget)
        }
      }
      if (
        mocks.runtime.midGameRecovery.deathRecoveryMilestone === milestone &&
        isDead &&
        !deathBudgetByMilestone.has(milestone)
      ) {
        deathBudgetByMilestone.set(milestone, mocks.runtime.midGameRecovery.deathRecoveryUntil)
      }
    }

    const captureCount = mocks.capture.mock.calls.length
    expect(captureCount).toBe(185)
    expect(captureCount, 'scheduled capture count in the 20-minute replay').toBeLessThan(350)
    expect(mocks.runtime.closedOfferMilestones).toEqual(new Set([3, 7, 11, 15]))
    expect([...mocks.runtime.closedOfferAt.keys()].sort((left, right) => left - right)).toEqual([
      3, 7, 11, 15
    ])
    expect(mocks.runtime.gameState.pickedAugments).toHaveLength(3)
    expect(mocks.runtime.gameState.pickedAugments?.map((pick) => pick.milestone)).toEqual([
      3, 7, 15
    ])
    expect(clickRecordedForMilestone).toBe(15)
    expect(deathStarts.filter((start) => start < totalDurationMs)).toHaveLength(10)
    expect(milestonesWhoseDeathBudgetWasRechecked.size).toBeGreaterThan(0)
    expect(mocks.capture).toHaveBeenCalledTimes(captureCount)
    expect(mocks.runtime.midGameRecovery.pendingEvidenceUntil).toBe(0)
    expect(mocks.runtime.midGameRecovery.bootstrapUntil).toBe(0)
  })

  it('does not start candidate recovery for a deferred empty frame without card evidence', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(20_000)
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      pickedAugmentIds: ['a']
    })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 7,
      gameTimeSec: 100,
      isDead: false
    }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, 7)
    mocks.runtime.closedOfferAt = new Map()
    mocks.runtime.closedOfferMilestones = new Set()
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.lastOcrScanAt = 0
    mocks.capture.mockResolvedValue({
      ...observation([]),
      textOcrDeferred: true,
      cardEvidence: false
    })

    await tickSpatialOfferRecognition()

    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })
    expect(mocks.runtime.midGameRecovery.pendingEvidenceUntil).toBe(0)
  })

  it('starts one candidate budget when a deferred frame has card evidence for a pending milestone', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(20_000)
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      pickedAugmentIds: ['a']
    })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 7,
      gameTimeSec: 100,
      isDead: false
    }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(0, 7)
    mocks.runtime.closedOfferAt = new Map()
    mocks.runtime.closedOfferMilestones = new Set()
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.lastOcrScanAt = 0
    mocks.capture.mockResolvedValue({
      ...observation([]),
      textOcrDeferred: true,
      cardEvidence: true
    })

    await tickSpatialOfferRecognition()

    expect(mocks.runtime.midGameRecovery.pendingEvidenceUntil).toBe(32_000)
    expect(mocks.runtime.midGameRecovery.pendingEvidenceMilestone).toBe(7)
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hotWindowKey: '' })
    mocks.capture.mockClear()
    vi.setSystemTime(20_700)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3].hotWindowKey).toBe('candidate:7')
  })

  it('confirms a partial or sub-0.85 offer in 700ms even after the milestone candidate budget already expired', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(60_000)
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      pickedAugmentIds: ['a']
    })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 7,
      gameTimeSec: 180,
      isDead: false
    }
    // Simulate a milestone whose one-shot pendingEvidence budget already ran and expired earlier
    mocks.runtime.midGameRecovery = {
      ...createMidGameRecoveryState(0, 7),
      pendingEvidenceMilestone: 7,
      pendingEvidenceUntil: 40_000
    }
    mocks.runtime.closedOfferAt = new Map()
    mocks.runtime.closedOfferMilestones = new Set()
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.lastOcrScanAt = 0
    const subConfThree = { ...observation(originalIds), confidence: 0.81 }
    mocks.capture.mockResolvedValue(subConfThree)

    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(0)

    vi.setSystemTime(60_700)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    expect(mocks.capture.mock.calls[1][3].hotWindowKey).toBe('confirm:7')
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(3)
  })

  it('bypasses the fullscreen cool-down for a newly observed card click', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(20_150)
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 3,
      myHeroId: '22',
      candidateAugmentIds: originalIds,
      cardSlots: slots(originalIds)
    })
    mocks.runtime.pickTracker = trackOffer(createPickTracker(), mocks.runtime.gameState, 20_000)
    mocks.runtime.pickTracker = recordCardClick(
      mocks.runtime.pickTracker,
      originalIds[0],
      20_000,
      0
    )
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 3,
      gameTimeSec: 100,
      isDead: false
    }
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.lastOcrScanAt = 20_000
    mocks.capture.mockResolvedValue({ ...observation([]), cardSlots: [], totalSlots: 3 })

    await tickSpatialOfferRecognition()

    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({
      offerCurrentlyOpen: true,
      prioritizeOpenOfferTextOcr: true
    })
    mocks.runtime.lastOcrScanAt = Date.now()
    mocks.capture.mockClear()
    vi.advanceTimersByTime(149)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    mocks.runtime.pickTracker = recordCardClick(
      mocks.runtime.pickTracker,
      originalIds[0],
      Date.now(),
      0
    )
    mocks.capture.mockResolvedValueOnce(observation(originalIds))
    vi.advanceTimersByTime(150)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ prioritizeOpenOfferTextOcr: true })
  })

  it('bypasses the fullscreen cool-down for a freshly rerolled card slot', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(20_220)
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 3,
      myHeroId: '22',
      candidateAugmentIds: originalIds,
      cardSlots: slots(originalIds)
    })
    mocks.runtime.pickTracker = trackOffer(createPickTracker(), mocks.runtime.gameState, 20_000)
    mocks.runtime.pickTracker = {
      ...mocks.runtime.pickTracker,
      lastRerollClickAt: 20_000,
      lastRerollOfferId: mocks.runtime.pickTracker.offerId,
      rerolledSlots: { 1: { oldAugmentId: originalIds[1], at: 20_000 } }
    }
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 3,
      gameTimeSec: 100,
      isDead: false
    }
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.lastOcrScanAt = 20_000
    mocks.capture.mockResolvedValue(observation(originalIds))

    await tickSpatialOfferRecognition()

    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({
      offerCurrentlyOpen: true,
      prioritizeOpenOfferTextOcr: true
    })
    mocks.runtime.lastOcrScanAt = Date.now()
    mocks.capture.mockClear()
    const nextRerollAt = Date.now()
    mocks.runtime.pickTracker = {
      ...mocks.runtime.pickTracker,
      lastRerollClickAt: nextRerollAt,
      lastRerollOfferId: mocks.runtime.pickTracker.offerId,
      rerolledSlots: { 1: { oldAugmentId: originalIds[1], at: nextRerollAt } }
    }
    vi.advanceTimersByTime(149)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    const freshRerollAt = Date.now()
    mocks.runtime.pickTracker = {
      ...mocks.runtime.pickTracker,
      lastRerollClickAt: freshRerollAt,
      rerolledSlots: { 1: { oldAugmentId: originalIds[1], at: freshRerollAt } }
    }
    mocks.capture.mockResolvedValueOnce(observation(originalIds))
    vi.advanceTimersByTime(150)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({ prioritizeOpenOfferTextOcr: true })
  })

  it('wakes immediately after Alt-Tab foreground return and aligns textRetryIntervalMs for dead and pending polls', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(80_000)
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 11,
      pickedAugmentIds: ['1001', '1006']
    })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 11,
      gameTimeSec: 500,
      isDead: true
    }
    mocks.runtime.midGameRecovery = {
      ...createMidGameRecoveryState(0, 11),
      deathRecoveryMilestone: 11,
      deathRecoveryUntil: 20_000
    }
    mocks.runtime.closedOfferAt = new Map()
    mocks.runtime.closedOfferMilestones = new Set()
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.lastOcrScanAt = 79_800
    mocks.runtime.lastLeagueForegroundAt = 80_000
    mocks.capture.mockResolvedValue({ ...observation([]), cardSlots: [], totalSlots: 3 })

    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({
      hotWindowKey: 'foreground:80000',
      textRetryIntervalMs: 1_300,
      skipIfUnchanged: false
    })

    // After the 4s foreground window expires, alive-pending aligns to 3400ms (matching 3500ms poll)
    // and closed-milestone alive combat returns to default 5000ms (undefined).
    mocks.capture.mockClear()
    mocks.runtime.latestLive.isDead = false
    vi.setSystemTime(85_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({
      hotWindowKey: '',
      textRetryIntervalMs: 3_400
    })

    mocks.capture.mockClear()
    mocks.runtime.closedOfferMilestones.add(11)
    vi.setSystemTime(92_500)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3].textRetryIntervalMs).toBeUndefined()

    // Dead after the current milestone is already closed (or full build + 4 augments complete)
    // must NOT drop back to aggressive 1.3s/1.4s OCR cadence.
    mocks.capture.mockClear()
    mocks.runtime.latestLive.isDead = true
    vi.setSystemTime(95_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()

    vi.setSystemTime(100_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3].textRetryIntervalMs).toBeUndefined()

    mocks.capture.mockClear()
    mocks.runtime.liveProgressionComplete = true
    mocks.runtime.lastLeagueForegroundAt = 105_000
    vi.setSystemTime(106_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('re-detects the same augment offer promptly after Tab scoreboard occlusion without manual scan', async () => {
    vi.useFakeTimers()
    resetVisionOfferPollingState()
    vi.setSystemTime(20_000)
    mocks.runtime.liveProgressionComplete = false
    mocks.runtime.lastLeagueForegroundAt = 0
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.gameState = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 }),
      originalIds,
      slots(originalIds)
    )
    mocks.runtime.pickTracker = trackOffer(createPickTracker(), mocks.runtime.gameState, 20_000)
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 3,
      gameTimeSec: 30,
      isDead: false
    }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(20_000, 3)
    mocks.runtime.midGameRecovery.lastCompleteOfferAt = 18_000
    mocks.runtime.closedOfferAt = new Map()
    mocks.runtime.closedOfferMilestones = new Set()
    mocks.runtime.emptyOfferScans = 0
    mocks.runtime.lastOcrScanAt = 19_000
    mocks.capture.mockClear()

    // Player holds Tab -> scoreboard covers cards for 2 scans (no card click, no pick inferred) -> HUD hides
    mocks.capture.mockResolvedValue({ ...observation([]), cardSlots: [], totalSlots: 3 })
    await tickSpatialOfferRecognition()
    vi.setSystemTime(20_800)
    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])

    // Player releases Tab 1.6s later -> exact same 3 cards reappear and auto-display WITHOUT manual rescan
    mocks.capture.mockResolvedValue(observation(originalIds))
    vi.setSystemTime(22_400)
    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(originalIds)
    expect(mocks.runtime.gameState.cardSlots.map((slot) => slot.augmentId)).toEqual(originalIds)
  })

  it('keeps scanning rerolled slots with skipIfUnchanged=false, clears stale rerolled card on 2/3 miss, and throttles cold scans while shopping drawer is open', async () => {
    vi.useFakeTimers()
    resetVisionOfferPollingState()
    vi.setSystemTime(30_000)
    mocks.runtime.liveProgressionComplete = false
    mocks.runtime.lastLeagueForegroundAt = 0
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.hudShoppingDrawerOpen = false
    mocks.runtime.currentPrefs.autoOcrOnMilestone = true
    mocks.runtime.currentPrefs.ocrEngineMode = 'auto'
    mocks.runtime.gameState = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 7 }),
      originalIds,
      slots(originalIds)
    )
    mocks.runtime.pickTracker = trackOffer(createPickTracker(), mocks.runtime.gameState, 30_000)
    mocks.runtime.pickTracker = {
      ...mocks.runtime.pickTracker,
      lastRerollClickAt: 30_000,
      lastRerollOfferId: mocks.runtime.pickTracker.offerId,
      rerolledSlots: { 2: { oldAugmentId: originalIds[2], at: 30_000 } }
    }
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 7,
      gameTimeSec: 200,
      isDead: true
    }
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(30_000, 7)
    mocks.runtime.midGameRecovery.lastCompleteOfferAt = 29_000
    mocks.runtime.lastOcrScanAt = 30_000
    mocks.capture.mockClear()

    // 800ms after reroll on slot 2: OCR sees slots 0 and 1, misses slot 2 -> drops stale slot 2
    const partialAfterReroll = {
      ...observation(originalIds.slice(0, 2)),
      cardSlots: slots(originalIds).slice(0, 2),
      totalSlots: 3 as const
    }
    mocks.capture.mockResolvedValueOnce(partialAfterReroll)
    vi.setSystemTime(30_800)
    await tickSpatialOfferRecognition()
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({
      offerCurrentlyOpen: true,
      prioritizeOpenOfferTextOcr: true,
      skipIfUnchanged: false
    })
    expect(mocks.runtime.gameState.cardSlots.map((s) => s.slotIndex)).toEqual([0, 1])
    expect(mocks.runtime.gameState.unrecognizedCardSlots).toEqual([2])

    // Cold scan throttling when player opens HexBuddy's shopping drawer with no active offer
    mocks.capture.mockClear()
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      pickedAugmentIds: ['1001']
    })
    mocks.runtime.hudShoppingDrawerOpen = true
    mocks.runtime.midGameRecovery = {
      ...createMidGameRecoveryState(40_000, 7),
      deathRecoveryMilestone: 7,
      deathRecoveryUntil: 35_000
    }
    mocks.runtime.lastOcrScanAt = 40_000
    vi.setSystemTime(42_000)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    vi.setSystemTime(44_100)
    mocks.capture.mockResolvedValueOnce({ ...observation([]), cardSlots: [] })
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.capture.mock.calls[0][3].textRetryIntervalMs).toBeUndefined()
    mocks.runtime.hudShoppingDrawerOpen = false
  })

  it('suppresses OCR scanning when HeroGuide main window opens and discards in-flight guide frames', async () => {
    vi.useFakeTimers()
    resetVisionOfferPollingState()
    vi.setSystemTime(60_000)
    mocks.capture.mockClear()
    mocks.runtime.liveProgressionComplete = false
    mocks.runtime.manuallyHiddenHud = false
    mocks.runtime.ocrBusy = false
    mocks.runtime.simulatorActive = false
    mocks.runtime.hudCaptureMaskRects = []
    mocks.runtime.hudShoppingDrawerOpen = false
    mocks.runtime.currentPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      autoOcrOnMilestone: true
    }
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      pickedAugmentIds: ['1001']
    })
    mocks.runtime.latestLive = {
      ...mocks.runtime.gameState,
      inGame: true,
      currentLevel: 7,
      gameTimeSec: 220,
      isDead: false
    }
    mocks.runtime.lastOcrScanAt = 0
    mocks.runtime.lastMainWindowShownAt = 60_000
    mocks.runtime.lastLeagueForegroundAt = 60_000

    // Immediately after opening HeroGuide from top HUD: auto-OCR must not run.
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()

    // Returning to League after viewing our own HeroGuide must not wake a 4s foreground-return burst.
    vi.setSystemTime(63_000)
    mocks.runtime.lastLeagueForegroundAt = 63_000
    mocks.runtime.lastOcrScanAt = 62_500
    mocks.runtime.midGameRecovery = createMidGameRecoveryState(60_000, 7)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(mocks.runtime.midGameRecovery.foregroundReturnUntil).toBe(0)

    // If an in-flight capture finishes after the user opened HeroGuide, discard the frame.
    vi.setSystemTime(100_000)
    mocks.runtime.lastMainWindowShownAt = 0
    mocks.runtime.lastOcrScanAt = 0
    let resolveCapture!: (value: ReturnType<typeof observation>) => void
    mocks.capture.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCapture = resolve
        })
    )
    const inflight = tickSpatialOfferRecognition()
    mocks.runtime.lastMainWindowShownAt = 100_050
    const sampleIds = Object.keys(mocks.getBundle().augments).slice(0, 3)
    resolveCapture(observation(sampleIds))
    await inflight
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    mocks.runtime.lastMainWindowShownAt = 0
  })
})

afterEach(() => {
  vi.useRealTimers()
})
