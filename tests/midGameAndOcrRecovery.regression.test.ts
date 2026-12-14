import { describe, expect, it } from 'vitest'
import {
  CLICK_OFFER_GRACE_MS,
  COMPLETE_OFFER_GRACE_MS,
  createMidGameRecoveryState,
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
  createLcuProbeBackoffState,
  isLcuCliProbeDue,
  recordLcuCliProbeFailure,
  recordLcuCliProbeSuccess
} from '../src/main/game/lcuProbeBackoff'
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
  it('opens a 90-second window at a mid-match start and renews it on level or gold changes', () => {
    const now = 10_000
    const start = observeMidGameProgress(createMidGameRecoveryState(now, 7, 1200), {
      now, level: 7, gold: 1200, enteredNewMatch: true
    })
    expect(start.bootstrapUntil).toBe(now + 90_000)
    expect(isRecoveryHotWindow(start, now + 89_999)).toBe(true)
    expect(isRecoveryHotWindow(start, now + 90_000)).toBe(false)

    const levelUp = observeMidGameProgress(start, { now: now + 20_000, level: 8, gold: 1200 })
    expect(levelUp.bootstrapUntil).toBe(now + 90_000)
    const largePurchase = observeMidGameProgress(levelUp, {
      now: now + 25_000, level: 8, gold: 400
    })
    expect(largePurchase.bootstrapUntil).toBe(now + 90_000)
  })

  it('holds a partial offer, shows its missing slots, and retains a complete offer through transient misses', () => {
    let state = createMidGameRecoveryState(1_000)
    state = observeMidGameProgress(state, {
      now: 1_000, level: 11, gold: 900, enteredNewMatch: true
    })
    state = recordOfferMiss({ ...state, lastCompleteOfferAt: 2_000 })
    expect(CLICK_OFFER_GRACE_MS).toBe(180)
    expect(COMPLETE_OFFER_GRACE_MS).toBe(900)
    expect(shouldRetainOfferAfterMiss(state, 2_899)).toBe(true)
    expect(shouldRetainOfferAfterMiss(state, 2_900)).toBe(false)
    state = recordOfferMiss(recordOfferMiss(recordOfferMiss(state)))
    expect(shouldRetainOfferAfterMiss(state, 3_001)).toBe(false)

    expect(resolveOfferSlotCount(3, [], 1)).toBe(3)
    expect(findMissingOfferSlots(3, [{ slotIndex: 0, augmentId: 'a', xRatio: 0.2, yRatio: 0.2 }]))
      .toEqual([1, 2])
    expect(shouldPublishPartialOffer({ ...state, partialHoldUntil: 4_000, partialMisses: 2 }, 3_100, 1))
      .toBe(false)
    expect(shouldPublishPartialOffer({ ...state, partialHoldUntil: 4_000, partialMisses: 2 }, 3_100, 2))
      .toBe(true)
    const clicked = recordOfferMiss({ ...createMidGameRecoveryState(5_000), lastCompleteOfferAt: 5_000 })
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
      totalSlots: 3, confidentCount: 2, matchedIds: ['icon-left', 'icon-right'], avgScore: 0.91, elapsedMs: 1,
      slotMatches: new Map([
        [1, { augmentId: 'icon-left', score: 0.92, margin: 0.2, confident: true }],
        [2, { augmentId: 'icon-right', score: 0.9, margin: 0.18, confident: true }]
      ])
    }
    const fused = mergeIconAndOcrPasses(iconPass, {
      matchedIds: ['ocr-left'], slotMap: new Map([[0, 'ocr-left']]), totalSlots: 4,
      slotCentersRatio: { 0: 0.25 }, rawLines: [], avgConf: 0.9
    })
    expect(fused.totalSlots).toBe(3)
    expect(fused.matchedIds).toEqual(['ocr-left', 'icon-left', 'icon-right'])
  })

  it('enhances a title crop as grayscale at 1.5x and masks only overlapping HUD pixels', () => {
    const input = Buffer.from([
      0, 0, 0, 255, 64, 64, 64, 255,
      128, 128, 128, 255, 255, 255, 255, 255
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
    const masked = maskHudPixelsFromCapture(source, 4, 2,
      { x: 0, y: 0, width: 4, height: 2 }, 4, 2,
      [{ xRatio: 0.25, yRatio: 0, widthRatio: 0.5, heightRatio: 0.5 }])
    expect(masked).not.toBe(source)
    expect(masked.subarray(4, 12)).toEqual(Buffer.from([0, 0, 0, 255, 0, 0, 0, 255]))
    expect(masked.subarray(0, 4)).toEqual(Buffer.from([100, 100, 100, 100]))
  })
})

describe('LCU process probe backoff', () => {
  it('probes immediately for a new PID then backs off at 2, 5, and 10 seconds', () => {
    let state = createLcuProbeBackoffState()
    expect(isLcuCliProbeDue(state, 42, 1_000)).toBe(true)
    state = recordLcuCliProbeFailure(state, 42, 1_000)
    expect(isLcuCliProbeDue(state, 42, 2_999)).toBe(false)
    expect(isLcuCliProbeDue(state, 42, 3_000)).toBe(true)
    state = recordLcuCliProbeFailure(state, 42, 3_000)
    expect(state.nextProbeAt).toBe(8_000)
    state = recordLcuCliProbeFailure(state, 42, 8_000)
    expect(state.nextProbeAt).toBe(18_000)
    expect(isLcuCliProbeDue(state, 43, 8_001)).toBe(true)
    expect(recordLcuCliProbeSuccess(42)).toEqual(createLcuProbeBackoffState(42))
  })
})
