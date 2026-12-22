import type { AugmentOfferSlotIndex, CardSlotAnchor } from '@shared/types'
import { augmentMilestone } from '@shared/augmentSelection'

export interface MidGameRecoveryState {
  bootstrapUntil: number
  lastLevel: number
  lastItemKey: string
  progressHotMilestone: number
  progressHotUntil: number
  lastObservedAt: number
  partialHoldUntil: number
  partialMisses: number
  lastCompleteOfferAt: number
  consecutiveOfferMisses: number
  deathRecoveryMilestone: number
  deathRecoveryUntil: number
  pendingEvidenceMilestone: number
  pendingEvidenceUntil: number
  foregroundReturnUntil: number
  lastForegroundRecoveryAt: number
}

export interface MidGameRecoveryInput {
  now: number
  level: number
  currentItemIds: readonly string[]
  enteredNewMatch?: boolean
  hadCompleteOffer?: boolean
}

export const MID_GAME_BOOTSTRAP_MS = 25_000
export const MID_GAME_RENEWAL_MS = 25_000
export const DEATH_OFFER_RECOVERY_MS = 12_000
export const PENDING_OFFER_EVIDENCE_MS = 12_000
export const FOREGROUND_RETURN_RECOVERY_MS = 4_000
export const FOREGROUND_RETURN_COOLDOWN_MS = 10_000
export const HOT_OFFER_POLL_INTERVAL_MS = 700
export const PARTIAL_OFFER_HOLD_MS = 900
export const CLICK_OFFER_GRACE_MS = 180
export const COMPLETE_OFFER_GRACE_MS = 900

export function createMidGameRecoveryState(
  now = Date.now(),
  level = 0,
  currentItemIds: readonly string[] = []
): MidGameRecoveryState {
  return {
    bootstrapUntil: 0,
    lastLevel: level,
    lastItemKey: [...currentItemIds].sort().join(','),
    progressHotMilestone: 0,
    progressHotUntil: 0,
    lastObservedAt: now,
    partialHoldUntil: 0,
    partialMisses: 0,
    lastCompleteOfferAt: 0,
    consecutiveOfferMisses: 0,
    deathRecoveryMilestone: 0,
    deathRecoveryUntil: 0,
    pendingEvidenceMilestone: 0,
    pendingEvidenceUntil: 0,
    foregroundReturnUntil: 0,
    lastForegroundRecoveryAt: 0
  }
}

export function observeMidGameProgress(
  previous: MidGameRecoveryState,
  input: MidGameRecoveryInput
): MidGameRecoveryState {
  const level = Math.max(previous.lastLevel, input.level)
  const itemKey = [...input.currentItemIds].sort().join(',')
  // The first offer is available on match entry. Keep its independent bootstrap
  // budget even when Mayhem starts at level 3 or a reconnect begins later.
  const crossedMilestone =
    !input.enteredNewMatch &&
    previous.lastLevel > 0 &&
    ((previous.lastLevel < 3 && level >= 3) ||
      augmentMilestone(level) > augmentMilestone(previous.lastLevel))
  const bootstrapUntil = input.enteredNewMatch
    ? input.now + MID_GAME_BOOTSTRAP_MS
    : previous.bootstrapUntil
  const progressHotUntil = crossedMilestone
    ? input.now + MID_GAME_RENEWAL_MS
    : previous.progressHotUntil
  const progressHotMilestone = crossedMilestone
    ? augmentMilestone(level)
    : previous.progressHotMilestone
  return {
    ...previous,
    bootstrapUntil,
    progressHotMilestone,
    progressHotUntil,
    lastLevel: level,
    lastItemKey: itemKey,
    lastObservedAt: input.now,
    lastCompleteOfferAt: input.hadCompleteOffer ? input.now : previous.lastCompleteOfferAt
  }
}

export function clearBootstrapHotWindow(state: MidGameRecoveryState): MidGameRecoveryState {
  return { ...state, bootstrapUntil: 0, progressHotUntil: 0, pendingEvidenceUntil: 0 }
}

/** Clear all recovery budgets when the current milestone is fully resolved. */
export function clearRecoveryHotWindow(state: MidGameRecoveryState): MidGameRecoveryState {
  return {
    ...state,
    bootstrapUntil: 0,
    progressHotUntil: 0,
    deathRecoveryUntil: 0,
    pendingEvidenceUntil: 0,
    foregroundReturnUntil: 0
  }
}

