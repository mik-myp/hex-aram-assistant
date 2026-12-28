import { modeRestriction } from '@shared/gameMode'
import { hasHudOffer } from '@shared/hudProjection'
import { selectionToken, observeAugmentOffer } from './augmentSelection'
import {
  recordPartialOfferFrame,
  resolveOfferSlotCount,
  findMissingOfferSlots
} from './midGameRecovery'
import { invalidatePendingClick, trackOffer } from './augmentPickTracker'
import { syncAugmentClickObserver } from './augmentClickObserver'
import {
  logOcrDiagnostic,
  resetVisionOfferPollingState,
  tickSpatialOfferRecognition
} from './visionOfferLoop'
import {
  captureScreenAndRecognizeAugments,
  resetAutoOcrVisualCache,
  type ExtendedOcrResult
} from '../ocr/augmentOcr'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import { recordUsageHud } from '../telemetry/usageTelemetry'
import {
  isLeagueCurrentlyForeground,
  toggleSpatialHud,
  syncHudBoundsToLeagueWindow
} from '../window/windowManager'

function showHudForCardsImmediately(): void {
  if (runtime.manuallyHiddenHud) return
  toggleSpatialHud(true, false)
  syncHudBoundsToLeagueWindow(true)
}

function assertManualMode(): void {
  if (runtime.gameState.connectionMode === 'lcu-champ-select') throw new Error('选人阶段无需识卡')
  const restriction = modeRestriction(runtime.gameState)
  if (restriction) throw new Error(restriction)
}

export async function triggerManualHudOcr(): Promise<ExtendedOcrResult> {
  assertManualMode()
  if (!runtime.simulatorActive) recordUsageHud('manualOcrTriggerCount')
  const deadline = Date.now() + 3500
  while (runtime.ocrBusy && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
  }
  if (runtime.ocrBusy) throw new Error('后台识卡仍繁忙，请等待当前识别完成后重试')
  assertManualMode()
  runtime.ocrBusy = true
  try {
    toggleSpatialHud(true, true)
    syncHudBoundsToLeagueWindow(true)
    const bundle = syncService.getBundle()
    const token = selectionToken(runtime.gameState)
    const wasForeground = runtime.simulatorActive || isLeagueCurrentlyForeground()
    const result = await captureScreenAndRecognizeAugments(
      bundle.augments,
      runtime.lastTrackedDipBounds,
      'auto',
      {
        mode: 'manual',
        offerCurrentlyOpen: hasHudOffer(runtime.gameState),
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
    const stillForeground = runtime.simulatorActive || isLeagueCurrentlyForeground()
    if (result.diagnosticReason || result.matchedAugmentIds.length === 0) {
      logOcrDiagnostic(result.diagnosticReason ?? 'manual-no-match', result)
    }
    // P1-01: If the game lost focus before or during manual OCR, invalidate stale click/offer state
    // so pre-blur frames can never accept hotzone clicks after refocus.
    if (
      process.platform === 'win32' &&
      !runtime.simulatorActive &&
      (!wasForeground || !stillForeground)
    ) {
      runtime.pickTracker = invalidatePendingClick(runtime.pickTracker)
      resetAutoOcrVisualCache()
      syncAugmentClickObserver(tickSpatialOfferRecognition)
      return result
    }
    if (result.matchedAugmentIds.length > 0 && token === selectionToken(runtime.gameState)) {
      runtime.emptyOfferScans = 0
      runtime.lastOcrScanAt = Date.now()
      resetVisionOfferPollingState()
      const totalSlots = resolveOfferSlotCount(
        result.totalSlots,
        result.cardSlots,
        result.matchedAugmentIds.length
      )
      runtime.midGameRecovery = recordPartialOfferFrame(
        runtime.midGameRecovery,
        Date.now(),
        result.matchedAugmentIds.length,
        totalSlots
      )
      // Manual OCR does not update the automatic signature; discard an older empty strip.
      resetAutoOcrVisualCache()
      runtime.gameState = {
        ...observeAugmentOffer(runtime.gameState, result.matchedAugmentIds, result.cardSlots),
        offerTotalSlots: totalSlots,
        unrecognizedCardSlots: findMissingOfferSlots(totalSlots, result.cardSlots)
      }
      runtime.pickTracker = trackOffer(runtime.pickTracker, runtime.gameState)
      syncAugmentClickObserver(tickSpatialOfferRecognition)
      showHudForCardsImmediately()
      broadcastGameState()
    }
    return result
  } finally {
    runtime.ocrBusy = false
  }
}
