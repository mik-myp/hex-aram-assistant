import { analyzeTeamComposition } from '../ai/teamCompAnalyzer'
import { trackBuildPath } from '../ai/buildPathTracker'
import { syncAugmentClickObserver } from './augmentClickObserver'
import { createPickTracker, inferredPick, applyTrackedPick, trackOffer, refreshPreDismissBaseline } from './augmentPickTracker'
import { augmentMilestone as currentActiveMilestone, getAugmentSelection } from '@shared/augmentSelection'
import { modeRestriction, unknownGameMode } from '@shared/gameMode'
import {
  findMissingOfferSlots,
  recordPartialOfferFrame,
  resolveOfferSlotCount
} from './midGameRecovery'
import { observeAugmentOffer, selectionToken, unobservedSelection } from './augmentSelection'
import { appendLocalMatchRecord } from '../data/matchHistoryStore'
import { logDiag } from '../logger/diagLogger'
import { observeMidGameProgress, createMidGameRecoveryState } from './midGameRecovery'
import { resetVisionOfferPollingState, tickSpatialOfferRecognition } from './visionOfferLoop'
import {
  captureScreenAndRecognizeAugments,
  resetAutoOcrVisualCache,
  type ExtendedOcrResult
} from '../ocr/augmentOcr'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import { prewarmWindowsNativeOcr } from '../ocr/ocrEngineRouter'
import { cachedWindowsElevationMismatch } from './elevationParityCache'
import {
  clearHudIdleDestroyTimer,
  scheduleIdleHudHibernation,
  syncHudBoundsToLeagueWindow,
  toggleSpatialHud,
  updateElevationMismatchWarning
} from '../window/windowManager'

import { resolveManualMode } from './manualModeConfirmation'

let lastSeenMilestone = 0

function showHudForCardsImmediately(): void {
  if (runtime.manuallyHiddenHud) return
  toggleSpatialHud(true, false)
  syncHudBoundsToLeagueWindow(true)
}

function flushCompletedMatchHistory(): void {
  if (!runtime.wasLiveInGame || !runtime.eligibleMatchForHistory || !runtime.gameState.myHeroId) {
    return
  }
  const wallSec = Math.max(0, Math.round((Date.now() - runtime.matchEnteredAt) / 1000))
  const stats = runtime.lastLiveMatchStats
  const durationSec = stats && stats.gameTimeSec > 0 ? stats.gameTimeSec : wallSec
  appendLocalMatchRecord({
    durationSec,
    heroId: runtime.gameState.myHeroId,
    finalLevel: runtime.gameState.currentLevel,
    pickedAugmentIds: [...runtime.gameState.pickedAugmentIds],
    finalItemIds: [...runtime.gameState.currentItemIds],
    kills: stats?.kills,
    deaths: stats?.deaths,
    assists: stats?.assists,
    result: stats?.result ?? 'unknown'
  }).catch(() => {})
  runtime.lastLiveMatchStats = null
  runtime.eligibleMatchForHistory = false
}

export async function triggerManualHudOcr(): Promise<ExtendedOcrResult> {
  const restriction = modeRestriction(runtime.gameState)
  if (restriction) throw new Error(restriction)
  if (runtime.ocrBusy) throw new Error('正在识别中，请稍候重试')
  runtime.ocrBusy = true
  try {
    toggleSpatialHud(true, true)
    syncHudBoundsToLeagueWindow(true)
    const bundle = syncService.getBundle()
    const token = selectionToken(runtime.gameState)
    const result = await captureScreenAndRecognizeAugments(
      bundle.augments,
      runtime.lastTrackedDipBounds,
      runtime.currentPrefs.ocrEngineMode,
        {
          mode: 'manual',
          trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds,
          hudCaptureMaskRects: runtime.hudCaptureMaskRects
        }
    )
    if (result.matchedAugmentIds.length > 0 && token === selectionToken(runtime.gameState)) {
      runtime.emptyOfferScans = 0
      resetVisionOfferPollingState()
      const totalSlots = resolveOfferSlotCount(
        result.totalSlots, result.cardSlots, result.matchedAugmentIds.length
      )
      runtime.midGameRecovery = recordPartialOfferFrame(
        runtime.midGameRecovery, Date.now(), result.matchedAugmentIds.length, totalSlots
      )
      // Manual OCR does not update the automatic signature; discard an older empty strip.
      resetAutoOcrVisualCache()
      runtime.gameState = {
        ...observeAugmentOffer(runtime.gameState, result.matchedAugmentIds, result.cardSlots),
        offerTotalSlots: totalSlots,
        unrecognizedCardSlots: findMissingOfferSlots(totalSlots, result.cardSlots)
      }
      runtime.pickTracker = trackOffer(runtime.pickTracker, runtime.gameState)
      showHudForCardsImmediately()
      broadcastGameState()
    }
    return result
  } finally {
    runtime.ocrBusy = false
  }
}

