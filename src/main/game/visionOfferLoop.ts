import { syncAugmentClickObserver } from './augmentClickObserver'
import { hudOcrCaptureMasks } from './hudOcrCapturePolicy'
import {
  trackOffer,
  trackResidual,
  closeTrackedOffer,
  markFirstMissingFrame,
  clearFirstMissingFrame,
  rememberAutoInferredPick,
  retractOverlappingAutoPick
} from './augmentPickTracker'
import { augmentMilestone, getAugmentSelection } from '@shared/augmentSelection'
import { modeRestriction } from '@shared/gameMode'
import {
  dismissAugmentOffer,
  observeAugmentOffer,
  selectionToken
} from './augmentSelection'
import {
  clearPartialOfferHold,
  findMissingOfferSlots,
  isRecoveryHotWindow,
  recordOfferMiss,
  recordPartialOfferObservation,
  recordPartialOfferFrame,
  resolveOfferSlotCount,
  shouldPublishEmptyPartialOffer,
  shouldPublishPartialOffer,
  shouldRetainOfferAfterMiss
} from './midGameRecovery'
import { logDiag } from '../logger/diagLogger'
import { recordPickPerceptionTransition } from './pickPerceptionStats'
import { isTwoCharacterAugmentName } from '@shared/pinyin'
import { captureScreenAndRecognizeAugments } from '../ocr/augmentOcr'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import {
  isLeagueCurrentlyForeground,
  syncHudBoundsToLeagueWindow,
  toggleSpatialHud
} from '../window/windowManager'

let pendingOpenOfferKey = ''
let pendingUpdateOfferKey = ''
const diagnosticAt = new Map<string, number>()

export function logOcrDiagnostic(reason: string, result?: { elapsedMs: number; iconMatchCount?: number;
  confidence: number; matchedAugmentIds?: string[] }): void {
  const now = Date.now()
  if (now - (diagnosticAt.get(reason) ?? 0) < 10_000) return
  diagnosticAt.set(reason, now)
  logDiag('OCR', `${reason}${result ? ` elapsed=${result.elapsedMs}ms iconHits=${result.iconMatchCount ?? 0} matches=${result.matchedAugmentIds?.length ?? 0} conf=${result.confidence}` : ''}`)
}

function highConfidenceSingleIcon(result: Awaited<ReturnType<typeof captureScreenAndRecognizeAugments>>): boolean {
  return result.matchedAugmentIds.length === 1 && result.partialIconEvidence === true &&
    result.iconMatchCount === 1 && (result.iconConfidence ?? 0) >= 0.90 &&
    !isTwoCharacterAugmentName(syncService.getBundle().augments[result.matchedAugmentIds[0]]?.name)
}

export function resetVisionOfferPollingState(): void {
  pendingOpenOfferKey = ''
  pendingUpdateOfferKey = ''
}

function showHudForCardsImmediately(): void {
  if (runtime.manuallyHiddenHud) return
  toggleSpatialHud(true, false)
  syncHudBoundsToLeagueWindow(true)
}

function offerKey(slots: readonly { slotIndex: number; augmentId: string }[]): string {
  return slots.map((slot) => `${slot.slotIndex}:${slot.augmentId}`).join(',')
}

