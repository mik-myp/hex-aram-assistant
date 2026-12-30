import { syncAugmentClickObserver } from './augmentClickObserver'
import {
  REROLL_STALE_SLOT_WINDOW_MS,
  detectCardSlotShift,
  invalidatePendingClick,
  mergeSlotMap,
  trackOffer,
  trackResidual,
  closeTrackedOffer,
  markFirstMissingFrame,
  clearFirstMissingFrame,
  rememberAutoInferredPick,
  retractOverlappingAutoPick
} from './augmentPickTracker'
import { augmentMilestone, getAugmentSelection } from '@shared/augmentSelection'
import { hasHudOffer } from '@shared/hudProjection'
import { modeRestriction } from '@shared/gameMode'
import { dismissAugmentOffer, observeAugmentOffer, selectionToken } from './augmentSelection'
import {
  beginDeathOfferRecovery,
  beginForegroundReturnRecovery,
  beginPendingOfferEvidence,
  clearClosedOfferRecovery,
  clearPartialOfferHold,
  clearRecoveryHotWindow,
  findMissingOfferSlots,
  HOT_OFFER_POLL_INTERVAL_MS,
  isRecoveryHotWindow,
  recordOfferMiss,
  recordPartialOfferObservation,
  recordPartialOfferFrame,
  resolveOfferSlotCount,
  resolveVisionPollIntervalMs,
  shouldPublishEmptyPartialOffer,
  shouldPublishPartialOffer,
  shouldRetainOfferAfterMiss
} from './midGameRecovery'
import { logDiag } from '../logger/diagLogger'
import { recordLiveAugmentPickRank } from './liveAugmentActions'
import { recordPickPerceptionTransition } from './pickPerceptionStats'
import { isTwoCharacterAugmentName } from '@shared/pinyin'
import { captureScreenAndRecognizeAugments, resetAutoOcrVisualCache } from '../ocr/augmentOcr'
import { isExclusiveFullscreenSuspected } from '../ocr/win32ScreenCapture'
import { internalLiveState } from './internalLiveState'
import { hasCompiledIconFingerprint } from '../ocr/iconFingerprintStore'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import {
  isLeagueCurrentlyForeground,
  syncHudBoundsToLeagueWindow,
  toggleSpatialHud
} from '../window/windowManager'
import { isLiveProgressionComplete } from '../window/hudVisibilityMachine'

let pendingOpenOfferKey = ''
let pendingOpenOfferUpdatedAt = 0
let pendingOpenOfferMilestone = 0
let pendingUpdateOfferKey = ''
const diagnosticAt = new Map<string, number>()
let lastFastClickScanAt = 0
let lastFastRerollScanAt = 0
let lastHandledForegroundAt = 0
let unclickedDismissMilestone = 0
let unclickedDismissAt = 0
const DEATH_RECENT_RESPAWN_MS = 7000
const FAST_OFFER_SCAN_MS = 150
const OFFER_INTERACTION_MAX_AGE_MS = 1500
const EXCLUSIVE_FULLSCREEN_RETRY_MS = 8000
const PENDING_OPEN_OFFER_TTL_MS = 12_000
const OCCLUSION_RETURN_WATCH_MS = 15_000
const OCCLUSION_POLL_INTERVAL_MS = 1_500
const STALE_PARTIAL_CLICK_INVALIDATE_MS = 3_000
const STALE_PARTIAL_OFFER_TIMEOUT_MS = 12_000
const MAIN_WINDOW_OCR_GUARD_MS = 1_500
const MAIN_WINDOW_FOREGROUND_SUPPRESS_MS = 30_000

function isMainWindowBlockingOcr(now: number): boolean {
  const main = runtime.mainWindow
  if (main && !main.isDestroyed() && typeof main.isFocused === 'function' && main.isFocused()) {
    return true
  }
  const shownAt = runtime.lastMainWindowShownAt ?? 0
  return shownAt > 0 && now >= shownAt && now - shownAt < MAIN_WINDOW_OCR_GUARD_MS
}

function wasGuideOpenedRecently(now: number): boolean {
  const shownAt = runtime.lastMainWindowShownAt ?? 0
  return shownAt > 0 && now >= shownAt && now - shownAt <= MAIN_WINDOW_FOREGROUND_SUPPRESS_MS
}

export function logOcrDiagnostic(
  reason: string,
  result?: {
    elapsedMs: number
    iconMatchCount?: number
    confidence: number
    matchedAugmentIds?: string[]
  }
): void {
  const now = Date.now()
  if (now - (diagnosticAt.get(reason) ?? 0) < 10_000) return
  diagnosticAt.set(reason, now)
  logDiag(
    'OCR',
    `${reason}${result ? ` elapsed=${result.elapsedMs}ms iconHits=${result.iconMatchCount ?? 0} matches=${result.matchedAugmentIds?.length ?? 0} conf=${result.confidence}` : ''}`
  )
}

