import { describe, expect, it } from 'vitest'
import {
  CLICK_OFFER_GRACE_MS,
  COMPLETE_OFFER_GRACE_MS,
  createMidGameRecoveryState,
  clearRecoveryHotWindow,
  clearBootstrapHotWindow,
  clearClosedOfferRecovery,
  beginDeathOfferRecovery,
  beginPendingOfferEvidence,
  findMissingOfferSlots,
  isRecoveryHotWindow,
  observeMidGameProgress,
  recordOfferMiss,
  recordPartialOfferObservation,
  recordPartialOfferFrame,
  resolveOfferSlotCount,
  shouldPublishEmptyPartialOffer,
  shouldPublishPartialOffer,
  shouldRetainOfferAfterMiss
} from '../src/main/game/midGameRecovery'
import {
  createOcrSlotRecoveryPlan,
  DEFAULT_OCR_ALIASES,
  normalizeOcrAlias,
  preprocessRecoveryBgra
} from '../src/main/ocr/ocrSlotRecovery'
import { maskHudPixelsFromCapture } from '../src/main/ocr/ocrCaptureMask'
import { mergeIconAndOcrPasses } from '../src/main/ocr/iconFusionPass'
import type { IconBandMatchPass } from '../src/main/ocr/iconFusionPass'

