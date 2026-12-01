import { augmentMilestone as currentActiveMilestone, getAugmentSelection } from '@shared/augmentSelection'
import { modeRestriction, unknownGameMode } from '@shared/gameMode'
import { dismissAugmentOffer, observeAugmentOffer, selectionToken, unobservedSelection } from './augmentSelection'
import { appendLocalMatchRecord } from '../data/matchHistoryStore'
import { logDiag } from '../logger/diagLogger'
import {
  captureScreenAndRecognizeAugments,
  resetAutoOcrVisualCache,
  type ExtendedOcrResult
} from '../ocr/augmentOcr'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import {
  clearHudIdleDestroyTimer,
  ensureHudTopmost,
  isLeagueCurrentlyForeground,
  scheduleIdleHudHibernation,
  syncHudBoundsToLeagueWindow,
  toggleSpatialHud
} from '../window/windowManager'

let lastSeenMilestone = 0
let lastMilestoneEnteredAt = 0
let pendingOpenOfferKey = ''
let pendingUpdateOfferKey = ''

function showHudForCardsImmediately(): void {
  if (runtime.manuallyHiddenHud) return
  toggleSpatialHud(true, false)
  syncHudBoundsToLeagueWindow(true)
  ensureHudTopmost(runtime.hudWindow)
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
      { mode: 'manual', trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds }
    )
    if (result.matchedAugmentIds.length > 0 && token === selectionToken(runtime.gameState)) {
      runtime.emptyOfferScans = 0
      pendingOpenOfferKey = ''
      pendingUpdateOfferKey = ''
      // Manual OCR does not update the automatic signature; discard an older empty strip.
      resetAutoOcrVisualCache()
      runtime.gameState = observeAugmentOffer(runtime.gameState, result.matchedAugmentIds, result.cardSlots)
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

  if (
    runtime.simulatorActive ||
    !runtime.latestLive?.inGame ||
    modeRestriction(runtime.gameState) !== null ||
    runtime.ocrBusy
  ) {
    return
  }

  // Pause auto-OCR while League is not foreground so Alt+Tab never causes false dismissal or wasted CPU
  if (!isLeagueCurrentlyForeground()) {
    return
  }

  const m = currentActiveMilestone(runtime.latestLive.currentLevel)
  const offerCurrentlyOpen = runtime.gameState.cardSlots.length > 0 ||
    runtime.gameState.candidateAugmentIds.length > 0
  // The preference disables discovery, not cleanup of cards already shown by manual OCR.
  if (!runtime.currentPrefs.autoOcrOnMilestone && !offerCurrentlyOpen) return
  const now = Date.now()
  const token = selectionToken(runtime.gameState)

  // Phase A: Augment 3-pick badges are currently shown -> watch for reroll or dismissal rapidly (450ms)
  if (offerCurrentlyOpen) {
    if (now - runtime.lastOcrScanAt < 450) return
    runtime.ocrBusy = true
    runtime.lastOcrScanAt = now
    try {
      const bundle = syncService.getBundle()
      const res = await captureScreenAndRecognizeAugments(
        bundle.augments,
        runtime.lastTrackedDipBounds,
        runtime.currentPrefs.ocrEngineMode,
        {
          mode: 'auto-poll',
          // Both a reroll and a possible closure need their second read on stable pixels.
          skipIfUnchanged: pendingUpdateOfferKey === '' && runtime.emptyOfferScans === 0,
          trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds
        }
      )
      if (token !== selectionToken(runtime.gameState)) return

      // Strip pixels unchanged -> cards are still open and player is still reading; 0 OCR cost!
      if (res.skippedUnchanged) {
        return
      }

      if (res.matchedAugmentIds.length >= 2) {
        runtime.emptyOfferScans = 0
        const prevKey = runtime.gameState.cardSlots.map((c) => `${c.slotIndex}:${c.augmentId}`).join(',')
        const nextKey = res.cardSlots.map((c) => `${c.slotIndex}:${c.augmentId}`).join(',')
        if (prevKey === nextKey) {
          pendingUpdateOfferKey = ''
        } else if (pendingUpdateOfferKey === nextKey) {
          // Confirmed on 2 consecutive scans (genuine reroll, not 1-frame hover/shimmer flicker!)
          pendingUpdateOfferKey = ''
          runtime.gameState = observeAugmentOffer(runtime.gameState, res.matchedAugmentIds, res.cardSlots)
          showHudForCardsImmediately()
          broadcastGameState()
        } else {
          pendingUpdateOfferKey = nextKey
        }
      } else {
        pendingUpdateOfferKey = ''
        // Always confirm closure twice. One noisy frame is insufficient at any offer age.
        runtime.emptyOfferScans++
        if (runtime.emptyOfferScans >= 2) {
          runtime.emptyOfferScans = 0
          pendingOpenOfferKey = ''
          pendingUpdateOfferKey = ''
          // Only throttle this milestone's scans; disappearance is not a chosen-card signal.
          runtime.closedOfferMilestones.add(getAugmentSelection(runtime.gameState).milestone)
          runtime.gameState = dismissAugmentOffer(runtime.gameState)
          broadcastGameState()
        }
      }
    } finally {
      runtime.ocrBusy = false
    }
    return
  }

  // Phase B: Waiting for 3/4-pick modal to appear -> allow up to 6 picked augments (covers Transmute Chaos & bonus rounds!)
  if (runtime.gameState.pickedAugmentIds.length >= 6) return

  const milestoneUnresolved = !runtime.closedOfferMilestones.has(m)
  const inRespawnFountainGrace = now - runtime.lastRespawnedAt <= 25_000
  const inLevel3OpeningGrace = m === 3 && now - runtime.matchEnteredAt <= 180_000
  const inFreshMilestoneGrace = now - lastMilestoneEnteredAt <= 90_000
  const isHotWindow =
    milestoneUnresolved &&
    (inLevel3OpeningGrace ||
      runtime.latestLive.isDead ||
      inRespawnFountainGrace ||
      inFreshMilestoneGrace)

  const pollIntervalMs = isHotWindow ? 700 : 2200
  if (now - runtime.lastOcrScanAt < pollIntervalMs) return

  runtime.ocrBusy = true
  runtime.lastOcrScanAt = now
  try {
    const bundle = syncService.getBundle()
    const res = await captureScreenAndRecognizeAugments(
      bundle.augments,
      runtime.lastTrackedDipBounds,
      runtime.currentPrefs.ocrEngineMode,
      {
        mode: 'auto-poll',
        skipIfUnchanged: pendingOpenOfferKey === '',
        trackedPhysicalBounds: runtime.lastTrackedPhysicalBounds
      }
    )
    if (token !== selectionToken(runtime.gameState)) return
    if (res.skippedUnchanged) return

    const selection = getAugmentSelection(runtime.gameState)
    if (selection.phase === 'confirmed' && selection.candidateIds.length > 0) {
      if (res.matchedAugmentIds.length === 0) {
        runtime.gameState.augmentSelection = { ...selection, candidateIds: [] }
      } else if (res.matchedAugmentIds.every((id) => selection.candidateIds.includes(id))) return
    }

    if (res.matchedAugmentIds.length >= 2 && res.confidence >= 0.76) {
      const nextKey = res.cardSlots.map((c) => `${c.slotIndex}:${c.augmentId}`).join(',')
      const instantFullConfirm = res.matchedAugmentIds.length >= 3 && res.confidence >= 0.85
      if (instantFullConfirm || pendingOpenOfferKey === nextKey) {
        pendingOpenOfferKey = ''
        pendingUpdateOfferKey = ''
        logDiag(
          'OCR',
          `Auto-detected Lv${runtime.latestLive.currentLevel} (M${m}) cards: ${res.matchedAugmentIds.join(',')} (${res.elapsedMs}ms, conf=${res.confidence})`
        )
        runtime.emptyOfferScans = 0
        runtime.gameState = observeAugmentOffer(runtime.gameState, res.matchedAugmentIds, res.cardSlots)
        showHudForCardsImmediately()
        broadcastGameState()
      } else {
        // Hold partial/borderline 2-card hits until confirmed on a 2nd consecutive scan to stop combat false popups
        pendingOpenOfferKey = nextKey
      }
    } else {
      pendingOpenOfferKey = ''
    }
  } finally {
    runtime.ocrBusy = false
  }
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
      lastMilestoneEnteredAt = Date.now()
      resetAutoOcrVisualCache()
    }

    const support = runtime.latestLive.modeSupport || unknownGameMode()
    const becameSupported = support.status === 'supported' && runtime.gameState.modeSupport?.status !== 'supported'
    const enteredNewMatch = !runtime.wasLiveInGame || runtime.gameState.connectionMode === 'simulator' ||
      Boolean(support.gameId && runtime.liveGameId && support.gameId !== runtime.liveGameId)
    if (enteredNewMatch) {
      if (runtime.wasLiveInGame) flushCompletedMatchHistory()
      runtime.liveGameId = null
      runtime.eligibleMatchForHistory = false
      runtime.matchEnteredAt = Date.now()
      runtime.lastLiveMatchStats = null
      runtime.lastOcrScanAt = 0
      runtime.emptyOfferScans = 0
      runtime.lastRespawnedAt = 0
      runtime.wasDeadInLive = false
      runtime.wasInChampSelect = false
      lastMilestoneEnteredAt = Date.now()
      pendingOpenOfferKey = ''
      pendingUpdateOfferKey = ''
      runtime.closedOfferMilestones.clear()
      runtime.milestoneAttempts.clear()
      resetAutoOcrVisualCache()
      logDiag(
        'LIVE',
        `Entered live match (hero=${runtime.latestLive.myHeroId}, lv=${runtime.latestLive.currentLevel})`
      )
    }
    if (
      support.status === 'supported' &&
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
        selectedArchetypeId: null,
        pickedAugmentIds: [],
        candidateAugmentIds: [],
        cardSlots: []
      } : {}),
      myHeroId: runtime.latestLive.myHeroId || (enteredNewMatch ? null : runtime.gameState.myHeroId),
      allyHeroIds: runtime.latestLive.allyHeroIds,
      benchHeroIds: [],
      enemyHeroIds: runtime.latestLive.enemyHeroIds,
      enemyPlayers: runtime.latestLive.enemyPlayers,
      currentLevel: runtime.latestLive.currentLevel,
      currentGold: runtime.latestLive.currentGold,
      isDead: runtime.latestLive.isDead,
      isAugmentMilestone: runtime.latestLive.isAugmentMilestone,
      currentItemIds: runtime.latestLive.currentItemIds
    }
    if (support.status !== 'supported') {
      runtime.gameState = { ...runtime.gameState, candidateAugmentIds: [], cardSlots: [],
        augmentSelection: unobservedSelection(runtime.latestLive.currentLevel) }
      pendingOpenOfferKey = pendingUpdateOfferKey = ''
      runtime.emptyOfferScans = 0
      resetAutoOcrVisualCache()
    }
    const selection = getAugmentSelection(runtime.gameState)
    if (selection.phase === 'confirmed' && selection.milestone < milestone) {
      runtime.gameState.augmentSelection = unobservedSelection(runtime.latestLive.currentLevel)
    }
  } else if (runtime.latestLcu?.inChampSelect) {
    flushCompletedMatchHistory()
    runtime.wasLiveInGame = false
    runtime.liveGameId = null
    const enteredChampSelect = !runtime.wasInChampSelect
    if (enteredChampSelect) {
      runtime.closedOfferMilestones.clear()
      runtime.milestoneAttempts.clear()
      lastSeenMilestone = 0
      pendingOpenOfferKey = ''
      pendingUpdateOfferKey = ''
      resetAutoOcrVisualCache()
    }
    runtime.wasInChampSelect = true
    clearHudIdleDestroyTimer()
    runtime.userPinnedHudWhileDisconnected = false
    const champSupport = runtime.latestLcu.modeSupport || unknownGameMode()
    const champBecameSupported = champSupport.status === 'supported' && runtime.gameState.modeSupport?.status !== 'supported'
    if (champSupport.status === 'supported' && (enteredChampSelect || champBecameSupported || !runtime.hudWindow || runtime.hudWindow.isDestroyed())) {
      toggleSpatialHud(true, false)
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
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: false,
      currentItemIds: [],
      pickedAugmentIds: [],
      candidateAugmentIds: [],
      cardSlots: []
    }
  } else {
    flushCompletedMatchHistory()
    runtime.wasLiveInGame = false
    runtime.liveGameId = null
    runtime.eligibleMatchForHistory = false
    runtime.wasInChampSelect = false
    runtime.wasDeadInLive = false
    lastSeenMilestone = 0
    pendingOpenOfferKey = ''
    pendingUpdateOfferKey = ''
    resetAutoOcrVisualCache()
    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'disconnected',
      modeSupport: undefined,
      simulatorScene: undefined,
      benchHeroIds: [],
      cardSlots: [],
      candidateAugmentIds: [],
      pickedAugmentIds: [],
      selectedArchetypeId: null,
      augmentSelection: undefined,
      isDead: false
    }
    scheduleIdleHudHibernation()
  }
  broadcastGameState()
}
