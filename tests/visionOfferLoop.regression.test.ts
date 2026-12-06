import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { applyTrackedPick, createPickTracker, rememberAutoInferredPick, trackOffer } from '../src/main/game/augmentPickTracker'
import { createMidGameRecoveryState } from '../src/main/game/midGameRecovery'
import type { CardSlotAnchor, OcrRecognizeResult } from '../src/shared/types'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn(),
  broadcast: vi.fn()
}))

vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/game/augmentClickObserver', () => ({ syncAugmentClickObserver: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/ocr/augmentOcr', () => ({ captureScreenAndRecognizeAugments: vi.fn() }))
vi.mock('../src/main/window/windowManager', () => ({
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: vi.fn(() => true),
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))

import { handleCurrentOffer, resetVisionOfferPollingState } from '../src/main/game/visionOfferLoop'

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
    hudWindow: null,
    closedOfferMilestones: new Set<number>(),
    closedOfferAt: new Map<number, number>()
  })
  mocks.getBundle.mockReturnValue(bundle)
}

beforeEach(() => {
  vi.clearAllMocks()
  resetVisionOfferPollingState()
  setupOffer()
})

describe('vision offer residual handling', () => {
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
    const refreshed = ['1048', '1205', '1030']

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

afterEach(() => { vi.useRealTimers() })
