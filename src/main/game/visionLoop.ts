import { analyzeTeamComposition } from '../ai/teamCompAnalyzer'
import { trackBuildPath } from '../ai/buildPathTracker'
import { updateItemAcquisitionOrder } from './itemAcquisitionTracker'
import { syncAugmentClickObserver } from './augmentClickObserver'
import { observeBoard, resetBoardObservation } from './boardObserver'
import { recordLiveAugmentPickRank } from './liveAugmentActions'
import {
  createPickTracker,
  inferredPick,
  applyTrackedPick,
  refreshPreDismissBaseline,
  rememberAutoInferredPick,
  observeLiveRangeStability,
  needsMeleeRangeConfirmation
} from './augmentPickTracker'
import {
  augmentMilestone as currentActiveMilestone,
  getAugmentSelection
} from '@shared/augmentSelection'
import { unknownGameMode } from '@shared/gameMode'
import { isNewChampSelectMatch } from '@shared/matchSession'
import { unobservedSelection } from './augmentSelection'
import { logDiag } from '../logger/diagLogger'
import { observeMidGameProgress, createMidGameRecoveryState } from './midGameRecovery'
import { resetVisionOfferPollingState, tickSpatialOfferRecognition } from './visionOfferLoop'
import { resetAutoOcrVisualCache } from '../ocr/augmentOcr'
import { broadcastGameState, runtime, syncService, updateService } from '../state/runtimeStore'
import { prewarmWindowsNativeOcr } from '../ocr/ocrEngineRouter'
import { cachedWindowsElevationMismatch } from './elevationParityCache'
import {
  clearHudIdleDestroyTimer,
  scheduleIdleHudHibernation,
  syncHudBoundsToLeagueWindow,
  toggleSpatialHud,
  updateElevationMismatchWarning
} from '../window/windowManager'

import { resolveManualChampSelectMode, resolveManualMode } from './manualModeConfirmation'
import { recordPickPerceptionTransition, resetPickPerceptionStats } from './pickPerceptionStats'
import { internalLiveState } from './internalLiveState'
import type { LiveMatchSnapshot } from './liveWatcher'
import { perfTelemetry } from '../logger/perfTelemetry'
import { resetHudBoundsSyncState } from '../window/hudBoundsSync'
import {
  evaluateMainWindowMatchRelease,
  resetMainWindowMatchReleaseState
} from '../window/mainWindowAutoRelease'
import {
  isLiveProgressionComplete,
  RESPAWN_MANUAL_PEEK_PROTECTION_MS
} from '../window/hudVisibilityMachine'

const DISGUISE_OR_POSSESSION_HERO_IDS = new Set(['234', '518'])

/** Guard against mid-match Viego possession (234) or Neeko disguise (518) flickering active hero identity. */
export function resolveStableLiveHeroId(
  previousHeroId: string | null,
  incomingHeroId: string | null,
  enteredNewMatch: boolean
): string | null {
  if (enteredNewMatch) return incomingHeroId || null
  if (previousHeroId && DISGUISE_OR_POSSESSION_HERO_IDS.has(previousHeroId)) {
    return previousHeroId
  }
  return incomingHeroId || previousHeroId
}

let lastSeenMilestone = 0
let lastProcessedLive: LiveMatchSnapshot | null = null

function updateLiveProgressionComplete(): boolean {
  const prev = runtime.liveProgressionComplete === true
  const live = runtime.latestLive
  if (!live?.inGame) {
    runtime.liveProgressionComplete = false
    return prev !== false
  }
  const next = isLiveProgressionComplete({
    currentLevel: live.currentLevel,
    pickedAugmentCount: runtime.gameState.pickedAugmentIds.length,
    closedMilestones: runtime.closedOfferMilestones,
    currentItemIds: live.currentItemIds,
    items: syncService.getBundle()?.items ?? {}
  })
  runtime.liveProgressionComplete = next
  return next !== prev
}