function publishOffer(
  ids: string[],
  slots: typeof runtime.gameState.cardSlots,
  totalSlots: 2 | 3 | 4
): void {
  const milestone = getAugmentSelection(runtime.gameState).milestone
  const retraction = retractOverlappingAutoPick(
    runtime.gameState, runtime.pickTracker, ids, milestone, Date.now()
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
  runtime.pickTracker = trackOffer(runtime.pickTracker, runtime.gameState, Date.now())
  runtime.closedOfferMilestones.delete(getAugmentSelection(runtime.gameState).milestone)
  runtime.closedOfferAt.delete(getAugmentSelection(runtime.gameState).milestone)
  syncAugmentClickObserver()
  showHudForCardsImmediately()
  broadcastGameState()
}

function recordCompleteOffer(now: number, count: number, totalSlots: 2 | 3 | 4): void {
  runtime.midGameRecovery = recordPartialOfferFrame(
    runtime.midGameRecovery, now, count, totalSlots
  )
}

export function handleCurrentOffer(
  result: Awaited<ReturnType<typeof captureScreenAndRecognizeAugments>>,
  now: number
): void {
  runtime.pickTracker = trackResidual(runtime.pickTracker, result.matchedAugmentIds)
  if (result.matchedAugmentIds.length > 0) {
    runtime.pickTracker = clearFirstMissingFrame(runtime.pickTracker)
    const totalSlots = resolveOfferSlotCount(
      result.totalSlots,
      result.cardSlots,
      result.matchedAugmentIds.length
    )
    const complete = result.matchedAugmentIds.length >= totalSlots
    if (complete) {
      recordCompleteOffer(now, result.matchedAugmentIds.length, totalSlots)
      const nextKey = offerKey(result.cardSlots)
      const currentKey = offerKey(runtime.gameState.cardSlots)
      if (currentKey === nextKey) {
        pendingUpdateOfferKey = ''
      } else if (pendingUpdateOfferKey === nextKey) {
        pendingUpdateOfferKey = ''
        pendingOpenOfferKey = ''
        publishOffer(result.matchedAugmentIds, result.cardSlots, totalSlots)
      } else {
        pendingUpdateOfferKey = nextKey
      }
      runtime.emptyOfferScans = 0
      return
    }

    pendingUpdateOfferKey = ''
    const hadCompleteOffer = runtime.midGameRecovery.lastCompleteOfferAt > 0 &&
      runtime.gameState.cardSlots.length >= (runtime.gameState.offerTotalSlots ?? 3)
    if (hadCompleteOffer) {
      runtime.midGameRecovery = recordOfferMiss(runtime.midGameRecovery)
      if (shouldRetainOfferAfterMiss(runtime.midGameRecovery, now, runtime.pickTracker.click?.at)) return
      const currentIds = new Set(runtime.gameState.cardSlots.map(slot => slot.augmentId))
      const containsNewId = result.cardSlots.some(slot => !currentIds.has(slot.augmentId))
      if (!containsNewId) {
        pendingOpenOfferKey = ''
        return
      }
    }

    runtime.midGameRecovery = recordPartialOfferObservation(
      runtime.midGameRecovery, now, result.matchedAugmentIds.length, totalSlots
    )
    const nextKey = offerKey(result.cardSlots)
    const partialReady = shouldPublishPartialOffer(runtime.midGameRecovery, now,
      result.matchedAugmentIds.length, highConfidenceSingleIcon(result))
    const stableRefresh = hadCompleteOffer && pendingOpenOfferKey === nextKey
    const initialOfferReady = !hadCompleteOffer &&
      (pendingOpenOfferKey === nextKey || runtime.gameState.candidateAugmentIds.length > 0)
    if (partialReady && (stableRefresh || initialOfferReady)) {
      publishOffer(result.matchedAugmentIds, result.cardSlots, totalSlots)
      pendingOpenOfferKey = ''
      runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
    } else {
      pendingOpenOfferKey = nextKey
    }
    runtime.emptyOfferScans = 0
    return
  }

  pendingUpdateOfferKey = ''
  runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
  runtime.pickTracker = markFirstMissingFrame(runtime.pickTracker, now)
  runtime.midGameRecovery = recordOfferMiss(runtime.midGameRecovery)
  runtime.emptyOfferScans++
  if (shouldRetainOfferAfterMiss(runtime.midGameRecovery, now, runtime.pickTracker.click?.at)) return
  if (runtime.emptyOfferScans < 2) return

  runtime.emptyOfferScans = 0
  pendingOpenOfferKey = ''
  pendingUpdateOfferKey = ''
  const milestone = getAugmentSelection(runtime.gameState).milestone
  runtime.closedOfferMilestones.add(milestone)
  runtime.closedOfferAt.set(milestone, now)
  runtime.pickTracker = { ...runtime.pickTracker, dismissedAt: now }
  const tracker = runtime.pickTracker
  const dismissed = closeTrackedOffer(syncService.getBundle(), runtime.gameState, tracker, now)
  recordPickPerceptionTransition(runtime.gameState, dismissed, tracker.click?.augmentId)
  const inferred = dismissed.pickedAugments?.at(-1)
  if (inferred && inferred.pickedAt === now) {
    runtime.pickTracker = rememberAutoInferredPick(tracker, inferred, tracker.offerId, tracker.candidateIds)
  }
  runtime.gameState = {
    ...dismissAugmentOffer(dismissed),
    unrecognizedCardSlots: [],
    offerTotalSlots: undefined
  }
  syncAugmentClickObserver()
  broadcastGameState()
}

export async function tickSpatialOfferRecognition(): Promise<void> {
  if (
    runtime.simulatorActive ||
    !runtime.latestLive?.inGame ||
    runtime.ocrBusy
  ) return
  if (modeRestriction(runtime.gameState) !== null) { logOcrDiagnostic('mode-restricted'); return }
  if (!isLeagueCurrentlyForeground()) { logOcrDiagnostic('not-foreground'); return }

  const milestone = augmentMilestone(runtime.latestLive.currentLevel)
  const offerCurrentlyOpen = runtime.gameState.cardSlots.length > 0 ||
    runtime.gameState.candidateAugmentIds.length > 0
  if (!runtime.currentPrefs.autoOcrOnMilestone && !offerCurrentlyOpen) return
  const now = Date.now()
  const token = selectionToken(runtime.gameState)
  if (offerCurrentlyOpen) {
    if (now - runtime.lastOcrScanAt < 450) return
    runtime.ocrBusy = true
    runtime.lastOcrScanAt = now
    try {
      const result = await captureScreenAndRecognizeAugments(
        syncService.getBundle().augments,
        runtime.lastTrackedDipBounds,
        runtime.currentPrefs.ocrEngineMode,
        {
          mode: 'auto-poll',
          skipIfUnchanged: pendingUpdateOfferKey === '' && runtime.emptyOfferScans === 0 &&
            runtime.midGameRecovery.consecutiveOfferMisses === 0 &&
            (runtime.gameState.unrecognizedCardSlots?.length ?? 0) === 0,
          trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds,
          hudCaptureMaskRects: hudOcrCaptureMasks(runtime.hudCaptureMaskRects, runtime.currentPrefs.excludeHudFromCapture)
        }
      )
      if (token !== selectionToken(runtime.gameState)) return
      if (!result.skippedUnchanged) {
        if (result.diagnosticReason) logOcrDiagnostic(result.diagnosticReason, result)
        handleCurrentOffer(result, now)
      }
    } finally {
      runtime.ocrBusy = false
    }
    return
  }

  if (runtime.gameState.pickedAugmentIds.length >= 6) return
  const lastClosedAt = runtime.closedOfferAt.get(milestone) ?? 0
  const milestoneUnresolved = !lastClosedAt || now - lastClosedAt >= 4000
  const isHotWindow = isRecoveryHotWindow(runtime.midGameRecovery, now) ||
    runtime.latestLive.isDead || now - runtime.lastRespawnedAt <= 25_000
  const pollIntervalMs = isHotWindow ? 600 : 2200
  if (!milestoneUnresolved || now - runtime.lastOcrScanAt < pollIntervalMs) return

  runtime.ocrBusy = true
  runtime.lastOcrScanAt = now
  try {
    const result = await captureScreenAndRecognizeAugments(
      syncService.getBundle().augments,
      runtime.lastTrackedDipBounds,
      runtime.currentPrefs.ocrEngineMode,
      {
        mode: 'auto-poll',
        skipIfUnchanged: pendingOpenOfferKey === '',
        trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds,
        hudCaptureMaskRects: hudOcrCaptureMasks(runtime.hudCaptureMaskRects, runtime.currentPrefs.excludeHudFromCapture)
      }
    )
    if (result.diagnosticReason) logOcrDiagnostic(result.diagnosticReason, result)
    if (token !== selectionToken(runtime.gameState) || result.skippedUnchanged) return
    const totalSlots = resolveOfferSlotCount(
      result.totalSlots, result.cardSlots, result.matchedAugmentIds.length
    )
    const complete = result.matchedAugmentIds.length >= totalSlots
    if (result.matchedAugmentIds.length === 0) {
      pendingOpenOfferKey = ''
      runtime.midGameRecovery = clearPartialOfferHold(runtime.midGameRecovery)
      return
    }
    if (complete) recordCompleteOffer(now, result.matchedAugmentIds.length, totalSlots)
    if (!complete) {
      runtime.midGameRecovery = recordPartialOfferObservation(
        runtime.midGameRecovery, now, result.matchedAugmentIds.length, totalSlots
      )
    }
    const key = offerKey(result.cardSlots)
    const partialReady = !complete && shouldPublishEmptyPartialOffer(
      runtime.midGameRecovery, now, result.matchedAugmentIds.length,
      pendingOpenOfferKey === key, result.confidence, highConfidenceSingleIcon(result)
    )
    const completeReady = complete &&
      (result.matchedAugmentIds.length >= 3 && result.confidence >= 0.85 || pendingOpenOfferKey === key)
    if (!partialReady && !completeReady) {
      pendingOpenOfferKey = key
      return
    }
    if ((!complete && result.confidence < 0.72) || (complete && result.confidence < 0.55)) return
    pendingOpenOfferKey = ''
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