function highConfidenceSingleIcon(
  result: Awaited<ReturnType<typeof captureScreenAndRecognizeAugments>>
): boolean {
  return (
    result.matchedAugmentIds.length === 1 &&
    result.partialIconEvidence === true &&
    result.iconMatchCount === 1 &&
    (result.iconConfidence ?? 0) >= 0.9 &&
    !isTwoCharacterAugmentName(syncService.getBundle().augments[result.matchedAugmentIds[0]]?.name)
  )
}

export function resetVisionOfferPollingState(): void {
  pendingOpenOfferKey = ''
  pendingOpenOfferUpdatedAt = 0
  pendingOpenOfferMilestone = 0
  pendingUpdateOfferKey = ''
  lastFastClickScanAt = 0
  lastFastRerollScanAt = 0
  lastHandledForegroundAt = 0
  unclickedDismissMilestone = 0
  unclickedDismissAt = 0
}

function showHudForCardsImmediately(): void {
  if (runtime.manuallyHiddenHud) return
  toggleSpatialHud(true, false)
  syncHudBoundsToLeagueWindow(true)
}

function offerKey(slots: readonly { slotIndex: number; augmentId: string }[]): string {
  return slots.map((slot) => `${slot.slotIndex}:${slot.augmentId}`).join(',')
}

function setPendingOpenOfferKey(key: string, now: number, milestone = 0): void {
  pendingOpenOfferKey = key
  pendingOpenOfferUpdatedAt = key ? now : 0
  pendingOpenOfferMilestone = key ? milestone : 0
}

export function hasPendingAugmentForLevel(level: number, pickedCount: number): boolean {
  const expectedCount = level >= 15 ? 4 : level >= 11 ? 3 : level >= 7 ? 2 : level >= 3 ? 1 : 0
  return pickedCount < expectedCount
}

function isRecentOfferAfterimage(
  candidateIds: readonly string[],
  milestone: number,
  now: number
): boolean {
  const closedAt = runtime.closedOfferAt.get(milestone)
  const tracker = runtime.pickTracker
  if (
    closedAt === undefined ||
    now < closedAt ||
    now - closedAt >= 3500 ||
    tracker.milestone !== milestone
  )
    return false
  // If the offer closed with NO card click and NO inferred pick (e.g. holding Tab scoreboard
  // temporarily covered the cards), allow the exact same cards to reappear immediately once uncovered.
  const hasInferredPickForMilestone = tracker.lastAutoInferredPick?.milestone === milestone
  const hasRecentClickForDismissal =
    Boolean(tracker.click?.at) &&
    closedAt >= (tracker.click?.at ?? 0) &&
    closedAt - (tracker.click?.at ?? 0) <= 5000
  if (!hasInferredPickForMilestone && !hasRecentClickForDismissal) return false
  if (
    hasInferredPickForMilestone &&
    tracker.lastAutoInferredPick &&
    candidateIds.includes(tracker.lastAutoInferredPick.augmentId)
  )
    return true
  const overlapCount = candidateIds.filter((id) => tracker.candidateIds.includes(id)).length
  const sameOfferThreshold = Math.max(
    1,
    Math.min(candidateIds.length, tracker.candidateIds.length) - 1
  )
  return tracker.candidateIds.length > 0 && overlapCount >= sameOfferThreshold
}

function currentOfferClickedAt(now: number, maxAgeMs: number): number {
  const tracker = runtime.pickTracker,
    click = tracker.click
  return click &&
    click.at > 0 &&
    now >= click.at &&
    now - click.at <= maxAgeMs &&
    tracker.offerId === getAugmentSelection(runtime.gameState).offerId &&
    tracker.candidateIds.includes(click.augmentId)
    ? click.at
    : 0
}

function currentOfferRerolledAt(now: number): number {
  const tracker = runtime.pickTracker
  const at = tracker.lastRerollClickAt
  if (
    at <= 0 ||
    now < at ||
    now - at > OFFER_INTERACTION_MAX_AGE_MS ||
    tracker.lastRerollOfferId !== getAugmentSelection(runtime.gameState).offerId
  )
    return 0
  const matchesRerolledSlot = runtime.gameState.cardSlots.some((slot) => {
    const stale = tracker.rerolledSlots?.[slot.slotIndex]
    return stale?.at === at && stale.oldAugmentId === slot.augmentId
  })
  return matchesRerolledSlot ? at : 0
}

function hasPendingRerollSlot(now: number): boolean {
  const tracker = runtime.pickTracker
  if (tracker.lastRerollOfferId !== getAugmentSelection(runtime.gameState).offerId) return false
  return runtime.gameState.cardSlots.some((slot) => {
    const stale = tracker.rerolledSlots?.[slot.slotIndex]
    return Boolean(
      stale &&
      now >= stale.at &&
      now - stale.at <= REROLL_STALE_SLOT_WINDOW_MS &&
      stale.oldAugmentId === slot.augmentId
    )
  })
}