/**
 * Close one observed offer without discarding a newer milestone's budget.
 * Recovery milestones are monotonic, so budgets attached to a later
 * milestone remain available when an older offer closes asynchronously.
 */
export function clearClosedOfferRecovery(
  state: MidGameRecoveryState,
  closedMilestone: number
): MidGameRecoveryState {
  return {
    ...state,
    bootstrapUntil: 0,
    progressHotUntil: state.progressHotMilestone > closedMilestone ? state.progressHotUntil : 0,
    deathRecoveryUntil:
      state.deathRecoveryMilestone > closedMilestone ? state.deathRecoveryUntil : 0,
    pendingEvidenceUntil:
      state.pendingEvidenceMilestone > closedMilestone ? state.pendingEvidenceUntil : 0,
    foregroundReturnUntil: 0
  }
}

export function beginForegroundReturnRecovery(
  state: MidGameRecoveryState,
  now: number
): MidGameRecoveryState {
  if (
    state.lastForegroundRecoveryAt > 0 &&
    now - state.lastForegroundRecoveryAt < FOREGROUND_RETURN_COOLDOWN_MS
  ) {
    return state
  }
  return {
    ...state,
    lastForegroundRecoveryAt: now,
    foregroundReturnUntil: now + FOREGROUND_RETURN_RECOVERY_MS
  }
}

export function beginDeathOfferRecovery(
  state: MidGameRecoveryState,
  milestone: number,
  now: number
): MidGameRecoveryState {
  if (state.deathRecoveryMilestone >= milestone) return state
  return {
    ...state,
    deathRecoveryMilestone: milestone,
    deathRecoveryUntil: now + DEATH_OFFER_RECOVERY_MS
  }
}

export function beginPendingOfferEvidence(
  state: MidGameRecoveryState,
  milestone: number,
  now: number
): MidGameRecoveryState {
  if (state.pendingEvidenceMilestone >= milestone) return state
  return {
    ...state,
    pendingEvidenceMilestone: milestone,
    pendingEvidenceUntil: now + PENDING_OFFER_EVIDENCE_MS
  }
}

export function isRecoveryHotWindow(state: MidGameRecoveryState, now = Date.now()): boolean {
  return (
    now < Math.max(state.bootstrapUntil, state.progressHotUntil) ||
    now < state.deathRecoveryUntil ||
    now < state.pendingEvidenceUntil ||
    now < state.foregroundReturnUntil
  )
}

export function resolveVisionPollIntervalMs(input: {
  offerOpen: boolean
  pendingCandidate: boolean
  recoveryHot: boolean
  isDead: boolean
  recentlyRespawned: boolean
  pendingMilestone: boolean
  milestoneClosed: boolean
  progressionComplete?: boolean
}): number {
  if (input.offerOpen || input.pendingCandidate || input.recoveryHot)
    return HOT_OFFER_POLL_INTERVAL_MS
  if (input.progressionComplete) return 15_000
  if (!input.pendingMilestone || input.milestoneClosed) return 7000
  if (input.isDead || input.recentlyRespawned) return 1400
  return 3500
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
  const clickGrace =
    clickedAt > 0 &&
    now >= clickedAt &&
    clickedAt >= state.lastCompleteOfferAt - COMPLETE_OFFER_GRACE_MS
  const grace = clickGrace ? CLICK_OFFER_GRACE_MS : COMPLETE_OFFER_GRACE_MS
  return (
    now - (clickGrace ? clickedAt : state.lastCompleteOfferAt) < grace &&
    state.consecutiveOfferMisses < 4
  )
}

export function shouldPublishPartialOffer(
  state: MidGameRecoveryState,
  now: number,
  matchedCount: number,
  highConfidenceSingleIcon = false
): boolean {
  const recognized = matchedCount >= 2 || (matchedCount === 1 && highConfidenceSingleIcon)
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
  return (
    (matchedCount >= 2 || (matchedCount === 1 && highConfidenceSingleIcon)) &&
    stableKey &&
    confidence >= (highConfidenceSingleIcon ? 0.9 : 0.72) &&
    shouldPublishPartialOffer(state, now, matchedCount, highConfidenceSingleIcon)
  )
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
  return Array.from({ length: totalSlots }, (_, index) => index as AugmentOfferSlotIndex).filter(
    (index) => !present.has(index)
  )
}
