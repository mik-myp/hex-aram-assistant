import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardSlotAnchor, OcrRecognizeResult } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { observeAugmentOffer, dismissAugmentOffer } from '../src/main/game/augmentSelection'
import {
  applyTrackedPick,
  closeTrackedOffer,
  createPickTracker,
  inferredPick,
  recordCardClick,
  rememberAutoInferredPick,
  retractOverlappingAutoPick,
  trackOffer
} from '../src/main/game/augmentPickTracker'
import { createMidGameRecoveryState } from '../src/main/game/midGameRecovery'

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
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({
  hasCompiledIconFingerprint: vi.fn(() => true)
}))
vi.mock('../src/main/window/windowManager', () => ({
  isLeagueCurrentlyForeground: () => true,
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))

import {
  handleCurrentOffer,
  hasPendingAugmentForLevel,
  resetVisionOfferPollingState,
  tickSpatialOfferRecognition
} from '../src/main/game/visionOfferLoop'

function slots(ids: string[]): CardSlotAnchor[] {
  return ids.map((augmentId, index) => ({
    slotIndex: index as 0 | 1 | 2,
    totalSlots: 3,
    augmentId,
    xRatio: 0.2 + index * 0.3,
    yRatio: 0.4
  }))
}

function observation(ids: string[], confidence = 0.95): OcrRecognizeResult {
  return {
    success: ids.length > 0,
    matchedAugmentIds: ids,
    cardSlots: slots(ids),
    totalSlots: 3,
    rawTexts: [],
    confidence,
    elapsedMs: 1
  }
}

function setupPolling(level: number, pickedAugmentIds: string[], now: number): void {
  const state = makeGameState({
    connectionMode: 'live-in-game',
    currentLevel: level,
    pickedAugmentIds
  })
  Object.assign(mocks.runtime, {
    gameState: state,
    pickTracker: trackOffer(createPickTracker(), state, now),
    midGameRecovery: createMidGameRecoveryState(0),
    emptyOfferScans: 0,
    manuallyHiddenHud: false,
    hudWindow: null,
    closedOfferMilestones: new Set<number>(),
    closedOfferAt: new Map<number, number>(),
    simulatorActive: false,
    ocrBusy: false,
    latestLive: { ...state, inGame: true, currentLevel: level, isDead: false },
    lastOcrScanAt: 0,
    lastRespawnedAt: 0,
    currentPrefs: { autoOcrOnMilestone: true, ocrEngineMode: 'auto' },
    hudCaptureMaskRects: []
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(10_000)
  vi.clearAllMocks()
  resetVisionOfferPollingState()
  mocks.capture.mockResolvedValue(observation([]))
  mocks.getBundle.mockReturnValue(readSeedBundle())
})

afterEach(() => vi.useRealTimers())

describe('Batch 6 augment pick stability', () => {
  it('keeps a valid click and frozen baselines when an active offer grows from two cards to three', () => {
    const initial = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 7, currentGold: 1000 }),
      ['1048', '2087'],
      slots(['1048', '2087'])
    )
    const tracker = trackOffer(createPickTracker(), initial, 10_000)
    const click = { augmentId: '2087', at: 10_200 }
    const frozen = {
      ...tracker,
      click,
      firstMissingAt: 10_500,
      rerolledSlots: { 0: { oldAugmentId: '1048', at: 10_100 } },
      lastAutoInferredPick: {
        augmentId: '1310',
        milestone: 3,
        offerId: 'prior',
        candidateIds: ['1310', '1006', '1001'],
        at: 9000,
        source: 'auto-inferred' as const
      }
    }
    const expanded = observeAugmentOffer(initial, ['1048', '2087', '1310'], slots(['1048', '2087']))

    const updated = trackOffer(frozen, expanded, 10_600)

    expect(updated.offerId).not.toBe(tracker.offerId)
    expect(updated.click).toEqual(click)
    expect(updated.baseline).toBe(tracker.baseline)
    expect(updated.preDismissBaseline).toBe(tracker.preDismissBaseline)
    expect(updated.firstMissingAt).toBe(10_500)
    expect(updated.rerolledSlots?.[0]).toEqual({ oldAugmentId: '1048', at: 10_100 })
    expect(updated.lastAutoInferredPick).toBe(frozen.lastAutoInferredPick)
    expect(
      closeTrackedOffer(
        readSeedBundle(),
        expanded,
        { ...updated, dismissedAt: 10_700 },
        10_700
      ).pickedAugments?.at(-1)
    ).toMatchObject({ augmentId: '2087', source: 'auto-inferred' })
  })

  it.each([
    ['fresh unrelated offer', ['1205', '1041', '1312']],
    ['one unpicked card returns', ['2087', '1205', '1312']]
  ])('records a second same-milestone choice when %s', (_caseName, nextIds) => {
    const bundle = readSeedBundle()
    const firstIds = ['1048', '2087', '1310']
    const firstState = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 }),
      firstIds,
      slots(firstIds)
    )
    const previousPick = {
      augmentId: '1048',
      milestone: 3,
      source: 'auto-inferred' as const,
      confidence: 0.86,
      evidence: 'click',
      pickedAt: 10_000
    }
    const pickedState = applyTrackedPick(firstState, previousPick)
    const oldTracker = rememberAutoInferredPick(
      trackOffer(createPickTracker(), firstState, 9000),
      previousPick,
      'first-offer',
      firstIds
    )
    const retracted = retractOverlappingAutoPick(pickedState, oldTracker, nextIds, 3, 12_000)

    expect(retracted.retracted).toBe(false)
    expect(retracted.state.pickedAugmentIds).toContain('1048')

    const nextState = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 }),
      nextIds,
      slots(nextIds)
    )
    const nextTracker = {
      ...trackOffer(oldTracker, nextState, 11_000),
      dismissedAt: 11_500,
      click: { augmentId: '1205', at: 11_200 },
      firstMissingAt: 11_300
    }
    expect(inferredPick(bundle, nextState, nextTracker, 12_000)).toMatchObject({
      augmentId: '1205',
      source: 'auto-inferred'
    })
  })

  it('still suppresses duplicate inference for the same offer and retracts a two-card reroll overlap', () => {
    const bundle = readSeedBundle()
    const ids = ['1048', '2087']
    const state = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 }),
      ids,
      slots(ids)
    )
    const first = {
      augmentId: '1048',
      milestone: 3,
      source: 'auto-inferred' as const,
      confidence: 0.86,
      evidence: 'click',
      pickedAt: 10_000
    }
    const tracker = {
      ...rememberAutoInferredPick(
        trackOffer(createPickTracker(), state, 9000),
        first,
        'same-offer',
        ids
      ),
      offerId: 'same-offer',
      dismissedAt: 10_500,
      click: { augmentId: '2087', at: 10_400 },
      firstMissingAt: 10_450
    }
    expect(inferredPick(bundle, state, tracker, 11_000)).toBeNull()
    const pickedState = applyTrackedPick(state, first)
    expect(
      retractOverlappingAutoPick(pickedState, tracker, ['2087', '1205'], 3, 11_000).retracted
    ).toBe(true)
  })

  it.each([true, false])(
    'publishes a high confidence reroll replacement on the first frame (complete=%s)',
    (complete) => {
      const originalIds = ['1048', '1006', '1001']
      const original = observeAugmentOffer(
        makeGameState({ connectionMode: 'live-in-game', currentLevel: 7 }),
        originalIds,
        slots(originalIds)
      )
      Object.assign(mocks.runtime, {
        gameState: { ...original, offerTotalSlots: 3 },
        pickTracker: {
          ...trackOffer(createPickTracker(), original, 9000),
          lastRerollClickAt: 10_000,
          rerolledSlots: { 0: { oldAugmentId: '1048', at: 10_000 } }
        },
        midGameRecovery: { ...createMidGameRecoveryState(0), lastCompleteOfferAt: 9990 },
        emptyOfferScans: 0,
        manuallyHiddenHud: true,
        closedOfferMilestones: new Set<number>(),
        closedOfferAt: new Map<number, number>()
      })

      handleCurrentOffer(observation(complete ? ['1205', '1006', '1001'] : ['1205'], 0.8), 10_100)

      expect(
        mocks.runtime.gameState.cardSlots.map((slot: CardSlotAnchor) => slot.augmentId)
      ).toEqual(['1205', '1006', '1001'])
      expect(mocks.runtime.pickTracker.rerolledSlots?.[0]).toBeUndefined()
      expect(mocks.broadcast).toHaveBeenCalled()
      mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1205', 10_150)
      handleCurrentOffer(observation([]), 10_350)
      expect(mocks.runtime.gameState.pickedAugments?.at(-1)).toMatchObject({
        augmentId: '1205',
        source: 'auto-inferred'
      })
    }
  )

  it('expires reroll slot guards at 2500ms and drops stale clicks during active offer updates', () => {
    const ids = ['1048', '2087']
    const original = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game' }),
      ids,
      slots(ids)
    )
    const tracker = {
      ...trackOffer(createPickTracker(), original, 9000),
      click: { augmentId: '1048', at: 10_200 },
      rerolledSlots: { 0: { oldAugmentId: '1048', at: 10_000 } }
    }
    const expanded = observeAugmentOffer(
      original,
      ['1048', '2087', '1310'],
      slots(['1048', '2087', '1310'])
    )
    const guarded = trackOffer(tracker, expanded, 12_500)
    expect(guarded.click).toBeUndefined()
    expect(guarded.rerolledSlots?.[0]).toBeDefined()
    expect(trackOffer(tracker, expanded, 12_501).rerolledSlots).toEqual({})
  })

  it('scans a distinct next offer after the 6-second recovery interval following dismissal protection', async () => {
    vi.setSystemTime(100_000)
    setupPolling(7, ['1048'], 100_000)
    mocks.runtime.closedOfferAt.set(7, 99_300)
    mocks.runtime.midGameRecovery = {
      ...mocks.runtime.midGameRecovery,
      bootstrapUntil: 0,
      deathRecoveryUntil: 0,
      pendingEvidenceUntil: 0
    }
    mocks.runtime.lastOcrScanAt = 94_000
    mocks.capture.mockResolvedValue(observation(['1205', '1041', '1312']))

    vi.setSystemTime(99_999)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    vi.setSystemTime(100_000)
    await tickSpatialOfferRecognition()

    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['1205', '1041', '1312'])
  })

  it('allows a fresh second offer at the 10-second closed-milestone interval and ignores an afterimage', async () => {
    vi.setSystemTime(21_000)
    const firstIds = ['1048', '1006', '1001']
    const state = dismissAugmentOffer(
      observeAugmentOffer(
        makeGameState({
          connectionMode: 'live-in-game',
          currentLevel: 7,
          pickedAugmentIds: ['1205']
        }),
        firstIds,
        slots(firstIds)
      )
    )
    const prior = {
      augmentId: '1048',
      milestone: 7,
      source: 'auto-inferred' as const,
      confidence: 0.86,
      evidence: 'click',
      pickedAt: 20_000
    }
    Object.assign(mocks.runtime, {
      gameState: state,
      pickTracker: rememberAutoInferredPick(
        { ...trackOffer(createPickTracker(), state, 19_000), dismissedAt: 20_000 },
        prior,
        'closed-offer',
        firstIds
      ),
      midGameRecovery: createMidGameRecoveryState(0),
      emptyOfferScans: 0,
      manuallyHiddenHud: false,
      hudWindow: null,
      closedOfferMilestones: new Set([7]),
      closedOfferAt: new Map([[7, 20_000]]),
      simulatorActive: false,
      ocrBusy: false,
      latestLive: { ...makeGameState(), ...state, inGame: true, currentLevel: 7, isDead: false },
      lastOcrScanAt: 20_000,
      lastRespawnedAt: 0,
      currentPrefs: { autoOcrOnMilestone: true, ocrEngineMode: 'auto' },
      hudCaptureMaskRects: []
    })
    mocks.runtime.midGameRecovery = {
      ...mocks.runtime.midGameRecovery,
      bootstrapUntil: 0,
      deathRecoveryUntil: 0,
      pendingEvidenceUntil: 0
    }
    mocks.capture
      .mockResolvedValueOnce(observation(firstIds))
      .mockResolvedValueOnce(observation(['1205', '1041', '1312']))
      .mockResolvedValueOnce(observation(['1205', '1041', '1312']))

    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    vi.setSystemTime(30_000)
    await tickSpatialOfferRecognition()
    vi.setSystemTime(40_000)
    await tickSpatialOfferRecognition()
    vi.setSystemTime(40_700)
    await tickSpatialOfferRecognition()

    expect(mocks.runtime.gameState.cardSlots.map((slot: CardSlotAnchor) => slot.augmentId)).toEqual(
      ['1205', '1041', '1312']
    )
    expect(mocks.broadcast).toHaveBeenCalled()
  })

  it('detects an unclosed milestone at the 3.5-second cold interval and confirms pending opens after 700ms', async () => {
    expect(hasPendingAugmentForLevel(3, 0)).toBe(true)
    expect(hasPendingAugmentForLevel(7, 1)).toBe(true)
    expect(hasPendingAugmentForLevel(11, 2)).toBe(true)
    expect(hasPendingAugmentForLevel(15, 3)).toBe(true)
    expect(hasPendingAugmentForLevel(7, 2)).toBe(false)

    vi.setSystemTime(100_000)
    setupPolling(7, ['1048'], 100_000)
    mocks.runtime.midGameRecovery.bootstrapUntil = 0
    mocks.runtime.lastOcrScanAt = 96_501
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    vi.setSystemTime(100_001)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()

    resetVisionOfferPollingState()
    vi.clearAllMocks()
    vi.setSystemTime(116_000)
    setupPolling(3, [], 110_000)
    mocks.capture.mockResolvedValue(observation(['1048', '1006', '1001'], 0.7))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    vi.setSystemTime(116_699)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
    vi.setSystemTime(116_700)
    mocks.capture.mockResolvedValue(observation(['1048', '1006', '1001'], 0.95))
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(3)
    expect(mocks.runtime.midGameRecovery.pendingEvidenceUntil).toBeGreaterThan(Date.now())

    const bundle = readSeedBundle()
    const pendingState = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game' }),
      ['1048', '1006', '1001'],
      slots(['1048', '1006', '1001'])
    )
    const pending = closeTrackedOffer(
      bundle,
      pendingState,
      { ...trackOffer(createPickTracker(), pendingState, 110_000), dismissedAt: 111_000 },
      111_000
    )
    expect(pending.pendingAugmentConfirmation).toMatchObject({ createdAt: 111_000 })
    expect(pending.pendingAugmentConfirmation?.expiresAt).toBeUndefined()
  })

  it('matches stat deltas when the player only rearranges inventory slots', () => {
    const bundle = readSeedBundle()
    bundle.augments['1048'].desc = '获得40法术强度'
    bundle.augments['2087'].desc = '获得25攻击力'
    bundle.augments['1310'].desc = '获得25护甲'
    const ids = ['1048', '2087', '1310']
    const before = observeAugmentOffer(
      makeGameState({
        connectionMode: 'live-in-game',
        currentLevel: 3,
        currentItemIds: ['3031', '3094'],
        liveStats: {
          observedAt: 1000,
          gameTime: 300,
          stats: { attackRange: 600, abilityPower: 0 },
          summonerSpells: [],
          lastCombatEventAt: null
        }
      }),
      ids,
      slots(ids)
    )
    const tracker = { ...trackOffer(createPickTracker(), before, 9000), dismissedAt: 10_000 }
    const after = {
      ...before,
      currentItemIds: ['3094', '3031'],
      liveStats: {
        ...before.liveStats!,
        observedAt: 10_500,
        stats: { ...before.liveStats!.stats, abilityPower: 40 }
      }
    }

    expect(inferredPick(bundle, after, tracker, 10_500)).toMatchObject({
      augmentId: '1048',
      source: 'api-verified'
    })
  })

  it('retains exact gold and kill-event signals throughout the post-dismiss window', () => {
    const bundle = readSeedBundle()
    const id = '1319'
    bundle.augmentEffects = { ...bundle.augmentEffects, [id]: { grantsGold: 250 } }
    const ids = [id, '1048', '2087']
    const base = makeGameState({
      connectionMode: 'live-in-game',
      currentLevel: 7,
      myHeroId: '22',
      currentGold: 1200,
      currentItemIds: [],
      liveStats: {
        observedAt: 9000,
        gameTime: 300,
        stats: { attackRange: 600, abilityPower: 0 },
        summonerSpells: [],
        lastCombatEventAt: 290
      }
    })
    const offered = observeAugmentOffer(base, ids, slots(ids))
    const tracker = { ...trackOffer(createPickTracker(), offered, 9000), dismissedAt: 10_000 }
    const after = {
      ...offered,
      currentGold: 1450,
      liveStats: {
        ...offered.liveStats!,
        observedAt: 14_999,
        gameTime: 300,
        lastCombatEventAt: 290
      }
    }

    expect(inferredPick(bundle, after, tracker, 14_999)).toMatchObject({
      augmentId: id,
      source: 'auto-inferred'
    })
    expect(inferredPick(bundle, after, tracker, 15_001)).toBeNull()
    expect(
      inferredPick(
        bundle,
        { ...after, liveStats: { ...after.liveStats!, lastCombatEventAt: 350 } },
        tracker,
        14_999
      )
    ).toBeNull()
  })
})