function partialConsistentWithPendingKey(
  slots: readonly { slotIndex: number; augmentId: string }[],
  pendingKey: string
): boolean {
  if (!pendingKey || slots.length === 0) return false
  const expected = new Set(pendingKey.split(','))
  return slots.every((slot) => expected.has(`${slot.slotIndex}:${slot.augmentId}`))
}

function publishOffer(
  ids: string[],
  slots: typeof runtime.gameState.cardSlots,
  totalSlots: 2 | 3 | 4
): void {
  const milestone = getAugmentSelection(runtime.gameState).milestone
  const retraction = retractOverlappingAutoPick(
    runtime.gameState,
    runtime.pickTracker,
    ids,
    milestone,
    Date.now()
  )
  runtime.gameState = retraction.state
  if (retraction.retracted) {
    runtime.pickTracker = { ...runtime.pickTracker, lastAutoInferredPick: undefined }
  }
  runtime.gameState = {
    ...observeAugmentOffer(runtime.gameState, ids, slots),
    offerTotalSlots: totalSlots,
    unrecognizedCardSlots: findMissingOfferSlots(totalSlots, slots)
  }
  runtime.pickTracker = trackOffer(runtime.pickTracker, internalLiveState(), Date.now())
  runtime.closedOfferMilestones.delete(getAugmentSelection(runtime.gameState).milestone)
  runtime.closedOfferAt.delete(getAugmentSelection(runtime.gameState).milestone)
  unclickedDismissMilestone = 0
  unclickedDismissAt = 0
  syncAugmentClickObserver(tickSpatialOfferRecognition)
  showHudForCardsImmediately()
  broadcastGameState()
}

function recordCompleteOffer(now: number, count: number, totalSlots: 2 | 3 | 4): void {
  runtime.midGameRecovery = recordPartialOfferFrame(runtime.midGameRecovery, now, count, totalSlots)
}