export async function tickSpatialVisionAndCursor(): Promise<void> {
  syncHudBoundsToLeagueWindow()
  await tickSpatialOfferRecognition()
}

export function recomputeRealGameState(): void {
  if (runtime.simulatorActive) {
    if (!runtime.latestLive?.inGame && !runtime.latestLcu?.inChampSelect) return
    runtime.simulatorActive = false
  }

  if (runtime.latestLive?.inGame) {
    clearHudIdleDestroyTimer()
    runtime.userPinnedHudWhileDisconnected = false

    const milestone = currentActiveMilestone(runtime.latestLive.currentLevel)
    if (milestone !== lastSeenMilestone) {
      lastSeenMilestone = milestone
      resetAutoOcrVisualCache()
    }

    const support = resolveManualMode(runtime.latestLive, runtime.latestLive.modeSupport || unknownGameMode())
    const becameSupported = support.status === 'supported' && runtime.gameState.modeSupport?.status !== 'supported'
    const enteredNewMatch = !runtime.wasLiveInGame || runtime.gameState.connectionMode === 'simulator' ||
      Boolean(support.gameId && runtime.liveGameId && support.gameId !== runtime.liveGameId)
    const now = Date.now()
    if (enteredNewMatch) {
      if (runtime.wasLiveInGame) flushCompletedMatchHistory()
      runtime.manualModeSignature = ''
      runtime.pickTracker = createPickTracker()
      runtime.liveGameId = null
      runtime.eligibleMatchForHistory = false
      runtime.matchEnteredAt = Date.now()
      runtime.lastLiveMatchStats = null
      runtime.lastOcrScanAt = 0
      runtime.emptyOfferScans = 0
      runtime.lastRespawnedAt = 0
      runtime.wasDeadInLive = false
      runtime.wasInChampSelect = false
      resetVisionOfferPollingState()
      runtime.closedOfferMilestones.clear()
      runtime.closedOfferAt.clear()
      runtime.milestoneAttempts.clear()
      runtime.midGameRecovery = createMidGameRecoveryState(
        now, runtime.latestLive.currentLevel, runtime.latestLive.currentGold
      )
      resetAutoOcrVisualCache()
      logDiag(
        'LIVE',
        `Entered live match (hero=${runtime.latestLive.myHeroId}, lv=${runtime.latestLive.currentLevel})`
      )
    }
    runtime.midGameRecovery = observeMidGameProgress(runtime.midGameRecovery, {
      now,
      level: runtime.latestLive.currentLevel,
      gold: runtime.latestLive.currentGold,
      enteredNewMatch: enteredNewMatch || becameSupported
    })
    const elevationMismatch = cachedWindowsElevationMismatch(enteredNewMatch || becameSupported, now)
    updateElevationMismatchWarning(elevationMismatch)
    if (support.status === 'supported' &&
      (enteredNewMatch || becameSupported || [6, 10, 14].includes(runtime.latestLive.currentLevel))) {
      prewarmWindowsNativeOcr()
    }
    if (
      support.status === 'supported' &&
      !elevationMismatch &&
      (enteredNewMatch || becameSupported) &&
      runtime.currentPrefs.releaseMainOnMatch !== false &&
      runtime.mainWindow &&
      !runtime.mainWindow.isDestroyed()
    ) {
      runtime.mainWindow.destroy()
      runtime.mainWindow = null
    }
    if (runtime.wasDeadInLive && !runtime.latestLive.isDead) {
      runtime.lastRespawnedAt = Date.now()
      resetAutoOcrVisualCache()
    } else if (!runtime.wasDeadInLive && runtime.latestLive.isDead) {
      resetAutoOcrVisualCache()
    }
    runtime.wasDeadInLive = runtime.latestLive.isDead
    runtime.wasLiveInGame = true

    if (support.gameId) runtime.liveGameId = support.gameId
    if (support.status === 'supported') runtime.eligibleMatchForHistory = true
    if (support.status === 'unsupported') runtime.eligibleMatchForHistory = false
    if (support.status === 'supported' && (enteredNewMatch || becameSupported || !runtime.hudWindow || runtime.hudWindow.isDestroyed())) {
      toggleSpatialHud(true, false)
    } else if (support.status === 'unsupported' && (enteredNewMatch || runtime.gameState.modeSupport?.status !== 'unsupported')) {
      toggleSpatialHud(false, false)
    }

    runtime.lastLiveMatchStats = {
      kills: runtime.latestLive.myHeroId ? runtime.latestLive.myKills : (runtime.lastLiveMatchStats?.kills ?? 0),
      deaths: runtime.latestLive.myHeroId ? runtime.latestLive.myDeaths : (runtime.lastLiveMatchStats?.deaths ?? 0),
      assists: runtime.latestLive.myHeroId ? runtime.latestLive.myAssists : (runtime.lastLiveMatchStats?.assists ?? 0),
      gameTimeSec: Math.max(
        runtime.lastLiveMatchStats?.gameTimeSec ?? 0,
        runtime.latestLive.gameTimeSec
      ),
      result:
        runtime.latestLive.matchResult !== 'unknown'
          ? runtime.latestLive.matchResult
          : (runtime.lastLiveMatchStats?.result ?? 'unknown')
    }

    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'live-in-game',
      modeSupport: support,
      simulatorScene: undefined,
      ...(enteredNewMatch || support.status === 'unsupported' ? {
        augmentSelection: unobservedSelection(runtime.latestLive.currentLevel),
        selectedArchetypeId: null, buildPathId: undefined, resistanceFocus: undefined,
        pickedAugmentIds: [],
        pickedAugments: [], suppressedInferredAugmentIds: [], pendingAugmentConfirmation: undefined,
        candidateAugmentIds: [],
        cardSlots: [],
        unrecognizedCardSlots: [],
        offerTotalSlots: undefined
      } : {}),
      myHeroId: runtime.latestLive.myHeroId || (enteredNewMatch ? null : runtime.gameState.myHeroId),
      allyHeroIds: runtime.latestLive.allyHeroIds,
      benchHeroIds: [],
      enemyHeroIds: runtime.latestLive.enemyHeroIds,
      enemyPlayers: runtime.latestLive.enemyPlayers,
      allyPlayers: runtime.latestLive.allyPlayers ?? [],
      lastKillerHeroId: runtime.latestLive.lastKillerHeroId ?? null,
      currentLevel: runtime.latestLive.currentLevel,
      currentGold: runtime.latestLive.currentGold,
      isDead: runtime.latestLive.isDead,
      isAugmentMilestone: runtime.latestLive.isAugmentMilestone,
      liveStats: runtime.latestLive.liveStats,
      currentItemIds: runtime.latestLive.currentItemIds
    }
    runtime.pickTracker = refreshPreDismissBaseline(runtime.pickTracker, runtime.gameState)
    runtime.gameState.resistanceFocus = analyzeTeamComposition(syncService.getBundle(), runtime.gameState).resistanceFocus
    runtime.gameState.buildPathId = runtime.gameState.myHeroId
      ? trackBuildPath(syncService.getBundle(), runtime.gameState, runtime.gameState.myHeroId, runtime.gameState.buildPathId)?.id : undefined
    const inferred = inferredPick(syncService.getBundle(), runtime.gameState, runtime.pickTracker, now)
    if (inferred && inferred.confidence >= 0.82) runtime.gameState = applyTrackedPick(runtime.gameState, inferred)
    if (support.status !== 'supported') {
      runtime.gameState = { ...runtime.gameState, candidateAugmentIds: [], cardSlots: [],
        augmentSelection: unobservedSelection(runtime.latestLive.currentLevel) }
      resetVisionOfferPollingState()
      runtime.emptyOfferScans = 0
      resetAutoOcrVisualCache()
    }
    const selection = getAugmentSelection(runtime.gameState)
    if (selection.phase === 'confirmed' && selection.milestone < milestone) {
      runtime.gameState.augmentSelection = unobservedSelection(runtime.latestLive.currentLevel)
    }
  } else if (runtime.latestLcu?.inChampSelect) {
    flushCompletedMatchHistory()
    runtime.pickTracker = createPickTracker()
    runtime.manualModeSignature = ''
    runtime.wasLiveInGame = false
    runtime.liveGameId = null
    const enteredChampSelect = !runtime.wasInChampSelect
    if (enteredChampSelect) {
      runtime.closedOfferMilestones.clear()
      runtime.closedOfferAt.clear()
      runtime.milestoneAttempts.clear()
      lastSeenMilestone = 0
      resetVisionOfferPollingState()
      resetAutoOcrVisualCache()
    }
    runtime.wasInChampSelect = true
    clearHudIdleDestroyTimer()
    runtime.userPinnedHudWhileDisconnected = false
    const champSupport = runtime.latestLcu.modeSupport || unknownGameMode()
    const champBecameSupported = champSupport.status === 'supported' && runtime.gameState.modeSupport?.status !== 'supported'
    if (enteredChampSelect || champSupport.status !== runtime.gameState.modeSupport?.status) {
      logDiag('LCU', `ChampSelect mode=${champSupport.status}, queue=${champSupport.queueId ?? 'unknown'}, gameId=${champSupport.gameId ? 'present' : 'missing'}`)
    }
    if (champSupport.status === 'supported' && (enteredChampSelect || champBecameSupported || !runtime.hudWindow || runtime.hudWindow.isDestroyed())) {
      toggleSpatialHud(true, false)
      syncHudBoundsToLeagueWindow(true)
    } else if (champSupport.status === 'unsupported' && (enteredChampSelect || runtime.gameState.modeSupport?.status !== 'unsupported')) {
      toggleSpatialHud(false, false)
    }
    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'lcu-champ-select',
      modeSupport: runtime.latestLcu.modeSupport || unknownGameMode(),
      simulatorScene: undefined,
      selectedArchetypeId: null,
      augmentSelection: undefined,
      myHeroId: runtime.latestLcu.myHeroId,
      allyHeroIds: runtime.latestLcu.allyHeroIds,
      benchHeroIds: runtime.latestLcu.benchHeroIds,
      enemyHeroIds: [],
      enemyPlayers: [], allyPlayers: [], lastKillerHeroId: null, liveStats: undefined, resistanceFocus: undefined, buildPathId: undefined,
      currentLevel: 3,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: false,
      currentItemIds: [],
      pickedAugmentIds: [],
      pickedAugments: [], suppressedInferredAugmentIds: [], pendingAugmentConfirmation: undefined,
      candidateAugmentIds: [],
      cardSlots: []
    }
  } else {
    flushCompletedMatchHistory()
    runtime.pickTracker = createPickTracker()
    runtime.manualModeSignature = ''
    runtime.wasLiveInGame = false
    runtime.liveGameId = null
    runtime.eligibleMatchForHistory = false
    runtime.wasInChampSelect = false
    runtime.wasDeadInLive = false
    lastSeenMilestone = 0
    resetVisionOfferPollingState()
    runtime.closedOfferAt.clear()
    runtime.midGameRecovery = createMidGameRecoveryState()
    resetAutoOcrVisualCache()
    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'disconnected',
      enemyPlayers: [], allyPlayers: [], lastKillerHeroId: null, liveStats: undefined, resistanceFocus: undefined, buildPathId: undefined,
      myHeroId: null, allyHeroIds: [], enemyHeroIds: [], currentItemIds: [],
      modeSupport: undefined,
      simulatorScene: undefined,
      benchHeroIds: [],
      cardSlots: [],
      candidateAugmentIds: [],
      pickedAugmentIds: [],
      pickedAugments: [], suppressedInferredAugmentIds: [], pendingAugmentConfirmation: undefined,
      selectedArchetypeId: null,
      augmentSelection: undefined,
      isDead: false
    }
    scheduleIdleHudHibernation()
  }
  syncAugmentClickObserver()
  broadcastGameState()
}