function observeInternalPickSignals(now: number): void {
  if (lastProcessedLive === runtime.latestLive || !runtime.latestLive?.inGame) return
  lastProcessedLive = runtime.latestLive
  const state = internalLiveState()
  runtime.pickTracker = refreshPreDismissBaseline(runtime.pickTracker, state)
  runtime.pickTracker = observeLiveRangeStability(runtime.pickTracker, state, now)
  const inferred = inferredPick(syncService.getBundle(), state, runtime.pickTracker, now)
  if (inferred && inferred.confidence >= 0.82) {
    const previous = runtime.gameState
    recordLiveAugmentPickRank(previous, inferred.augmentId, runtime.pickTracker.candidateIds)
    runtime.gameState = applyTrackedPick(previous, inferred)
    recordPickPerceptionTransition(
      previous,
      runtime.gameState,
      runtime.pickTracker.click?.augmentId
    )
    runtime.pickTracker = rememberAutoInferredPick(
      runtime.pickTracker,
      inferred,
      runtime.pickTracker.offerId,
      runtime.pickTracker.candidateIds
    )
  }
}

export function onInternalLiveTick(snapshot: LiveMatchSnapshot): void {
  if (!runtime.wasLiveInGame || runtime.simulatorActive) return
  const previousDead = runtime.latestLive?.isDead ?? runtime.gameState.isDead
  runtime.latestLive = snapshot
  runtime.midGameRecovery = observeMidGameProgress(runtime.midGameRecovery, {
    now: Date.now(),
    level: snapshot.currentLevel,
    currentItemIds: snapshot.currentItemIds
  })
  const previous = runtime.gameState
  observeInternalPickSignals(Date.now())
  const completionChanged = updateLiveProgressionComplete()
  if (previousDead !== snapshot.isDead || completionChanged) {
    syncHudBoundsToLeagueWindow()
  }
  if (previous !== runtime.gameState) {
    broadcastGameState()
  }
}

export { triggerManualHudOcr } from './manualHudOcr'

export function shouldTrackPreciseLiveStats(now = Date.now()): boolean {
  return (
    runtime.gameState.cardSlots.length > 0 ||
    runtime.gameState.candidateAugmentIds.length > 0 ||
    (runtime.pickTracker.dismissedAt > 0 && now - runtime.pickTracker.dismissedAt <= 6000) ||
    needsMeleeRangeConfirmation(
      syncService.getBundle(),
      runtime.gameState,
      runtime.pickTracker,
      now
    )
  )
}

export async function tickSpatialVisionAndCursor(): Promise<void> {
  syncHudBoundsToLeagueWindow()
  if (observeBoard()) return
  await tickSpatialOfferRecognition()
}

