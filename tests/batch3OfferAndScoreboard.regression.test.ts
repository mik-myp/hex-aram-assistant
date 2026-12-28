import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardSlotAnchor, OcrRecognizeResult } from '../src/shared/types'
import { hasHudOffer } from '../src/shared/hudProjection'
import { makeGameState, readSeedBundle, verifiedMayhemMode } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn(),
  broadcast: vi.fn(),
  capture: vi.fn(),
  foreground: vi.fn(() => true),
  syncClick: vi.fn()
}))

vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/game/augmentClickObserver', () => ({
  syncAugmentClickObserver: mocks.syncClick
}))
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
  createPickTracker,
  inferredPick,
  isPlausibleShopTransactionForGainedItem,
  recordCardClick,
  trackOffer,
  trackResidual
} from '../src/main/game/augmentPickTracker'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import {
  isGlobalHasteAugment,
  matchUniqueAugmentStatDelta
} from '../src/main/game/augmentStatDelta'
import { removeLiveAugmentPick, undoRemovedLiveAugment } from '../src/main/game/liveAugmentActions'
import { triggerManualHudOcr } from '../src/main/game/manualHudOcr'
import { createMidGameRecoveryState } from '../src/main/game/midGameRecovery'
import { BoardConsensus } from '../src/main/game/scoreboard'
import { handleCurrentOffer, resetVisionOfferPollingState } from '../src/main/game/visionOfferLoop'

const bundle = readSeedBundle()

function makeSlots(
  entries: Array<{ slotIndex: 0 | 1 | 2; augmentId: string }>,
  totalSlots: 2 | 3 | 4 = 3
): CardSlotAnchor[] {
  return entries.map(({ slotIndex, augmentId }) => ({
    slotIndex,
    totalSlots,
    augmentId,
    xRatio: 0.2 + slotIndex * 0.3,
    yRatio: 0.4
  }))
}

function makeObs(
  entries: Array<{ slotIndex: 0 | 1 | 2; augmentId: string }>,
  opts: { confidence?: number; capturedAt?: number; totalSlots?: 2 | 3 | 4 } = {}
): OcrRecognizeResult {
  return {
    success: true,
    matchedAugmentIds: entries.map((e) => e.augmentId),
    cardSlots: makeSlots(entries, opts.totalSlots ?? 3),
    totalSlots: opts.totalSlots ?? 3,
    rawTexts: [],
    confidence: opts.confidence ?? 0.91,
    elapsedMs: 12,
    ...(opts.capturedAt !== undefined ? { capturedAt: opts.capturedAt } : {})
  }
}