describe('mid-game recovery windows', () => {
  it('bounds the opening bootstrap to 25 seconds', () => {
    const now = 10_000
    const start = observeMidGameProgress(createMidGameRecoveryState(now, 2), {
      now,
      level: 2,
      currentItemIds: [],
      enteredNewMatch: true
    })
    expect(start.bootstrapUntil).toBe(now + 25_000)
    expect(isRecoveryHotWindow(start, now + 24_999)).toBe(true)
    expect(isRecoveryHotWindow(start, now + 25_000)).toBe(false)
  })

  it.each([3, 7, 11, 15])(
    'starts the opening bootstrap when first observing a match at level %i',
    (level) => {
      const now = 10_000
      const start = observeMidGameProgress(createMidGameRecoveryState(now, level), {
        now,
        level,
        currentItemIds: [],
        enteredNewMatch: true
      })
      expect(start).toMatchObject({ bootstrapUntil: now + 25_000, progressHotUntil: 0 })
      expect(isRecoveryHotWindow(start, now)).toBe(true)
    }
  )

  it('keeps the level-3 opening bootstrap until the first offer closes', () => {
    const now = 10_000
    const start = observeMidGameProgress(createMidGameRecoveryState(now, 3), {
      now,
      level: 3,
      currentItemIds: [],
      enteredNewMatch: true
    })
    expect(start.bootstrapUntil).toBe(now + 25_000)
    expect(clearClosedOfferRecovery(start, 3).bootstrapUntil).toBe(0)
    expect(isRecoveryHotWindow(start, now + 24_999)).toBe(true)
    expect(isRecoveryHotWindow(start, now + 25_000)).toBe(false)
  })

  it.each([3, 4])(
    'preserves bootstrap and starts the capped level-3 progress budget when level 2 progresses to %i',
    (level) => {
      const now = 10_000
      const start = observeMidGameProgress(createMidGameRecoveryState(now, 2), {
        now,
        level: 2,
        currentItemIds: [],
        enteredNewMatch: true
      })
      expect(isRecoveryHotWindow(start, now + 999)).toBe(true)
      const reachedThree = observeMidGameProgress(start, {
        now: now + 1_000,
        level,
        currentItemIds: []
      })
      expect(reachedThree).toMatchObject({
        bootstrapUntil: now + 25_000,
        progressHotUntil: now + 26_000
      })
      expect(isRecoveryHotWindow(reachedThree, now + 25_999)).toBe(true)
      const closed = clearClosedOfferRecovery(reachedThree, 3)
      expect(closed.bootstrapUntil).toBe(0)
      expect(closed.progressHotUntil).toBe(0)
    }
  )

  it('renews the 25-second progress window only upon crossing an augment milestone', () => {
    const now = 10_000
    const start = observeMidGameProgress(createMidGameRecoveryState(now, 6, ['1001', '1002']), {
      now,
      level: 7,
      currentItemIds: ['1001', '1002']
    })
    expect(start).toMatchObject({ bootstrapUntil: 0, progressHotUntil: now + 25_000 })
    expect(isRecoveryHotWindow(start, now + 24_999)).toBe(true)
    expect(isRecoveryHotWindow(start, now + 25_000)).toBe(false)

    const levelUp = observeMidGameProgress(start, {
      now: now + 20_000,
      level: 8,
      currentItemIds: ['1001', '1002']
    })
    expect(levelUp.progressHotUntil).toBe(start.progressHotUntil)
    const milestone = observeMidGameProgress(levelUp, {
      now: now + 21_000,
      level: 11,
      currentItemIds: ['1001', '1002']
    })
    expect(milestone).toMatchObject({ bootstrapUntil: 0, progressHotUntil: now + 46_000 })
    const largePurchase = observeMidGameProgress(levelUp, {
      now: now + 25_000,
      level: 8,
      currentItemIds: ['1001', '3002']
    })
    expect(largePurchase.progressHotUntil).toBe(start.progressHotUntil)
    const reordered = observeMidGameProgress(largePurchase, {
      now: now + 26_000,
      level: 8,
      currentItemIds: ['3002', '1001']
    })
    expect(reordered.progressHotUntil).toBe(largePurchase.progressHotUntil)
  })

  it.each([
    [6, 7],
    [10, 11],
    [14, 15],
    [2, 7],
    [6, 11],
    [10, 15]
  ])(
    'renews across milestone levels %i -> %i, including +1 level jumps',
    (previousLevel, level) => {
      const previous = createMidGameRecoveryState(1_000, previousLevel)
      expect(
        observeMidGameProgress(previous, { now: 2_000, level, currentItemIds: [] })
      ).toMatchObject({ bootstrapUntil: 0, progressHotUntil: 27_000 })
    }
  )

  it('does not renew a milestone recovery window after a transient level rollback', () => {
    const beforeMilestone = createMidGameRecoveryState(1_000, 6)
    const atMilestone = observeMidGameProgress(beforeMilestone, {
      now: 2_000,
      level: 7,
      currentItemIds: []
    })
    const rolledBack = observeMidGameProgress(atMilestone, {
      now: 30_000,
      level: 6,
      currentItemIds: []
    })
    const recovered = observeMidGameProgress(rolledBack, {
      now: 31_000,
      level: 7,
      currentItemIds: []
    })

    expect(rolledBack.lastLevel).toBe(7)
    expect(recovered.progressHotUntil).toBe(atMilestone.progressHotUntil)
    expect(isRecoveryHotWindow(recovered, 31_000)).toBe(false)
  })

  it('allows one bounded death or respawn recovery attempt per augment milestone', () => {
    const initial = createMidGameRecoveryState(0, 7)
    const deathAttempt = beginDeathOfferRecovery(initial, 7, 12_000)
    expect(deathAttempt.deathRecoveryUntil).toBe(24_000)
    expect(isRecoveryHotWindow(deathAttempt, 23_999)).toBe(true)
    expect(isRecoveryHotWindow(deathAttempt, 24_000)).toBe(false)
    expect(beginDeathOfferRecovery(deathAttempt, 7, 30_000)).toBe(deathAttempt)
    const nextMilestone = beginDeathOfferRecovery(deathAttempt, 11, 31_000)
    expect(nextMilestone.deathRecoveryMilestone).toBe(11)
    expect(nextMilestone.deathRecoveryUntil).toBe(43_000)
  })

  it('allows one bounded candidate recovery attempt per augment milestone', () => {
    const initial = createMidGameRecoveryState(0, 7)
    const candidate = beginPendingOfferEvidence(initial, 7, 1_000)
    expect(candidate.pendingEvidenceUntil).toBe(13_000)
    expect(beginPendingOfferEvidence(candidate, 7, 7_000)).toBe(candidate)
    expect(beginPendingOfferEvidence(candidate, 7, 14_000)).toBe(candidate)
    expect(isRecoveryHotWindow(candidate, 12_999)).toBe(true)
    expect(isRecoveryHotWindow(candidate, 13_000)).toBe(false)
    expect(beginPendingOfferEvidence(candidate, 11, 15_000)).toMatchObject({
      pendingEvidenceMilestone: 11,
      pendingEvidenceUntil: 27_000
    })
  })

  it('clears a completed recovery hot window immediately', () => {
    const progress = observeMidGameProgress(createMidGameRecoveryState(0, 6), {
      now: 1_000,
      level: 7,
      currentItemIds: []
    })
    const death = beginDeathOfferRecovery(progress, 7, 2_000)
    const active = beginPendingOfferEvidence(death, 7, 3_000)
    const closed = clearRecoveryHotWindow(active)
    expect(closed).toMatchObject({
      bootstrapUntil: 0,
      progressHotUntil: 0,
      deathRecoveryUntil: 0,
      pendingEvidenceUntil: 0
    })
    expect(isRecoveryHotWindow(closed, 3_000)).toBe(false)
    expect(beginDeathOfferRecovery(closed, 7, 3_000)).toBe(closed)
    expect(beginPendingOfferEvidence(closed, 7, 3_000)).toBe(closed)
  })

  it('ends bootstrap after the first closed offer while preserving death recovery state', () => {
    const started = observeMidGameProgress(createMidGameRecoveryState(0), {
      now: 1_000,
      level: 2,
      currentItemIds: [],
      enteredNewMatch: true
    })
    const death = beginDeathOfferRecovery(started, 3, 2_000)
    const candidate = beginPendingOfferEvidence(death, 3, 3_000)
    const afterFirstClosure = clearBootstrapHotWindow(candidate)
    expect(afterFirstClosure).toMatchObject({
      bootstrapUntil: 0,
      progressHotUntil: 0,
      deathRecoveryUntil: 14_000,
      pendingEvidenceUntil: 0
    })
    expect(isRecoveryHotWindow(afterFirstClosure, 13_999)).toBe(true)
  })

  it('holds a partial offer, shows its missing slots, and retains a complete offer through transient misses', () => {
    let state = createMidGameRecoveryState(1_000)
    state = observeMidGameProgress(state, {
      now: 1_000,
      level: 11,
      currentItemIds: [],
      enteredNewMatch: true
    })
    state = recordOfferMiss({ ...state, lastCompleteOfferAt: 2_000 })
    expect(CLICK_OFFER_GRACE_MS).toBe(180)
    expect(COMPLETE_OFFER_GRACE_MS).toBe(900)
    expect(shouldRetainOfferAfterMiss(state, 2_899)).toBe(true)
    expect(shouldRetainOfferAfterMiss(state, 2_900)).toBe(false)
    state = recordOfferMiss(recordOfferMiss(recordOfferMiss(state)))
    expect(shouldRetainOfferAfterMiss(state, 3_001)).toBe(false)

    expect(resolveOfferSlotCount(3, [], 1)).toBe(3)
    expect(
      findMissingOfferSlots(3, [{ slotIndex: 0, augmentId: 'a', xRatio: 0.2, yRatio: 0.2 }])
    ).toEqual([1, 2])
    expect(
      shouldPublishPartialOffer({ ...state, partialHoldUntil: 4_000, partialMisses: 2 }, 3_100, 1)
    ).toBe(false)
    expect(
      shouldPublishPartialOffer({ ...state, partialHoldUntil: 4_000, partialMisses: 2 }, 3_100, 2)
    ).toBe(true)
    const clicked = recordOfferMiss({
      ...createMidGameRecoveryState(5_000),
      lastCompleteOfferAt: 5_000
    })
    expect(shouldRetainOfferAfterMiss(clicked, 5_179, 5_000)).toBe(true)
    expect(shouldRetainOfferAfterMiss(clicked, 5_180, 5_000)).toBe(false)
    expect(shouldRetainOfferAfterMiss(clicked, 6_179, 6_000)).toBe(true)
    expect(shouldRetainOfferAfterMiss(clicked, 6_180, 6_000)).toBe(false)
  })

  it('publishes a two-of-three offer on the second 2200ms cold-window frame', () => {
    let state = createMidGameRecoveryState(0)
    state = recordPartialOfferObservation(state, 0, 2, 3)
    expect(shouldPublishEmptyPartialOffer(state, 0, 2, false, 0.9)).toBe(false)
    state = recordPartialOfferObservation(state, 2200, 2, 3)
    expect(state.partialMisses).toBe(2)
    expect(state.partialHoldUntil).toBe(900)
    expect(shouldPublishEmptyPartialOffer(state, 2200, 2, true, 0.9)).toBe(true)
  })

  it('never opens an empty HUD for one-card noise or changing single-card hits', () => {
    let state = createMidGameRecoveryState(0)
    state = recordPartialOfferObservation(state, 0, 1, 3)
    expect(shouldPublishEmptyPartialOffer(state, 0, 1, false, 0.99)).toBe(false)
    state = recordPartialOfferObservation(state, 600, 1, 3)
    expect(shouldPublishEmptyPartialOffer(state, 600, 1, true, 0.99)).toBe(false)
    state = recordPartialOfferObservation(state, 1200, 1, 3)
    expect(shouldPublishEmptyPartialOffer(state, 1200, 1, false, 0.99)).toBe(false)
  })
})