export function handleCurrentOffer(
  result: Awaited<ReturnType<typeof captureScreenAndRecognizeAugments>>,
  now: number
): void {
  if (result.textOcrDeferred) return
  if (
    result.matchedAugmentIds.length === 0 &&
    (result.diagnosticReason === 'timeout' ||
      result.diagnosticReason === 'ocr-error' ||
      result.diagnosticReason === 'capture-error')
  )
    return
  const capturedAt = result.capturedAt ?? now
  runtime.pickTracker = trackResidual(runtime.pickTracker, result.matchedAugmentIds, capturedAt)
  if (result.matchedAugmentIds.length > 0) {
    runtime.emptyOfferScans = 0
    runtime.pickTracker = clearFirstMissingFrame(runtime.pickTracker)
    // P0-02: Detect either same-slot replacement or an existing augment shifting into another slot
    // (including a previously empty slot) at any confidence and immediately invalidate pending clicks.
    if (result.cardSlots.length > 0) {
      const shifted = detectCardSlotShift(runtime.pickTracker.slotMap, result.cardSlots)
      runtime.pickTracker = {
        ...(shifted ? invalidatePendingClick(runtime.pickTracker) : runtime.pickTracker),
        slotMap: mergeSlotMap(runtime.pickTracker.slotMap, result.cardSlots)
      }
    }
    const totalSlots = resolveOfferSlotCount(
      result.totalSlots,
      result.cardSlots,
      result.matchedAugmentIds.length
    )
    const rerolledReplacements =
      result.confidence >= 0.72
        ? result.cardSlots.filter((slot) => {
            const stale = runtime.pickTracker.rerolledSlots?.[slot.slotIndex]
            return (
              stale &&
              now >= stale.at &&
              now - stale.at <= REROLL_STALE_SLOT_WINDOW_MS &&
              slot.augmentId !== stale.oldAugmentId
            )
          })
        : []
    if (rerolledReplacements.length > 0) {
      const mergedSlots = new Map(runtime.gameState.cardSlots.map((slot) => [slot.slotIndex, slot]))
      for (const slot of rerolledReplacements) mergedSlots.set(slot.slotIndex, slot)
      const nextSlots = [...mergedSlots.values()].sort(
        (left, right) => left.slotIndex - right.slotIndex
      )
      const replacedSlots = new Set<number>(rerolledReplacements.map((slot) => slot.slotIndex))
      const consumedRerollSlots = [
        ...new Set([...(runtime.pickTracker.consumedRerollSlots ?? []), ...replacedSlots])
      ]
      runtime.pickTracker = {
        ...runtime.pickTracker,
        consumedRerollSlots,
        partialStuckSince: 0,
        rerolledSlots: Object.fromEntries(
          Object.entries(runtime.pickTracker.rerolledSlots ?? {}).filter(
            ([index]) => !replacedSlots.has(Number(index))
          )
        )
      }
      setPendingOpenOfferKey('', now)
      pendingUpdateOfferKey = ''
      if (nextSlots.length >= totalSlots) recordCompleteOffer(now, nextSlots.length, totalSlots)
      publishOffer(
        nextSlots.map((slot) => slot.augmentId),
        nextSlots,
        totalSlots
      )
      runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
      runtime.emptyOfferScans = 0
      return
    }
    const complete = result.matchedAugmentIds.length >= totalSlots
    if (complete) {
      recordCompleteOffer(now, result.matchedAugmentIds.length, totalSlots)
      // P0-01: If a post-click blank/interruption was observed (even with intermediate partial frames)
      // and the complete offer reappears with the clicked/original cards, the old click did not close
      // the offer and must be permanently invalidated.
      if (
        runtime.pickTracker.click &&
        runtime.pickTracker.clickDisrupted &&
        capturedAt > runtime.pickTracker.click.at &&
        result.matchedAugmentIds.includes(runtime.pickTracker.click.augmentId)
      ) {
        runtime.pickTracker = invalidatePendingClick(runtime.pickTracker)
      }
      // If an earlier blank frame prematurely inferred an auto-pick but the full original offer
      // reappeared on screen, retract the overlapping auto-pick immediately.
      const completeMilestone = getAugmentSelection(runtime.gameState).milestone
      const completeRetraction = retractOverlappingAutoPick(
        runtime.gameState,
        runtime.pickTracker,
        result.matchedAugmentIds,
        completeMilestone,
        now
      )
      if (completeRetraction.retracted) {
        runtime.gameState = completeRetraction.state
        runtime.pickTracker = { ...runtime.pickTracker, lastAutoInferredPick: undefined }
        broadcastGameState()
      }
      if (runtime.pickTracker.partialStuckSince) {
        runtime.pickTracker = { ...runtime.pickTracker, partialStuckSince: 0 }
      }
      const nextKey = offerKey(result.cardSlots)
      const currentKey = offerKey(runtime.gameState.cardSlots)
      if (currentKey === nextKey) {
        pendingUpdateOfferKey = ''
      } else if (pendingUpdateOfferKey === nextKey) {
        pendingUpdateOfferKey = ''
        setPendingOpenOfferKey('', now)
        publishOffer(result.matchedAugmentIds, result.cardSlots, totalSlots)
      } else {
        pendingUpdateOfferKey = nextKey
      }
      runtime.emptyOfferScans = 0
      return
    }

    if (!partialConsistentWithPendingKey(result.cardSlots, pendingUpdateOfferKey)) {
      pendingUpdateOfferKey = ''
    }
    const staleMissingRerolledSlots = runtime.gameState.cardSlots.filter((slot) => {
      const stale = runtime.pickTracker.rerolledSlots?.[slot.slotIndex]
      return Boolean(
        stale &&
        stale.oldAugmentId === slot.augmentId &&
        now >= stale.at &&
        now - stale.at >= 700 &&
        now - stale.at <= REROLL_STALE_SLOT_WINDOW_MS &&
        !result.cardSlots.some((incoming) => incoming.slotIndex === slot.slotIndex)
      )
    })
    if (staleMissingRerolledSlots.length > 0 && result.cardSlots.length >= 2) {
      const staleIndices = new Set(staleMissingRerolledSlots.map((slot) => slot.slotIndex))
      const survivingSlots = runtime.gameState.cardSlots.filter(
        (slot) => !staleIndices.has(slot.slotIndex)
      )
      if (survivingSlots.length > 0) {
        publishOffer(
          survivingSlots.map((slot) => slot.augmentId),
          survivingSlots,
          totalSlots
        )
        runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
        runtime.emptyOfferScans = 0
        return
      }
    }
    const hadCompleteOffer =
      runtime.midGameRecovery.lastCompleteOfferAt > 0 &&
      runtime.gameState.cardSlots.length >= (runtime.gameState.offerTotalSlots ?? 3)
    if (hadCompleteOffer) {
      runtime.midGameRecovery = recordOfferMiss(runtime.midGameRecovery)
      const partialSince = runtime.pickTracker.partialStuckSince || now
      if (!runtime.pickTracker.partialStuckSince) {
        runtime.pickTracker = { ...runtime.pickTracker, partialStuckSince: partialSince }
      }
      // P0-08: Separate hotzone click eligibility, shopping HUD visibility, and auto-pick recording.
      // Alternating high-confidence partial frames must never lock out fountain shopping indefinitely.
      if (now - partialSince >= STALE_PARTIAL_CLICK_INVALIDATE_MS && runtime.pickTracker.click) {
        runtime.pickTracker = invalidatePendingClick(runtime.pickTracker)
      }
      if (now - partialSince >= STALE_PARTIAL_OFFER_TIMEOUT_MS) {
        runtime.emptyOfferScans = 0
        setPendingOpenOfferKey('', now)
        pendingUpdateOfferKey = ''
        const stuckMilestone = getAugmentSelection(runtime.gameState).milestone
        const clearedTracker = {
          ...invalidatePendingClick(runtime.pickTracker),
          partialStuckSince: 0,
          dismissedAt: now
        }
        runtime.pickTracker = clearedTracker
        runtime.midGameRecovery = clearPartialOfferHold({
          ...runtime.midGameRecovery,
          consecutiveOfferMisses: 0
        })
        runtime.gameState = {
          ...dismissAugmentOffer(runtime.gameState),
          unrecognizedCardSlots: [],
          offerTotalSlots: undefined
        }
        unclickedDismissMilestone = stuckMilestone
        unclickedDismissAt = now
        syncAugmentClickObserver(tickSpatialOfferRecognition)
        syncHudBoundsToLeagueWindow()
        broadcastGameState()
        return
      }
      if (
        shouldRetainOfferAfterMiss(runtime.midGameRecovery, now, currentOfferClickedAt(now, 2500))
      )
        return
      const currentIds = new Set(runtime.gameState.cardSlots.map((slot) => slot.augmentId))
      const containsNewId = result.cardSlots.some((slot) => !currentIds.has(slot.augmentId))
      if (!containsNewId) {
        setPendingOpenOfferKey('', now)
        return
      }
    }

    runtime.midGameRecovery = recordPartialOfferObservation(
      runtime.midGameRecovery,
      now,
      result.matchedAugmentIds.length,
      totalSlots
    )
    const nextKey = offerKey(result.cardSlots)
    const partialReady = shouldPublishPartialOffer(
      runtime.midGameRecovery,
      now,
      result.matchedAugmentIds.length,
      highConfidenceSingleIcon(result)
    )
    const stableRefresh = hadCompleteOffer && pendingOpenOfferKey === nextKey
    const initialOfferReady =
      !hadCompleteOffer &&
      (pendingOpenOfferKey === nextKey || runtime.gameState.candidateAugmentIds.length > 0)
    if (partialReady && (stableRefresh || initialOfferReady)) {
      publishOffer(result.matchedAugmentIds, result.cardSlots, totalSlots)
      setPendingOpenOfferKey('', now)
      runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
    } else {
      setPendingOpenOfferKey(nextKey, now)
    }
    runtime.emptyOfferScans = 0
    return
  }

  pendingUpdateOfferKey = ''
  runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
  runtime.pickTracker = markFirstMissingFrame(runtime.pickTracker, now, capturedAt)
  runtime.midGameRecovery = recordOfferMiss(runtime.midGameRecovery)
  runtime.emptyOfferScans++
  const rawClickedAt = currentOfferClickedAt(now, 2500)
  // P0-01: An empty frame captured BEFORE the click cannot satisfy click-accelerated closure.
  const clickedAt = rawClickedAt > 0 && capturedAt >= rawClickedAt ? rawClickedAt : 0
  if (shouldRetainOfferAfterMiss(runtime.midGameRecovery, now, clickedAt)) return
  const requiredEmptyScans = clickedAt > 0 ? 1 : 2
  if (runtime.emptyOfferScans < requiredEmptyScans) return

  runtime.emptyOfferScans = 0
  setPendingOpenOfferKey('', now)
  pendingUpdateOfferKey = ''
  const milestone = getAugmentSelection(runtime.gameState).milestone
  const closedComplete =
    (runtime.gameState.unrecognizedCardSlots?.length ?? 0) === 0 &&
    runtime.gameState.cardSlots.length >= (runtime.gameState.offerTotalSlots ?? 3)
  runtime.closedOfferMilestones.add(milestone)
  runtime.closedOfferAt.set(milestone, now)
  runtime.pickTracker = { ...runtime.pickTracker, dismissedAt: now, partialStuckSince: 0 }
  const hadHudOfferBeforeDismiss = hasHudOffer(runtime.gameState)
  const tracker = runtime.pickTracker
  const dismissed = closeTrackedOffer(syncService.getBundle(), internalLiveState(), tracker, now)
  recordPickPerceptionTransition(runtime.gameState, dismissed, tracker.click?.augmentId)
  const inferred = dismissed.pickedAugments?.at(-1)
  const wasUserSelection = clickedAt > 0 || Boolean(inferred && inferred.pickedAt === now)
  if (inferred && inferred.pickedAt === now) {
    recordLiveAugmentPickRank(runtime.gameState, inferred.augmentId, tracker.candidateIds)
    runtime.pickTracker = rememberAutoInferredPick(
      tracker,
      inferred,
      tracker.offerId,
      tracker.candidateIds
    )
  }
  if (wasUserSelection) {
    unclickedDismissMilestone = 0
    unclickedDismissAt = 0
  } else {
    unclickedDismissMilestone = milestone
    unclickedDismissAt = now
  }
  const existingRounds = dismissed.pickRounds ?? []
  const nextRounds =
    tracker.offerId &&
    tracker.candidateIds.length > 0 &&
    !existingRounds.some((r) => r.offerId === tracker.offerId)
      ? [
          ...existingRounds,
          {
            roundId: tracker.offerId,
            offerId: tracker.offerId,
            milestone,
            candidateIds: [...tracker.candidateIds],
            complete: closedComplete
          }
        ].slice(-12)
      : existingRounds
  runtime.gameState = {
    ...dismissAugmentOffer(dismissed),
    pickRounds: nextRounds,
    unrecognizedCardSlots: [],
    offerTotalSlots: undefined
  }
  runtime.liveProgressionComplete = isLiveProgressionComplete({
    currentLevel: runtime.latestLive?.currentLevel ?? runtime.gameState.currentLevel,
    pickedAugmentCount: runtime.gameState.pickedAugmentIds.length,
    closedMilestones: runtime.closedOfferMilestones,
    currentItemIds: runtime.latestLive?.currentItemIds ?? runtime.gameState.currentItemIds,
    items: syncService.getBundle()?.items ?? {}
  })
  const pendingMilestone = hasPendingAugmentForLevel(
    runtime.latestLive?.currentLevel ?? runtime.gameState.currentLevel,
    runtime.gameState.pickedAugmentIds.length
  )
  const activeManualPeek =
    runtime.manualCombatPeekActive && runtime.manualCombatPeekUntil > Date.now()
  if (hadHudOfferBeforeDismiss && !activeManualPeek) {
    runtime.manualCombatPeekActive = false
    runtime.manualCombatPeekOpenedAt = 0
    runtime.manualCombatPeekUntil = 0
    runtime.manualCombatPeekInteractionActive = false
  }
  runtime.midGameRecovery = pendingMilestone
    ? clearClosedOfferRecovery(runtime.midGameRecovery, milestone)
    : clearRecoveryHotWindow(runtime.midGameRecovery)
  syncAugmentClickObserver(tickSpatialOfferRecognition)
  syncHudBoundsToLeagueWindow()
  broadcastGameState()
}