export function recomputeRealGameState(): void {
  let hudVisibilityAction: 'show' | 'hide' | null = null
  let synchronizeHudBounds = false
  let resetHudSessionState = false
  let runPendingUpdateRecheck = false
  const previous = runtime.gameState
  const confirmedLiveAfterChampSelect =
    previous.connectionMode === 'lcu-champ-select' &&
    runtime.latestLive?.inGame === true &&
    runtime.latestLive.modeSupport?.status === 'supported' &&
    (runtime.latestLive.allyHeroIds.length + runtime.latestLive.enemyHeroIds.length >= 6 ||
      runtime.latestLive.liveGameMode === 'KIWI')
  if (confirmedLiveAfterChampSelect) runtime.latestLcu = null
  const newChampSelectMatch =
    runtime.gameState.connectionMode === 'live-in-game' &&
    isNewChampSelectMatch(runtime.latestLive, runtime.latestLcu, runtime.liveGameId)
  if (newChampSelectMatch) runtime.latestLive = null
  if (!runtime.latestLcu?.inChampSelect || runtime.latestLive?.inGame || runtime.simulatorActive) {
    runtime.manualChampModeSignature = ''
  }
  if (runtime.simulatorActive) {
    if (!runtime.latestLive?.inGame && !runtime.latestLcu?.inChampSelect) return
    runtime.simulatorActive = false
  }

  if (runtime.latestLive?.inGame) {
    perfTelemetry.setActive(true)
    perfTelemetry.updateEnvironment({
      autoHideDuringCombat: runtime.currentPrefs.autoHideDuringCombat
    })
    clearHudIdleDestroyTimer()
    runtime.manualChampSelectHudReveal = false
    runtime.userPinnedHudWhileDisconnected = false

    const milestone = currentActiveMilestone(runtime.latestLive.currentLevel)
    if (milestone !== lastSeenMilestone) {
      lastSeenMilestone = milestone
      runtime.lastOcrScanAt = 0
      resetAutoOcrVisualCache()
    }

    const support = resolveManualMode(
      runtime.latestLive,
      runtime.latestLive.modeSupport || unknownGameMode()
    )
    const becameSupported =
      support.status === 'supported' && runtime.gameState.modeSupport?.status !== 'supported'
    const enteredNewMatch =
      !runtime.wasLiveInGame ||
      runtime.gameState.connectionMode === 'simulator' ||
      Boolean(support.gameId && runtime.liveGameId && support.gameId !== runtime.liveGameId)
    const now = Date.now()
    if (enteredNewMatch) {
      resetHudSessionState = true
      lastProcessedLive = null
      if (runtime.wasLiveInGame && runtime.liveGameId && support.gameId !== runtime.liveGameId) {
        perfTelemetry.setActive(false)
        perfTelemetry.setActive(true)
      }
      resetPickPerceptionStats()
      runtime.manuallyHiddenHud = false
      runtime.manualCombatPeekActive = false
      runtime.manualCombatPeekOpenedAt = 0
      runtime.manualCombatPeekUntil = 0
      runtime.manualCombatPeekInteractionActive = false
      runtime.hudInteractiveHovered = false
      runtime.hudShoppingDrawerOpen = false
      runtime.manualModeSignature = ''
      runtime.pickTracker = createPickTracker()
      runtime.liveGameId =
        previous.connectionMode === 'lcu-champ-select'
          ? (runtime.latestLcu?.gameId ?? previous.modeSupport?.gameId ?? null)
          : null
      runtime.lastOcrScanAt = 0
      runtime.emptyOfferScans = 0
      runtime.lastRespawnedAt = 0
      runtime.lastLeagueForegroundAt = 0
      runtime.lastMainWindowShownAt = 0
      runtime.liveProgressionComplete = false
      runtime.wasDeadInLive = false
      runtime.wasInChampSelect = false
      resetVisionOfferPollingState()
      resetBoardObservation()
      runtime.closedOfferMilestones.clear()
      runtime.closedOfferAt.clear()
      runtime.milestoneAttempts.clear()
      runtime.midGameRecovery = createMidGameRecoveryState(
        now,
        runtime.latestLive.currentLevel,
        runtime.latestLive.currentItemIds
      )
      resetAutoOcrVisualCache(true)
      logDiag(
        'LIVE',
        `Entered live match (hero=${runtime.latestLive.myHeroId}, lv=${runtime.latestLive.currentLevel})`
      )
    }
    runtime.midGameRecovery = observeMidGameProgress(runtime.midGameRecovery, {
      now,
      level: runtime.latestLive.currentLevel,
      currentItemIds: runtime.latestLive.currentItemIds,
      enteredNewMatch
    })
    const elevationMismatch = cachedWindowsElevationMismatch(
      enteredNewMatch || becameSupported,
      now
    )
    updateElevationMismatchWarning(elevationMismatch)
    if (
      support.status === 'supported' &&
      (enteredNewMatch || becameSupported || [6, 10, 14].includes(runtime.latestLive.currentLevel))
    ) {
      prewarmWindowsNativeOcr()
    }
    evaluateMainWindowMatchRelease({
      inSupportedLiveMatch: support.status === 'supported',
      elevationMismatch,
      enteredMatchJustNow: enteredNewMatch || becameSupported,
      now
    })
    if (runtime.wasDeadInLive && !runtime.latestLive.isDead) {
      runtime.lastRespawnedAt = Date.now()
      resetAutoOcrVisualCache()
    } else if (!runtime.wasDeadInLive && runtime.latestLive.isDead) {
      runtime.lastOcrScanAt = 0
      resetAutoOcrVisualCache()
    }
    if (
      runtime.wasDeadInLive &&
      !runtime.latestLive.isDead &&
      !runtime.hudShoppingDrawerOpen &&
      Date.now() - runtime.manualCombatPeekOpenedAt > RESPAWN_MANUAL_PEEK_PROTECTION_MS
    ) {
      runtime.manualCombatPeekActive = false
      runtime.manualCombatPeekUntil = 0
      runtime.manualCombatPeekInteractionActive = false
    }
    if (Boolean(runtime.latestLive.isDead) !== Boolean(previous.isDead)) synchronizeHudBounds = true
    runtime.wasDeadInLive = runtime.latestLive.isDead
    runtime.wasLiveInGame = true

    if (support.gameId) runtime.liveGameId = support.gameId
    if (
      support.status === 'supported' &&
      (enteredNewMatch || becameSupported || !runtime.hudWindow || runtime.hudWindow.isDestroyed())
    ) {
      hudVisibilityAction = 'show'
      synchronizeHudBounds = true
    } else if (
      support.status === 'unsupported' &&
      (enteredNewMatch || runtime.gameState.modeSupport?.status !== 'unsupported')
    ) {
      hudVisibilityAction = 'hide'
    }

    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'live-in-game',
      modeSupport: support,
      simulatorScene: undefined,
      ...(enteredNewMatch || support.status === 'unsupported'
        ? {
            augmentSelection: unobservedSelection(runtime.latestLive.currentLevel),
            selectedArchetypeId: null,
            buildPathId: undefined,
            resistanceFocus: undefined,
            enemyPurchases: undefined,
            pickedAugmentIds: [],
            pickedAugments: [],
            pickRounds: [],
            removedAugment: undefined,
            suppressedInferredAugmentIds: [],
            pendingAugmentConfirmation: undefined,
            candidateAugmentIds: [],
            cardSlots: [],
            unrecognizedCardSlots: [],
            offerTotalSlots: undefined
          }
        : {}),
      myHeroId: resolveStableLiveHeroId(
        runtime.gameState.myHeroId,
        runtime.latestLive.myHeroId,
        enteredNewMatch
      ),
      allyHeroIds: runtime.latestLive.allyHeroIds,
      benchHeroIds: [],
      subsetHeroIds: [],
      waitingBenchHeroIds: [],
      teammateHeroIds: [],
      mySpellIds: null,
      champSelectTimerPhase: null,
      clientZoomScale: null,
      enemyHeroIds: runtime.latestLive.enemyHeroIds,
      enemyPlayers: runtime.latestLive.enemyPlayers,
      enemyPurchases: runtime.latestLive.enemyPurchases,
      allyPlayers: runtime.latestLive.allyPlayers ?? [],
      lastKillerHeroId: runtime.latestLive.lastKillerHeroId ?? null,
      repeatedKiller: runtime.latestLive.repeatedKiller,
      currentLevel: runtime.latestLive.currentLevel,
      currentGold: runtime.latestLive.currentGold,
      isDead: runtime.latestLive.isDead,
      isAugmentMilestone: runtime.latestLive.isAugmentMilestone,
      liveStats: runtime.latestLive.liveStats,
      isMelee: runtime.latestLive.isMelee,
      itemAcquisitionOrder: updateItemAcquisitionOrder(
        enteredNewMatch ? undefined : runtime.gameState.itemAcquisitionOrder,
        runtime.gameState.currentItemIds,
        runtime.latestLive.currentItemIds
      ),
      currentItemIds: runtime.latestLive.currentItemIds
    }
    observeInternalPickSignals(now)
    if (updateLiveProgressionComplete()) synchronizeHudBounds = true
    runtime.gameState.resistanceFocus = analyzeTeamComposition(
      syncService.getBundle(),
      runtime.gameState
    ).resistanceFocus
    runtime.gameState.buildPathId = runtime.gameState.myHeroId
      ? trackBuildPath(
          syncService.getBundle(),
          runtime.gameState,
          runtime.gameState.myHeroId,
          runtime.gameState.buildPathId
        )?.id
      : undefined
    if (support.status !== 'supported') {
      runtime.gameState = {
        ...runtime.gameState,
        candidateAugmentIds: [],
        cardSlots: [],
        augmentSelection: unobservedSelection(runtime.latestLive.currentLevel)
      }
      resetVisionOfferPollingState()
      runtime.emptyOfferScans = 0
      resetAutoOcrVisualCache()
    }
    const selection = getAugmentSelection(runtime.gameState)
    if (selection.phase === 'confirmed' && selection.milestone < milestone) {
      runtime.gameState.augmentSelection = unobservedSelection(runtime.latestLive.currentLevel)
    }
  } else if (runtime.latestLcu?.inChampSelect && !confirmedLiveAfterChampSelect) {
    perfTelemetry.setActive(false)
    lastProcessedLive = null
    runtime.pickTracker = createPickTracker()
    runtime.manualModeSignature = ''
    runtime.wasLiveInGame = false
    resetMainWindowMatchReleaseState()
    runtime.liveProgressionComplete = false
    runtime.liveGameId = null
    const enteredChampSelect = !runtime.wasInChampSelect
    if (enteredChampSelect) {
      resetHudSessionState = true
      runtime.manualCombatPeekActive = false
      runtime.manualCombatPeekOpenedAt = 0
      runtime.manualCombatPeekUntil = 0
      runtime.manualCombatPeekInteractionActive = false
      runtime.hudInteractiveHovered = false
      runtime.hudShoppingDrawerOpen = false
      runtime.lastRespawnedAt = 0
      runtime.lastLeagueForegroundAt = 0
      resetPickPerceptionStats()
      runtime.manuallyHiddenHud = false
      runtime.closedOfferMilestones.clear()
      runtime.closedOfferAt.clear()
      runtime.milestoneAttempts.clear()
      lastSeenMilestone = 0
      resetVisionOfferPollingState()
      resetBoardObservation()
      resetAutoOcrVisualCache(true)
      resetMainWindowMatchReleaseState()
    }
    runtime.wasInChampSelect = true
    clearHudIdleDestroyTimer()
    runtime.userPinnedHudWhileDisconnected = false
    const champSupport = resolveManualChampSelectMode(
      runtime.latestLcu,
      runtime.latestLcu.modeSupport || unknownGameMode()
    )
    const champBecameSupported =
      champSupport.status === 'supported' && runtime.gameState.modeSupport?.status !== 'supported'
    if (
      champSupport.status === 'supported' &&
      (enteredChampSelect ||
        champBecameSupported ||
        !runtime.hudWindow ||
        runtime.hudWindow.isDestroyed())
    ) {
      hudVisibilityAction = 'show'
      synchronizeHudBounds = true
    } else if (
      champSupport.status === 'unsupported' &&
      (enteredChampSelect || runtime.gameState.modeSupport?.status !== 'unsupported')
    ) {
      hudVisibilityAction = 'hide'
    }
    if (enteredChampSelect || champSupport.status !== runtime.gameState.modeSupport?.status) {
      logDiag(
        'LCU',
        `ChampSelect mode=${champSupport.status}, queue=${champSupport.queueId ?? 'unknown'}, gameId=${champSupport.gameId ? 'present' : 'missing'}`
      )
    }
    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'lcu-champ-select',
      modeSupport: champSupport,
      simulatorScene: undefined,
      selectedArchetypeId: null,
      augmentSelection: undefined,
      myHeroId: runtime.latestLcu.myHeroId,
      allyHeroIds: runtime.latestLcu.allyHeroIds,
      benchHeroIds: runtime.latestLcu.benchHeroIds,
      subsetHeroIds: runtime.latestLcu.subsetHeroIds ?? [],
      waitingBenchHeroIds: runtime.latestLcu.waitingBenchHeroIds ?? [],
      teammateHeroIds: runtime.latestLcu.teammateHeroIds ?? [],
      mySpellIds: runtime.latestLcu.mySpellIds ?? null,
      champSelectTimerPhase: runtime.latestLcu.timerPhase ?? null,
      clientZoomScale: runtime.latestLcu.clientZoomScale ?? null,
      champSelectBenchEnabled: runtime.latestLcu.benchEnabled,
      champSelectBenchPayloadState: runtime.latestLcu.benchPayloadState,
      enemyHeroIds: [],
      enemyPlayers: [],
      allyPlayers: [],
      lastKillerHeroId: null,
      liveStats: undefined,
      resistanceFocus: undefined,
      buildPathId: undefined,
      currentLevel: 3,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: false,
      currentItemIds: [],
      itemAcquisitionOrder: undefined,
      pickedAugmentIds: [],
      pickedAugments: [],
      pickRounds: [],
      removedAugment: undefined,
      suppressedInferredAugmentIds: [],
      pendingAugmentConfirmation: undefined,
      candidateAugmentIds: [],
      cardSlots: []
    }
  } else {
    resetHudSessionState = previous.connectionMode !== 'disconnected'
    perfTelemetry.setActive(false)
    lastProcessedLive = null
    runtime.pickTracker = createPickTracker()
    runtime.manualModeSignature = ''
    runtime.wasLiveInGame = false
    resetMainWindowMatchReleaseState()
    runtime.liveProgressionComplete = false
    runtime.liveGameId = null
    runtime.wasInChampSelect = false
    runtime.manualCombatPeekActive = false
    runtime.manualCombatPeekOpenedAt = 0
    runtime.manualCombatPeekUntil = 0
    runtime.manualCombatPeekInteractionActive = false
    runtime.hudInteractiveHovered = false
    runtime.hudShoppingDrawerOpen = false
    runtime.manualChampSelectHudReveal = false
    runtime.lastRespawnedAt = 0
    runtime.lastLeagueForegroundAt = 0
    runPendingUpdateRecheck = runtime.pendingUpdateRecheck === true
    runtime.pendingUpdateRecheck = false
    runtime.wasDeadInLive = false
    lastSeenMilestone = 0
    resetVisionOfferPollingState()
    resetBoardObservation()
    runtime.closedOfferAt.clear()
    runtime.midGameRecovery = createMidGameRecoveryState()
    resetAutoOcrVisualCache(true)
    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'disconnected',
      lcuClientConnected: runtime.lcuClientConnected,
      enemyPlayers: [],
      allyPlayers: [],
      lastKillerHeroId: null,
      liveStats: undefined,
      resistanceFocus: undefined,
      buildPathId: undefined,
      myHeroId: null,
      allyHeroIds: [],
      enemyHeroIds: [],
      currentItemIds: [],
      itemAcquisitionOrder: undefined,
      modeSupport: undefined,
      simulatorScene: undefined,
      benchHeroIds: [],
      subsetHeroIds: [],
      waitingBenchHeroIds: [],
      teammateHeroIds: [],
      mySpellIds: null,
      champSelectTimerPhase: null,
      clientZoomScale: null,
      cardSlots: [],
      candidateAugmentIds: [],
      pickedAugmentIds: [],
      pickedAugments: [],
      pickRounds: [],
      removedAugment: undefined,
      suppressedInferredAugmentIds: [],
      pendingAugmentConfirmation: undefined,
      selectedArchetypeId: null,
      augmentSelection: undefined,
      isDead: false
    }
    scheduleIdleHudHibernation()
  }
  syncAugmentClickObserver(tickSpatialOfferRecognition)
  if (resetHudSessionState) resetHudBoundsSyncState()
  broadcastGameState()
  if (hudVisibilityAction === 'show') {
    toggleSpatialHud(true, false)
    if (synchronizeHudBounds) syncHudBoundsToLeagueWindow(true)
  } else if (hudVisibilityAction === 'hide') {
    toggleSpatialHud(false, false)
  }
  if (synchronizeHudBounds && hudVisibilityAction === null) {
    syncHudBoundsToLeagueWindow(true)
  }
  if (runPendingUpdateRecheck) {
    updateService
      .checkForUpdates()
      .catch(() => logDiag('UPDATER', 'Deferred channel recheck failed'))
  }
}