describe('OCR layout and recovery pipeline', () => {
  it('plans enhanced rescans only for missing card slots and applies OCR aliases', () => {
    const plan = createOcrSlotRecoveryPlan(3, [0, 2], 1920, 1080)
    expect(plan.missingSlots).toEqual([1])
    expect(plan.titleRects[0].width).toBeGreaterThan(0)
    expect(plan.iconRects[0].width).toBeGreaterThan(0)
    expect(normalizeOcrAlias('珠光护乎', DEFAULT_OCR_ALIASES)).toBe('珠光护手')
    expect(Object.keys(DEFAULT_OCR_ALIASES).length).toBeGreaterThanOrEqual(30)
    for (const canonical of ['珠光护手', '瞄准镜', '炼狱导管', '暴击', '歌利亚巨人']) {
      expect(normalizeOcrAlias(canonical, DEFAULT_OCR_ALIASES)).toBe(canonical)
    }
  })

  it('fuses a single OCR title with icon matches from other slots', () => {
    const iconPass: IconBandMatchPass = {
      totalSlots: 3,
      confidentCount: 2,
      matchedIds: ['icon-left', 'icon-right'],
      avgScore: 0.91,
      bestScore: 0.92,
      hasCardEvidence: true,
      elapsedMs: 2,
      slotMatches: new Map([
        [1, { augmentId: 'icon-left', score: 0.92, margin: 0.2, confident: true }],
        [2, { augmentId: 'icon-right', score: 0.9, margin: 0.18, confident: true }]
      ])
    }
    const fused = mergeIconAndOcrPasses(iconPass, {
      matchedIds: ['ocr-center'],
      slotMap: new Map([[0, 'ocr-center']]),
      totalSlots: 3,
      rawLines: ['OCR title'],
      avgConf: 0.88
    })
    expect(fused.matchedIds).toEqual(['ocr-center', 'icon-left', 'icon-right'])
    expect(fused.totalSlots).toBe(3)
  })

  it('keeps 3 icon slots when one OCR hit is fitted to a 4-card layout', () => {
    const iconPass: IconBandMatchPass = {
      totalSlots: 3,
      confidentCount: 2,
      matchedIds: ['icon-left', 'icon-right'],
      avgScore: 0.91,
      bestScore: 0.92,
      hasCardEvidence: true,
      elapsedMs: 1,
      slotMatches: new Map([
        [1, { augmentId: 'icon-left', score: 0.92, margin: 0.2, confident: true }],
        [2, { augmentId: 'icon-right', score: 0.9, margin: 0.18, confident: true }]
      ])
    }
    const fused = mergeIconAndOcrPasses(iconPass, {
      matchedIds: ['ocr-left'],
      slotMap: new Map([[0, 'ocr-left']]),
      totalSlots: 4,
      slotCentersRatio: { 0: 0.25 },
      rawLines: [],
      avgConf: 0.9
    })
    expect(fused.totalSlots).toBe(3)
    expect(fused.matchedIds).toEqual(['ocr-left', 'icon-left', 'icon-right'])
  })

  it('enhances a title crop as grayscale at 1.5x and masks only overlapping HUD pixels', () => {
    const input = Buffer.from([
      0, 0, 0, 255, 64, 64, 64, 255, 128, 128, 128, 255, 255, 255, 255, 255
    ])
    const enhanced = preprocessRecoveryBgra(input, 2, 2)
    expect(enhanced).toMatchObject({ width: 3, height: 3 })
    for (let pixel = 0; pixel < enhanced.width * enhanced.height; pixel++) {
      const offset = pixel * 4
      expect(enhanced.bgra[offset]).toBe(enhanced.bgra[offset + 1])
      expect(enhanced.bgra[offset + 1]).toBe(enhanced.bgra[offset + 2])
      expect(enhanced.bgra[offset + 3]).toBe(255)
    }

    const source = Buffer.alloc(4 * 2 * 4, 100)
    const masked = maskHudPixelsFromCapture(
      source,
      4,
      2,
      { x: 0, y: 0, width: 4, height: 2 },
      4,
      2,
      [{ xRatio: 0.25, yRatio: 0, widthRatio: 0.5, heightRatio: 0.5 }]
    )
    expect(masked).not.toBe(source)
    expect(masked.subarray(4, 12)).toEqual(Buffer.from([0, 0, 0, 255, 0, 0, 0, 255]))
    expect(masked.subarray(0, 4)).toEqual(Buffer.from([100, 100, 100, 100]))
  })
})
