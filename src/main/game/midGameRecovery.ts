import type { AugmentOfferSlotIndex, CardSlotAnchor } from '@shared/types'

export interface MidGameRecoveryState {
  bootstrapUntil: number
  lastLevel: number
  lastGold: number
  lastObservedAt: number
  partialHoldUntil: number
  partialMisses: number
  lastCompleteOfferAt: number
  consecutiveOfferMisses: number
}

export interface MidGameRecoveryInput {
  now: number
  level: number
  gold: number
  enteredNewMatch?: boolean
  hadCompleteOffer?: boolean
}

export const MID_GAME_BOOTSTRAP_MS = 90_000
export const MID_GAME_RENEWAL_MS = 35_000
export const PARTIAL_OFFER_HOLD_MS = 900
export const CLICK_OFFER_GRACE_MS = 180
export const COMPLETE_OFFER_GRACE_MS = 900

export function createMidGameRecoveryState(now = Date.now(), level = 0, gold = 0): MidGameRecoveryState {
  return {
    bootstrapUntil: 0,
    lastLevel: level,
    lastGold: gold,
    lastObservedAt: now,
    partialHoldUntil: 0,
    partialMisses: 0,
    lastCompleteOfferAt: 0,
    consecutiveOfferMisses: 0
  }
}

export function observeMidGameProgress(
  previous: MidGameRecoveryState,
  input: MidGameRecoveryInput
): MidGameRecoveryState {
  const levelUp = input.level > previous.lastLevel
  const largePurchase = input.gold - previous.lastGold <= -700
  const shouldRenew = input.enteredNewMatch || levelUp || largePurchase
  return {
    ...previous,
    bootstrapUntil: shouldRenew
      ? Math.max(previous.bootstrapUntil, input.now + (input.enteredNewMatch ? MID_GAME_BOOTSTRAP_MS : MID_GAME_RENEWAL_MS))
      : previous.bootstrapUntil,
    lastLevel: input.level,
    lastGold: input.gold,
    lastObservedAt: input.now,
    lastCompleteOfferAt: input.hadCompleteOffer ? input.now : previous.lastCompleteOfferAt
  }
}

export function isRecoveryHotWindow(state: MidGameRecoveryState, now = Date.now()): boolean {
  return now < state.bootstrapUntil
}

export function beginPartialOfferHold(
  state: MidGameRecoveryState,
  now = Date.now()
): MidGameRecoveryState {
  return {
    ...state,
    partialHoldUntil: now + PARTIAL_OFFER_HOLD_MS,
    partialMisses: 0
  }
}

export function clearPartialOfferHold(state: MidGameRecoveryState): MidGameRecoveryState {
  return { ...state, partialHoldUntil: 0, partialMisses: 0 }
}

export function recordPartialOfferObservation(
  state: MidGameRecoveryState,
  now: number,
  matchedCount: number,
  totalSlots: number
): MidGameRecoveryState {
  const holding = state.partialHoldUntil ? state : beginPartialOfferHold(state, now)
  return recordPartialOfferFrame(holding, now, matchedCount, totalSlots)
}

export function recordPartialOfferFrame(
  state: MidGameRecoveryState,
  now: number,
  matchedCount: number,
  totalSlots: number
): MidGameRecoveryState {
  const complete = matchedCount >= totalSlots
  return {
    ...state,
    partialHoldUntil: complete ? 0 : state.partialHoldUntil,
    partialMisses: complete ? 0 : state.partialMisses + 1,
    lastCompleteOfferAt: complete ? now : state.lastCompleteOfferAt,
    consecutiveOfferMisses: complete ? 0 : state.consecutiveOfferMisses
  }
}

export function recordOfferMiss(state: MidGameRecoveryState): MidGameRecoveryState {
  return { ...state, consecutiveOfferMisses: state.consecutiveOfferMisses + 1 }
}

export function shouldRetainOfferAfterMiss(
  state: MidGameRecoveryState,
  now: number,
  clickedAt = 0
): boolean {
  const clickGrace = clickedAt > 0 && now >= clickedAt &&
    clickedAt >= state.lastCompleteOfferAt - COMPLETE_OFFER_GRACE_MS
  const grace = clickGrace ? CLICK_OFFER_GRACE_MS : COMPLETE_OFFER_GRACE_MS
  return now - (clickGrace ? clickedAt : state.lastCompleteOfferAt) < grace &&
    state.consecutiveOfferMisses < 4
}

export function shouldPublishPartialOffer(
  state: MidGameRecoveryState,
  now: number,
  matchedCount: number,
  highConfidenceSingleIcon = false
): boolean {
  const recognized = matchedCount >= 2 || matchedCount === 1 && highConfidenceSingleIcon
  return recognized && (now >= state.partialHoldUntil || state.partialMisses >= 2)
}

export function shouldPublishEmptyPartialOffer(
  state: MidGameRecoveryState,
  now: number,
  matchedCount: number,
  stableKey: boolean,
  confidence: number,
  highConfidenceSingleIcon = false
): boolean {
  return (matchedCount >= 2 || matchedCount === 1 && highConfidenceSingleIcon) && stableKey &&
    confidence >= (highConfidenceSingleIcon ? 0.90 : 0.72) &&
    shouldPublishPartialOffer(state, now, matchedCount, highConfidenceSingleIcon)
}

export function resolveOfferSlotCount(
  totalSlots: 2 | 3 | 4 | undefined,
  cardSlots: readonly CardSlotAnchor[],
  matchedCount: number
): 2 | 3 | 4 {
  if (totalSlots === 2 || totalSlots === 3 || totalSlots === 4) return totalSlots
  const anchoredCount = cardSlots[0]?.totalSlots
  if (anchoredCount === 2 || anchoredCount === 3 || anchoredCount === 4) return anchoredCount
  return matchedCount === 2 ? 2 : matchedCount >= 4 ? 4 : 3
}

export function findMissingOfferSlots(
  totalSlots: 2 | 3 | 4,
  cardSlots: readonly CardSlotAnchor[]
): AugmentOfferSlotIndex[] {
  const present = new Set(cardSlots.map((slot) => slot.slotIndex))
  return Array.from({ length: totalSlots }, (_, index) => index as AugmentOfferSlotIndex)
    .filter((index) => !present.has(index))
}