function initOpenOffer(entries: Array<{ slotIndex: 0 | 1 | 2; augmentId: string }>): void {
  const slots = makeSlots(entries, 3)
  const ids = entries.map((e) => e.augmentId)
  const state = observeAugmentOffer(
    makeGameState({
      connectionMode: 'live-in-game',
      modeSupport: verifiedMayhemMode(),
      myHeroId: '22',
      currentLevel: 7,
      currentGold: 2000,
      isDead: true,
      liveStats: {
        observedAt: 9_000,
        gameTime: 300,
        stats: { attackRange: 600, critChance: 0, abilityHaste: 20 },
        summonerSpells: ['flash', 'snowball'],
        lastCombatEventAt: null
      }
    }),
    ids,
    slots
  )
  Object.assign(mocks.runtime, {
    gameState: { ...state, offerTotalSlots: 3 },
    latestLive: {
      inGame: true,
      myHeroId: '22',
      currentLevel: 7,
      currentGold: 2000,
      isDead: true,
      currentItemIds: [],
      allyHeroIds: ['22'],
      enemyHeroIds: ['51'],
      enemyPlayers: [],
      isAugmentMilestone: true,
      liveStats: state.liveStats
    },
    pickTracker: trackOffer(createPickTracker(), state, 9_500),
    midGameRecovery: {
      ...createMidGameRecoveryState(9_500),
      lastCompleteOfferAt: entries.length === 3 ? 9_500 : 0
    },
    emptyOfferScans: 0,
    ocrBusy: false,
    simulatorActive: false,
    manuallyHiddenHud: true,
    manualCombatPeekActive: false,
    manualCombatPeekOpenedAt: 0,
    manualCombatPeekUntil: 0,
    manualCombatPeekInteractionActive: false,
    hudWindow: null,
    closedOfferMilestones: new Set<number>(),
    closedOfferAt: new Map<number, number>(),
    currentPrefs: {}
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.foreground.mockReturnValue(true)
  mocks.getBundle.mockReturnValue(bundle)
  resetVisionOfferPollingState()
})

describe('Batch 3 P0/P1 offer loop, scoreboard, and Win32 script regressions', () => {
  it('P0-01: invalidates old click after blank -> 2-card partial -> full 3-card restoration and rejects pre-click blank frames', () => {
    const full = [
      { slotIndex: 0 as const, augmentId: '1048' },
      { slotIndex: 1 as const, augmentId: '1006' },
      { slotIndex: 2 as const, augmentId: '1001' }
    ]
    initOpenOffer(full)
    mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 10_000, 0)

    // Blank frame within grace after click, then intermediate 2-card partial, then full 3-card recovery
    handleCurrentOffer(makeObs([], { capturedAt: 10_100 }), 10_100)
    expect(hasHudOffer(mocks.runtime.gameState)).toBe(true)
    handleCurrentOffer(makeObs(full.slice(0, 2), { capturedAt: 10_300 }), 10_350)
    handleCurrentOffer(makeObs(full, { capturedAt: 10_600 }), 10_650)
    expect(mocks.runtime.pickTracker.click).toBeUndefined()

    // Offer later disappears without a fresh click -> must NOT record 1048
    handleCurrentOffer(makeObs([], { capturedAt: 11_300 }), 11_350)
    handleCurrentOffer(makeObs([], { capturedAt: 11_700 }), 11_750)
    expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1048')

    // Also verify when blank frame occurs after grace (>180ms) and full offer reappears -> retracted!
    initOpenOffer(full)
    mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 20_000, 0)
    handleCurrentOffer(makeObs([], { capturedAt: 20_300 }), 20_350)
    handleCurrentOffer(makeObs(full.slice(0, 2), { capturedAt: 20_600 }), 20_650)
    handleCurrentOffer(makeObs(full, { capturedAt: 20_900 }), 20_950)
    expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1048')

    // Second check: blank frame captured BEFORE click.at cannot satisfy closure
    initOpenOffer(full)
    mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 15_000, 0)
    handleCurrentOffer(makeObs([], { capturedAt: 14_800 }), 15_100)
    expect(hasHudOffer(mocks.runtime.gameState)).toBe(true)
    handleCurrentOffer(makeObs([], { capturedAt: 14_900 }), 15_200)
    expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1048')
  })

  it.each([0.45, 0.91])(
    'P0-02: invalidates pending left click when card shifts into a previously empty right slot (confidence=%s)',
    (confidence) => {
      initOpenOffer([
        { slotIndex: 0, augmentId: '1048' },
        { slotIndex: 1, augmentId: '1006' }
      ])
      mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 10_000, 0)

      handleCurrentOffer(
        makeObs(
          [
            { slotIndex: 1, augmentId: '1006' },
            { slotIndex: 2, augmentId: '1048' }
          ],
          { confidence, capturedAt: 10_400 }
        ),
        10_450
      )
      expect(mocks.runtime.pickTracker.click).toBeUndefined()

      handleCurrentOffer(makeObs([], { capturedAt: 10_800 }), 10_850)
      handleCurrentOffer(makeObs([], { capturedAt: 11_200 }), 11_250)
      expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1048')
    }
  )

  it('P0-03: stable Tab scoreboard revokes falsified auto-inferred pick and recovers true holdings despite incomplete earlier round', () => {
    const initial = makeGameState({
      connectionMode: 'live-in-game',
      modeSupport: verifiedMayhemMode(),
      myHeroId: '99',
      currentLevel: 7,
      pickedAugmentIds: ['1048'],
      pickedAugments: [
        {
          augmentId: '1048',
          milestone: 7,
          source: 'auto-inferred',
          confidence: 0.86,
          evidence: '只读点击落点与选卡闭合吻合',
          pickedAt: 10_000,
          offerId: 'offer-partial-7',
          roundId: 'offer-partial-7',
          candidateIds: ['1048', '1006']
        }
      ],
      pickRounds: [
        {
          roundId: 'offer-partial-7',
          offerId: 'offer-partial-7',
          milestone: 7,
          candidateIds: ['1048', '1006'],
          complete: false
        }
      ]
    })

    const consensus = new BoardConsensus()
    const reading = ['1030', '1006', undefined, undefined, undefined, undefined]
    const first = consensus.sample(initial, reading, 20_000)
    expect(first).toBe(initial)
    const second = consensus.sample(first, reading, 20_250)
    expect(second.pickedAugmentIds).toEqual(['1030', '1006'])
    expect(second.pickedAugments?.every((row) => row.source === 'scoreboard')).toBe(true)
    expect(second.pickedAugments?.every((row) => row.confidence === 0.98)).toBe(true)
  })

  it('P0-04: rejects Wooglet gift verification on Shadowflame undo or sell+buy Rod while keeping genuine free Rod gift', () => {
    // Undo Shadowflame (4645) -> Rod (1058) + Alternator (3145) + 900g refund
    expect(
      isPlausibleShopTransactionForGainedItem(
        bundle,
        '1058',
        ['3157', '4645'],
        ['3157', '1058', '3145'],
        900
      )
    ).toBe(true)

    // Sell Zhonya (3157) and buy Rod (1058)
    expect(isPlausibleShopTransactionForGainedItem(bundle, '1058', ['3157'], ['1058'], 1075)).toBe(
      true
    )

    // Genuine free Rod gift (no lost items, passive gold +10, including 2nd Rod)
    expect(
      isPlausibleShopTransactionForGainedItem(
        bundle,
        '1058',
        ['3157', '1058'],
        ['3157', '1058', '1058'],
        10
      )
    ).toBe(false)

    // End-to-end inferredPick check on Shadowflame undo with Wooglet's Witchcap candidate
    const woogletId = Object.keys(bundle.augments).find((id) =>
      bundle.augments[id].name.includes('沃格勒特')
    )
    expect(woogletId).toBeTruthy()
    const before = observeAugmentOffer(
      makeGameState({
        connectionMode: 'live-in-game',
        modeSupport: verifiedMayhemMode(),
        myHeroId: '99',
        currentLevel: 7,
        currentGold: 2000,
        currentItemIds: ['3157', '4645']
      }),
      [woogletId!, '1006', '1001'],
      []
    )
    const tracker = { ...trackOffer(createPickTracker(), before, 10_000), dismissedAt: 10_500 }
    const afterUndo = {
      ...before,
      currentGold: 2900,
      currentItemIds: ['3157', '1058', '3145']
    }
    expect(inferredPick(bundle, afterUndo, tracker, 11_000)).toBeNull()
  })

  it('P0-08: exits stuck high-confidence alternating partial frames well before 90s so death shopping is unblocked', () => {
    const full = [
      { slotIndex: 0 as const, augmentId: '1048' },
      { slotIndex: 1 as const, augmentId: '1006' },
      { slotIndex: 2 as const, augmentId: '1001' }
    ]
    initOpenOffer(full)
    let now = 10_000
    for (let i = 0; i < 20; i++) {
      now += 900
      const pair = i % 2 === 0 ? [full[0], full[1]] : [full[1], full[2]]
      handleCurrentOffer(makeObs(pair, { confidence: 0.91, capturedAt: now }), now)
      if (!hasHudOffer(mocks.runtime.gameState)) break
    }
    expect(hasHudOffer(mocks.runtime.gameState)).toBe(false)
    expect(now - 10_000).toBeLessThan(20_000)
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })

  it('P0-09: rejects Bread series local-ability haste from stat-delta API verification and residual 0.88 boost', () => {
    for (const breadId of ['1103', '1150', '1151']) {
      expect(isGlobalHasteAugment(bundle, breadId)).toBe(false)
      expect(
        matchUniqueAugmentStatDelta(
          bundle,
          [breadId, '1048', '1006'],
          { abilityHaste: 20, critChance: 0, maxHealth: 1000 },
          { abilityHaste: 120, critChance: 0, maxHealth: 1000 }
        )
      ).toBeNull()
    }
    const baseState = observeAugmentOffer(
      makeGameState({
        connectionMode: 'live-in-game',
        modeSupport: verifiedMayhemMode(),
        myHeroId: '99',
        currentLevel: 7,
        liveStats: {
          observedAt: 9_000,
          gameTime: 300,
          stats: { abilityHaste: 20, critChance: 0, maxHealth: 1000 },
          summonerSpells: [],
          lastCombatEventAt: null
        }
      }),
      ['1103', '1048', '1006'],
      []
    )
    let tracker = trackOffer(createPickTracker(), baseState, 9_500)
    tracker = trackResidual(tracker, ['1103'], 10_000)
    tracker = trackResidual(tracker, ['1103'], 10_500)
    tracker = { ...tracker, dismissedAt: 10_800 }
    const afterJump = {
      ...baseState,
      liveStats: {
        observedAt: 11_000,
        gameTime: 302,
        stats: { abilityHaste: 120, critChance: 0, maxHealth: 1000 },
        summonerSpells: [],
        lastCombatEventAt: null
      }
    }
    const inferred = inferredPick(bundle, afterJump, tracker, 11_000)
    expect(inferred?.confidence ?? 0).toBeLessThan(0.82)
  })

  it('P1-01: invalidates pending click and refuses stale offer publication when manual OCR loses foreground mid-scan', async () => {
    initOpenOffer([
      { slotIndex: 0, augmentId: '1048' },
      { slotIndex: 1, augmentId: '1006' },
      { slotIndex: 2, augmentId: '1001' }
    ])
    mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 10_000, 0)
    // Foreground before capture, lost by the time capture finishes
    mocks.foreground.mockReturnValueOnce(true).mockReturnValueOnce(false)
    mocks.capture.mockResolvedValue(
      makeObs([
        { slotIndex: 0, augmentId: '1205' },
        { slotIndex: 1, augmentId: '1030' },
        { slotIndex: 2, augmentId: '1006' }
      ])
    )
    await triggerManualHudOcr()
    expect(mocks.runtime.pickTracker.click).toBeUndefined()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['1048', '1006', '1001'])
  })

  it('P1-02: tracks residual continuity by capture timestamp so frames captured 2.7s apart never trigger consecutive residual', () => {
    let tracker = { ...createPickTracker(), candidateIds: ['1048', '1006', '1001'] }
    tracker = trackResidual(tracker, ['1048'], 10_000)
    expect(tracker.residualFrames).toBe(1)
    // Captured 2.7s later (even if OCR finished 220ms after previous completion)
    tracker = trackResidual(tracker, ['1048'], 12_700)
    expect(tracker.residualFrames).toBe(1)
    // Genuine consecutive capture 500ms later
    tracker = trackResidual(tracker, ['1048'], 13_200)
    expect(tracker.residualFrames).toBe(2)
  })

  it('P1-03: preserves removedAugment undo eligibility across iconless/unreadable scoreboard frames until restored', () => {
    const initial = makeGameState({
      connectionMode: 'live-in-game',
      modeSupport: verifiedMayhemMode(),
      myHeroId: '22',
      currentLevel: 7,
      pickedAugmentIds: ['1048', '1006'],
      pickedAugments: [
        {
          augmentId: '1048',
          milestone: 3,
          source: 'scoreboard',
          confidence: 0.98,
          evidence: '计分板',
          pickedAt: 5_000,
          boardSlot: 0
        },
        {
          augmentId: '1006',
          milestone: 7,
          source: 'scoreboard',
          confidence: 0.98,
          evidence: '计分板',
          pickedAt: 9_000,
          boardSlot: 1
        }
      ]
    })
    Object.assign(mocks.runtime, {
      gameState: initial,
      pickTracker: createPickTracker()
    })

    const afterRemove = removeLiveAugmentPick('1048')
    expect(afterRemove.removedAugment?.id).toBe('1048')
    const token = afterRemove.removedAugment!.token

    // Multiple iconless & unreadable scoreboard frames must NOT destroy the undo token
    const consensus = new BoardConsensus()
    let state = afterRemove
    const emptyRead = [undefined, undefined, undefined, undefined, undefined, undefined]
    const noisyRead = [null, '1006', undefined, undefined, undefined, undefined]
    state = consensus.sample(state, emptyRead, 20_000)
    state = consensus.sample(state, emptyRead, 20_200)
    state = consensus.sample(state, noisyRead, 20_400)
    state = consensus.sample(state, noisyRead, 20_600)
    expect(state.removedAugment?.token).toBe(token)

    mocks.runtime.gameState = state
    const restored = undoRemovedLiveAugment(token)
    expect(restored.pickedAugmentIds).toEqual(['1048', '1006'])
    expect(restored.removedAugment).toBeUndefined()
  })
})