export async function tickSpatialOfferRecognition(): Promise<void> {
  if (
    runtime.simulatorActive ||
    runtime.manuallyHiddenHud === true ||
    !runtime.latestLive?.inGame ||
    runtime.ocrBusy
  )
    return
  if (modeRestriction(runtime.gameState) !== null) {
    logOcrDiagnostic('mode-restricted')
    return
  }
  if (!isLeagueCurrentlyForeground()) {
    logOcrDiagnostic('not-foreground')
    return
  }

  const now = Date.now()
  if (isMainWindowBlockingOcr(now)) {
    logOcrDiagnostic('main-window-active')
    return
  }

  const milestone = augmentMilestone(runtime.latestLive.currentLevel)
  const offerCurrentlyOpen =
    runtime.gameState.cardSlots.length > 0 || runtime.gameState.candidateAugmentIds.length > 0
  if (!runtime.currentPrefs.autoOcrOnMilestone && !offerCurrentlyOpen) return
  let returnedToForeground = false
  if ((runtime.lastLeagueForegroundAt ?? 0) > lastHandledForegroundAt) {
    lastHandledForegroundAt = runtime.lastLeagueForegroundAt
    const pendingForForeground = hasPendingAugmentForLevel(
      runtime.latestLive.currentLevel,
      runtime.gameState.pickedAugmentIds.length
    )
    const milestoneClosedForForeground = runtime.closedOfferMilestones.has(milestone)
    const returnedFromOwnGuide = !offerCurrentlyOpen && wasGuideOpenedRecently(now)
    const shouldWakeForForeground =
      offerCurrentlyOpen ||
      (!returnedFromOwnGuide &&
        !runtime.liveProgressionComplete &&
        pendingForForeground &&
        !milestoneClosedForForeground)
    if (shouldWakeForForeground) {
      returnedToForeground = true
      runtime.lastOcrScanAt = 0
      if (!offerCurrentlyOpen) {
        runtime.midGameRecovery = beginForegroundReturnRecovery(runtime.midGameRecovery, now)
      }
    }
  }
  const token = selectionToken(runtime.gameState)
  if (offerCurrentlyOpen) {
    const clickedAt = currentOfferClickedAt(now, OFFER_INTERACTION_MAX_AGE_MS)
    const rerolledAt = currentOfferRerolledAt(now)
    const pendingReroll = hasPendingRerollSlot(now)
    const shouldFastScanForClick = clickedAt > lastFastClickScanAt
    const shouldFastScanForReroll = rerolledAt > lastFastRerollScanAt
    const prioritizeOpenOfferTextOcr =
      shouldFastScanForClick || shouldFastScanForReroll || pendingReroll || returnedToForeground
    const pollInterval =
      shouldFastScanForClick || shouldFastScanForReroll || returnedToForeground
        ? FAST_OFFER_SCAN_MS
        : HOT_OFFER_POLL_INTERVAL_MS
    if (
      !prioritizeOpenOfferTextOcr &&
      isExclusiveFullscreenSuspected() &&
      now - runtime.lastOcrScanAt < EXCLUSIVE_FULLSCREEN_RETRY_MS
    )
      return
    if (now - runtime.lastOcrScanAt < pollInterval) return
    if (shouldFastScanForClick) lastFastClickScanAt = clickedAt
    if (shouldFastScanForReroll) {
      lastFastRerollScanAt = rerolledAt
      resetAutoOcrVisualCache()
    }
    const skipOcrOnEmptyClickCheck =
      shouldFastScanForClick &&
      runtime.gameState.cardSlots.length > 0 &&
      runtime.gameState.cardSlots.every((slot) => hasCompiledIconFingerprint(slot.augmentId))
    runtime.ocrBusy = true
    runtime.lastOcrScanAt = now
    try {
      const result = await captureScreenAndRecognizeAugments(
        syncService.getBundle().augments,
        runtime.lastTrackedDipBounds,
        'auto',
        {
          mode: 'auto-poll',
          offerCurrentlyOpen: true,
          skipOcrOnEmptyClickCheck,
          prioritizeOpenOfferTextOcr,
          skipIfUnchanged:
            !returnedToForeground &&
            !pendingReroll &&
            pendingUpdateOfferKey === '' &&
            runtime.emptyOfferScans === 0 &&
            runtime.midGameRecovery.consecutiveOfferMisses === 0 &&
            (runtime.gameState.unrecognizedCardSlots?.length ?? 0) === 0,
          trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds,
          hudCaptureMaskRects: runtime.hudCaptureMaskRects
        }
      )
      const completedAt = Date.now()
      if (
        !isLeagueCurrentlyForeground() ||
        isMainWindowBlockingOcr(completedAt) ||
        (runtime.lastMainWindowShownAt ?? 0) >= now
      ) {
        resetAutoOcrVisualCache()
        return
      }
      if (token !== selectionToken(runtime.gameState)) return
      if (!result.skippedUnchanged) {
        if (result.diagnosticReason) logOcrDiagnostic(result.diagnosticReason, result)
        handleCurrentOffer(result, completedAt)
      }
    } finally {
      runtime.ocrBusy = false
    }
    return
  }

  if (
    isExclusiveFullscreenSuspected() &&
    now - runtime.lastOcrScanAt < EXCLUSIVE_FULLSCREEN_RETRY_MS
  )
    return
  if (runtime.gameState.pickedAugmentIds.length >= 6) return
  const lastClosedAt = runtime.closedOfferAt.get(milestone) ?? 0
  const milestoneUnresolved = !lastClosedAt || now - lastClosedAt >= 700
  const pickedCount = runtime.gameState.pickedAugmentIds.length
  const pendingMilestone = hasPendingAugmentForLevel(runtime.latestLive.currentLevel, pickedCount)
  const milestoneClosed = runtime.closedOfferMilestones.has(milestone)
  const pendingUnclosed = pendingMilestone && !milestoneClosed
  const progressionComplete = runtime.liveProgressionComplete === true
  const recentRespawn =
    runtime.lastRespawnedAt > 0 &&
    now >= runtime.lastRespawnedAt &&
    now - runtime.lastRespawnedAt < DEATH_RECENT_RESPAWN_MS
  if (!progressionComplete && pendingUnclosed && (runtime.latestLive.isDead || recentRespawn)) {
    runtime.midGameRecovery = beginDeathOfferRecovery(runtime.midGameRecovery, milestone, now)
  }
  const recovery = runtime.midGameRecovery
  if (
    pendingOpenOfferKey &&
    (pendingOpenOfferMilestone !== milestone ||
      now < pendingOpenOfferUpdatedAt ||
      now - pendingOpenOfferUpdatedAt >= PENDING_OPEN_OFFER_TTL_MS)
  ) {
    setPendingOpenOfferKey('', now)
  }
  const isHotWindow = isRecoveryHotWindow(runtime.midGameRecovery, now)
  const occlusionWatchActive =
    pendingMilestone &&
    unclickedDismissMilestone === milestone &&
    unclickedDismissAt > 0 &&
    now >= unclickedDismissAt &&
    now - unclickedDismissAt < OCCLUSION_RETURN_WATCH_MS
  const pendingCandidate =
    pendingOpenOfferKey !== '' &&
    pendingOpenOfferMilestone === milestone &&
    now >= pendingOpenOfferUpdatedAt &&
    now - pendingOpenOfferUpdatedAt < PENDING_OPEN_OFFER_TTL_MS
  const basePollIntervalMs = resolveVisionPollIntervalMs({
    offerOpen: offerCurrentlyOpen,
    pendingCandidate,
    recoveryHot: isHotWindow,
    isDead: runtime.latestLive.isDead,
    recentlyRespawned: recentRespawn,
    pendingMilestone,
    milestoneClosed,
    progressionComplete
  })
  const shoppingDrawerIdle =
    runtime.hudShoppingDrawerOpen === true &&
    !isHotWindow &&
    !pendingCandidate &&
    !occlusionWatchActive
  const pollIntervalMs = shoppingDrawerIdle
    ? Math.max(basePollIntervalMs, 4_000)
    : occlusionWatchActive
      ? Math.min(basePollIntervalMs, OCCLUSION_POLL_INTERVAL_MS)
      : basePollIntervalMs
  const hotWindowKey =
    now < Math.max(recovery.bootstrapUntil, recovery.progressHotUntil)
      ? `progress:${milestone}`
      : now < recovery.deathRecoveryUntil
        ? `death:${recovery.deathRecoveryMilestone}`
        : now < recovery.pendingEvidenceUntil
          ? `candidate:${recovery.pendingEvidenceMilestone}`
          : now < recovery.foregroundReturnUntil
            ? `foreground:${recovery.lastForegroundRecoveryAt}`
            : occlusionWatchActive
              ? `occlusion:${unclickedDismissAt}`
              : pendingCandidate
                ? `confirm:${milestone}`
                : ''
  const textRetryIntervalMs = shoppingDrawerIdle
    ? undefined
    : occlusionWatchActive
      ? 1_400
      : !progressionComplete && pendingUnclosed
        ? runtime.latestLive.isDead || recentRespawn
          ? 1_300
          : 3_400
        : undefined
  if (!milestoneUnresolved || now - runtime.lastOcrScanAt < pollIntervalMs) return

  runtime.ocrBusy = true
  runtime.lastOcrScanAt = now
  try {
    const result = await captureScreenAndRecognizeAugments(
      syncService.getBundle().augments,
      runtime.lastTrackedDipBounds,
      'auto',
      {
        mode: 'auto-poll',
        offerCurrentlyOpen: false,
        hotWindowKey: isHotWindow || pendingCandidate || occlusionWatchActive ? hotWindowKey : '',
        textRetryIntervalMs,
        skipIfUnchanged: !pendingCandidate && !returnedToForeground,
        trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds,
        hudCaptureMaskRects:
          hasHudOffer(runtime.gameState) ||
          Boolean(
            runtime.hudWindow && !runtime.hudWindow.isDestroyed() && runtime.hudWindow.isVisible()
          )
            ? runtime.hudCaptureMaskRects
            : []
      }
    )
    const completedAt = Date.now()
    if (result.diagnosticReason) logOcrDiagnostic(result.diagnosticReason, result)
    if (
      !isLeagueCurrentlyForeground() ||
      isMainWindowBlockingOcr(completedAt) ||
      (runtime.lastMainWindowShownAt ?? 0) >= now
    ) {
      resetAutoOcrVisualCache()
      return
    }
    if (token !== selectionToken(runtime.gameState) || result.skippedUnchanged) return
    const totalSlots = resolveOfferSlotCount(
      result.totalSlots,
      result.cardSlots,
      result.matchedAugmentIds.length
    )
    if (isRecentOfferAfterimage(result.matchedAugmentIds, milestone, completedAt)) {
      setPendingOpenOfferKey('', completedAt)
      pendingUpdateOfferKey = ''
      runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
      // Do not leave the visual signature latched on a suppressed afterimage frame.
      resetAutoOcrVisualCache()
      return
    }
    const complete = result.matchedAugmentIds.length >= totalSlots
    if (result.matchedAugmentIds.length === 0) {
      if (pendingMilestone && result.textOcrDeferred && result.cardEvidence) {
        runtime.midGameRecovery = beginPendingOfferEvidence(
          runtime.midGameRecovery,
          milestone,
          completedAt
        )
        return
      }
      setPendingOpenOfferKey('', completedAt)
      runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
      return
    }
    if (complete) recordCompleteOffer(completedAt, result.matchedAugmentIds.length, totalSlots)
    if (!complete) {
      runtime.midGameRecovery = recordPartialOfferObservation(
        runtime.midGameRecovery,
        completedAt,
        result.matchedAugmentIds.length,
        totalSlots
      )
    }
    const key = offerKey(result.cardSlots)
    const partialReady =
      !complete &&
      shouldPublishEmptyPartialOffer(
        runtime.midGameRecovery,
        completedAt,
        result.matchedAugmentIds.length,
        pendingCandidate && pendingOpenOfferKey === key,
        result.confidence,
        highConfidenceSingleIcon(result)
      )
    const completeReady =
      complete &&
      ((result.matchedAugmentIds.length >= 3 && result.confidence >= 0.85) ||
        (pendingCandidate && pendingOpenOfferKey === key))
    if (!partialReady && !completeReady) {
      setPendingOpenOfferKey(key, completedAt, milestone)
      runtime.midGameRecovery = beginPendingOfferEvidence(
        runtime.midGameRecovery,
        milestone,
        completedAt
      )
      return
    }
    if ((!complete && result.confidence < 0.72) || (complete && result.confidence < 0.55)) return
    setPendingOpenOfferKey('', completedAt)
    pendingUpdateOfferKey = ''
    logDiag(
      'OCR',
      `offer-detected slots=${result.matchedAugmentIds.length}/${totalSlots} elapsed=${result.elapsedMs}ms iconHits=${result.iconMatchCount ?? 0} conf=${result.confidence}`
    )
    publishOffer(result.matchedAugmentIds, result.cardSlots, totalSlots)
    if (!complete) runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
  } finally {
    runtime.ocrBusy = false
  }
}
