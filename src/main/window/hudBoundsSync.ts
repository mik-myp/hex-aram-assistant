import { type BrowserWindow, screen } from 'electron'
import type { WindowBoundsRect } from '@shared/types'
import {
  getActiveLeagueWindow,
  raiseWindowTopmostNoActivate,
  type TrackedLeagueWindow
} from '../game/windowTracker'
import { isWin32NativeUnavailable } from '../game/win32Native'
import { syncAugmentClickObserver } from '../game/augmentClickObserver'
import { logDiag } from '../logger/diagLogger'
import { broadcastGameState, runtime, savePrefsToDisk } from '../state/runtimeStore'
import {
  clampCompactBarPosition,
  computeCompactBarAnchorFromBounds,
  computeHudWindowGeometry,
  hudMasksToClient,
  normalizeIntegerBounds
} from './hudWindowGeometry'
import { perfTelemetry } from '../logger/perfTelemetry'
export { normalizeIntegerBounds } from './hudWindowGeometry'
import {
  isHudDragActive,
  setHudDragActive,
  startHudCursorHitTestLoop,
  stopHudCursorHitTestLoop
} from './hudInteraction'

import {
  initialHudVisibility,
  MANUAL_PEEK_IDLE_GRACE_MS,
  stepHudVisibility,
  shouldRevealCombatHud
} from './hudVisibilityMachine'
import { hasHudOffer } from '@shared/hudProjection'
import { isNewChampSelectMatch } from '@shared/matchSession'

let visibility = initialHudVisibility()
let lastLoggedVisible: boolean | null = null
let lastBlockedLogAt = 0
let lastChampSelectVisibilityLogAt = 0
let lastChampSelectVisibilityLog = ''
let lastAppliedTargetBounds: WindowBoundsRect | null = null
let compactDragOrigin: WindowBoundsRect | null = null
let lastDegradedBoundsLogged = false
let createHud: (() => void) | null = null
export function registerHudRecreation(create: () => void): void {
  createHud = create
}
export function resetHudVisibility(): void {
  visibility = initialHudVisibility()
  lastLoggedVisible = null
  lastBlockedLogAt = 0
  lastChampSelectVisibilityLogAt = 0
  lastChampSelectVisibilityLog = ''
  lastAppliedTargetBounds = null
  compactDragOrigin = null
  lastDegradedBoundsLogged = false
  setHudDragActive(false)
}
export function resetHudBoundsSyncState(): void {
  resetHudVisibility()
}

export function handleCompactHudDrag(payload: {
  phase: 'start' | 'move' | 'end' | 'cancel'
  dx: number
  dy: number
}): void {
  const hud = runtime.hudWindow
  const client = runtime.lastTrackedDipBounds
  if (
    !hud ||
    hud.isDestroyed() ||
    !client ||
    runtime.gameState.hudWindowContext?.mode !== 'compact-bar'
  ) {
    compactDragOrigin = null
    setHudDragActive(false)
    return
  }
  const dx = Number.isFinite(payload.dx) ? payload.dx : 0
  const dy = Number.isFinite(payload.dy) ? payload.dy : 0
  if (payload.phase === 'start') {
    compactDragOrigin = hud.getBounds()
    setHudDragActive(true)
    return
  }
  if (payload.phase === 'cancel') {
    if (compactDragOrigin) {
      try {
        hud.setBounds(compactDragOrigin, false)
        lastAppliedTargetBounds = compactDragOrigin
      } catch {
        // ignore transient window teardown
      }
    }
    compactDragOrigin = null
    setHudDragActive(false)
    return
  }
  const origin = compactDragOrigin ?? hud.getBounds()
  const nextBounds = clampCompactBarPosition(origin, dx, dy, client)
  try {
    hud.setBounds(nextBounds, false)
    lastAppliedTargetBounds = nextBounds
    runtime.hudCaptureMaskRects = hudMasksToClient(
      runtime.hudLocalCaptureMaskRects,
      nextBounds,
      client
    )
  } catch {
    // ignore transient window teardown
  }
  if (payload.phase === 'end') {
    compactDragOrigin = null
    setHudDragActive(false)
    const anchor = computeCompactBarAnchorFromBounds(nextBounds, client)
    void savePrefsToDisk({ hudLiveTopBarPos: anchor }).catch(() => {})
  }
}

function buildDegradedPrimaryTrackedWindow(): TrackedLeagueWindow | null {
  if (typeof screen?.getPrimaryDisplay !== 'function') return null
  const primary = screen.getPrimaryDisplay()
  const dip = primary?.bounds
  if (!dip || dip.width < 640 || dip.height < 360) return null
  const scale =
    typeof primary.scaleFactor === 'number' && primary.scaleFactor > 0 ? primary.scaleFactor : 1
  return {
    kind: 'game',
    physicalBounds: {
      x: Math.round(dip.x * scale),
      y: Math.round(dip.y * scale),
      width: Math.round(dip.width * scale),
      height: Math.round(dip.height * scale)
    },
    isForeground: true
  }
}

export function isLeagueCurrentlyForeground(): boolean {
  if (process.platform !== 'win32') return true
  const tracked = getActiveLeagueWindow()
  if (tracked) return Boolean(tracked.isForeground)
  // When Win32 native FFI (koffi) failed to initialize, avoid permanently blocking live OCR.
  if (isWin32NativeUnavailable() && runtime.latestLive?.inGame === true) return true
  return false
}

export function ensureHudTopmost(win: BrowserWindow | null = runtime.hudWindow): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  try {
    win.setAlwaysOnTop(true, 'screen-saver', 1)
    win.moveTop()
    if (process.platform === 'win32') {
      raiseWindowTopmostNoActivate(win.getNativeWindowHandle())
    }
    visibility.lastTopmostRaiseAt = Date.now()
  } catch (err) {
    logDiag('HUD', `ensureHudTopmost guarded error: ${String(err).slice(0, 120)}`)
  }
}

export function syncHudBoundsToLeagueWindow(
  forceRaiseTopmost = false,
  allowManualReveal = false
): void {
  if (runtime.simulatorActive) return
  const manualChampSelectReveal = runtime.manualChampSelectHudReveal === true
  const newChampSelectMatch = isNewChampSelectMatch(
    runtime.latestLive,
    runtime.latestLcu,
    runtime.liveGameId
  )
  const inLiveGame = Boolean(runtime.latestLive?.inGame && !newChampSelectMatch)
  const inChampSelect = Boolean(runtime.latestLcu?.inChampSelect && !inLiveGame)
  const latestMode = inLiveGame ? runtime.latestLive?.modeSupport : runtime.latestLcu?.modeSupport
  const modeStatus =
    latestMode?.status === 'unsupported'
      ? 'unsupported'
      : latestMode?.status === 'supported' ||
          (runtime.gameState.modeSupport?.status === 'supported' &&
            runtime.gameState.modeSupport.manualConfirmed === true)
        ? 'supported'
        : 'unknown'
  const rawTracked = getActiveLeagueWindow(inChampSelect ? 'client' : 'game')
  const degradedTracked =
    !rawTracked && inLiveGame && modeStatus === 'supported' && isWin32NativeUnavailable()
      ? buildDegradedPrimaryTrackedWindow()
      : null
  if (degradedTracked && !lastDegradedBoundsLogged) {
    lastDegradedBoundsLogged = true
    const b = degradedTracked.physicalBounds
    logDiag('HUD', `degraded-bounds reason=win32-native-unavailable bounds=${b.width}x${b.height}`)
  }
  const tracked = rawTracked ?? degradedTracked
  const existingHud =
    runtime.hudWindow && !runtime.hudWindow.isDestroyed() ? runtime.hudWindow : null
  const wasVisible = existingHud?.isVisible() === true
  const inActiveSession = Boolean(runtime.latestLive?.inGame || runtime.latestLcu?.inChampSelect)
  const effectiveWindowVisible =
    wasVisible ||
    ((allowManualReveal || manualChampSelectReveal) &&
      Boolean(existingHud) &&
      modeStatus === 'unknown')
  const now = Date.now()
  const interactivePeek =
    runtime.manualCombatPeekActive &&
    (runtime.hudShoppingDrawerOpen || runtime.hudInteractiveHovered)
  if (interactivePeek) {
    runtime.manualCombatPeekInteractionActive = true
    runtime.manualCombatPeekUntil = Math.max(
      runtime.manualCombatPeekUntil,
      now + MANUAL_PEEK_IDLE_GRACE_MS
    )
  } else if (runtime.manualCombatPeekInteractionActive) {
    runtime.manualCombatPeekInteractionActive = false
    runtime.manualCombatPeekUntil = Math.max(
      runtime.manualCombatPeekUntil,
      now + MANUAL_PEEK_IDLE_GRACE_MS
    )
  }
  if (
    !runtime.manualCombatPeekInteractionActive &&
    runtime.manualCombatPeekUntil > 0 &&
    runtime.manualCombatPeekUntil <= now
  ) {
    runtime.manualCombatPeekUntil = 0
    runtime.manualCombatPeekOpenedAt = 0
    runtime.manualCombatPeekActive = false
  }
  const liveProgressionComplete = inLiveGame && runtime.liveProgressionComplete === true
  const combatHidePolicyActive =
    inLiveGame && (runtime.currentPrefs.autoHideDuringCombat !== false || liveProgressionComplete)
  const combatRevealActive =
    shouldRevealCombatHud({
      inLiveGame: inLiveGame && runtime.latestLive?.inGame === true,
      autoHideDuringCombat: runtime.currentPrefs.autoHideDuringCombat !== false,
      liveProgressionComplete,
      hasAugmentOffer: hasHudOffer(runtime.gameState),
      isDead: runtime.gameState.isDead === true || runtime.latestLive?.isDead === true,
      lastRespawnedAt: runtime.lastRespawnedAt,
      manualPeekUntil: runtime.manualCombatPeekUntil,
      now,
      drawerOpen: runtime.hudShoppingDrawerOpen,
      hovered: runtime.hudInteractiveHovered
    }) ||
    (modeStatus === 'unknown' && effectiveWindowVisible)
  const combatAutoHide = combatHidePolicyActive && !combatRevealActive
  const decision = stepHudVisibility(visibility, {
    inActiveSession,
    modeStatus,
    manuallyHidden: runtime.manuallyHiddenHud || runtime.userPinnedHudWhileDisconnected,
    autoHideWhenUnfocused: runtime.currentPrefs.autoHideWhenUnfocused,
    combatAutoHide,
    tracked,
    windowExists: Boolean(existingHud),
    windowVisible: effectiveWindowVisible,
    now
  })
  visibility = decision.state
  if (runtime.currentPrefs.autoHideWhenUnfocused && decision.state.unfocusedStreak >= 3) {
    runtime.manualCombatPeekActive = false
    runtime.manualCombatPeekOpenedAt = 0
    runtime.manualCombatPeekUntil = 0
    runtime.manualCombatPeekInteractionActive = false
    runtime.hudInteractiveHovered = false
  }
  if (decision.needsCreate) createHud?.()
  const hudReady = runtime.hudWindowReady !== false
  const nowVisible =
    decision.action === 'show' && hudReady ? true : decision.action === 'hide' ? false : wasVisible
  if (lastLoggedVisible === null) lastLoggedVisible = wasVisible
  if (!lastLoggedVisible && nowVisible) {
    const session = runtime.latestLcu?.inChampSelect ? 'champ' : 'live'
    const bounds = tracked?.physicalBounds
    logDiag(
      'HUD',
      `hidden -> shown session=${session} mode=${modeStatus === 'unsupported' ? 'unknown' : modeStatus} bounds=${bounds ? `${bounds.width}x${bounds.height}` : 'unknown'}`
    )
  } else if (lastLoggedVisible && !nowVisible) {
    const reason = !inActiveSession
      ? 'session-ended'
      : runtime.manuallyHiddenHud || runtime.userPinnedHudWhileDisconnected
        ? 'manually-hidden'
        : modeStatus === 'unsupported'
          ? 'mode-unsupported'
          : combatAutoHide
            ? liveProgressionComplete
              ? 'build-complete-auto-hide'
              : 'combat-auto-hide'
            : modeStatus === 'unknown'
              ? 'mode-unknown'
              : !tracked
                ? 'noTrackedWindow'
                : 'unfocused-x3'
    const exe =
      tracked?.foregroundExeName && /^[a-z0-9_.-]{1,80}\.exe$/i.test(tracked.foregroundExeName)
        ? ` foreground=${tracked.foregroundExeName.toLowerCase()}`
        : ''
    logDiag('HUD', `shown -> hidden reason=${reason}${reason === 'unfocused-x3' ? exe : ''}`)
  }
  lastLoggedVisible = nowVisible
  const blockedReason =
    !inActiveSession || nowVisible || combatAutoHide
      ? null
      : runtime.manuallyHiddenHud || runtime.userPinnedHudWhileDisconnected
        ? 'manuallyHidden'
        : !tracked
          ? 'noTrackedWindow'
          : modeStatus === 'unknown'
            ? 'mode-unknown'
            : null
  if (inChampSelect) {
    const targetBounds = tracked?.physicalBounds
    const diagnostic =
      `visibility mode=${modeStatus} action=${decision.action} visible=${wasVisible} exists=${Boolean(existingHud)} ready=${hudReady} ` +
      `window=${tracked?.kind ?? 'none'} foreground=${tracked?.isForeground ?? false} manualHidden=${runtime.manuallyHiddenHud} ` +
      `pinned=${runtime.userPinnedHudWhileDisconnected} hideUnfocused=${runtime.currentPrefs.autoHideWhenUnfocused} ` +
      `zoom=${runtime.gameState.clientZoomScale ?? 'unknown'} ` +
      `target=${targetBounds ? `${targetBounds.width}x${targetBounds.height}` : 'none'}`
    const elapsed = Date.now() - lastChampSelectVisibilityLogAt
    if (
      !lastChampSelectVisibilityLog ||
      elapsed >= 15_000 ||
      (diagnostic !== lastChampSelectVisibilityLog && elapsed >= 1000)
    ) {
      lastChampSelectVisibilityLogAt = Date.now()
      lastChampSelectVisibilityLog = diagnostic
      logDiag('HUD-CHAMP', diagnostic)
    }
  } else {
    lastChampSelectVisibilityLog = ''
  }
  if (blockedReason && Date.now() - lastBlockedLogAt >= 15_000) {
    lastBlockedLogAt = Date.now()
    logDiag(
      'HUD',
      `blocked reason=${blockedReason} session=${runtime.latestLcu?.inChampSelect ? 'champ' : 'live'} mode=${modeStatus === 'unsupported' ? 'unknown' : modeStatus}`
    )
  }
  if (decision.clearBounds && !combatAutoHide) {
    runtime.lastTrackedDipBounds = undefined
    runtime.lastTrackedPhysicalBounds = undefined
  }
  if (tracked && (!decision.clearBounds || combatAutoHide)) {
    runtime.lastTrackedPhysicalBounds = tracked.physicalBounds
    runtime.gameState.targetWindowKind = tracked.kind
    try {
      const rawDip =
        process.platform === 'win32'
          ? screen.screenToDipRect(null, tracked.physicalBounds)
          : tracked.physicalBounds
      runtime.lastTrackedDipBounds = normalizeIntegerBounds(rawDip) ?? undefined
    } catch (err) {
      logDiag('HUD', `screenToDipRect guarded fallback: ${String(err).slice(0, 120)}`)
      runtime.lastTrackedDipBounds = normalizeIntegerBounds(tracked.physicalBounds) ?? undefined
    }
  }
  const hud = runtime.hudWindow
  if (!hud || hud.isDestroyed()) return
  if (
    decision.action === 'hide' &&
    (!runtime.userPinnedHudWhileDisconnected || modeStatus === 'unsupported')
  ) {
    if (hud.isVisible()) {
      hud.hide()
      stopHudCursorHitTestLoop()
    }
    perfTelemetry.setWindowMode('hidden')
    if (!combatAutoHide) lastAppliedTargetBounds = null
    return
  }
  if (!tracked) {
    if (
      (allowManualReveal || manualChampSelectReveal) &&
      decision.action === 'show' &&
      !hud.isVisible() &&
      runtime.hudWindowReady !== false
    ) {
      const shown = !hud.isVisible()
      hud.showInactive()
      if (shown) broadcastGameState({ forceHud: true })
      ensureHudTopmost(hud)
      startHudCursorHitTestLoop()
    }
    return
  }
  const becameForeground = decision.becameForeground
  if (inLiveGame && becameForeground) runtime.lastLeagueForegroundAt = now
  if (becameForeground && runtime.gameState.cardSlots.length > 0) syncAugmentClickObserver()

  const dipRect = runtime.lastTrackedDipBounds ?? null

  if (!dipRect) return

  let dispBounds: WindowBoundsRect
  try {
    dispBounds = screen.getDisplayMatching(dipRect).bounds
  } catch {
    dispBounds = screen.getPrimaryDisplay().bounds
  }

  const coversFullMonitor =
    dipRect.x <= dispBounds.x + 2 &&
    dipRect.y <= dispBounds.y + 2 &&
    Math.abs(dipRect.width - dispBounds.width) <= 3 &&
    Math.abs(dipRect.height - dispBounds.height) <= 3

  const geometry = computeHudWindowGeometry(
    dipRect,
    runtime.gameState,
    runtime.simulatorActive,
    runtime.hudShoppingDrawerOpen,
    runtime.currentPrefs.hudScale,
    coversFullMonitor,
    runtime.currentPrefs.hudLiveTopBarPos ?? null
  )
  if (!geometry) return
  if (isHudDragActive() && geometry.mode === 'compact-bar') return
  const safeBounds = geometry.bounds
  const previousContext = runtime.gameState.hudWindowContext
  const clientZoomScale = runtime.gameState.clientZoomScale ?? null
  const contextChanged =
    previousContext?.mode !== geometry.mode ||
    previousContext.clientDipHeight !== dipRect.height ||
    (previousContext.clientZoomScale ?? null) !== clientZoomScale
  runtime.gameState.hudWindowContext = {
    mode: geometry.mode,
    clientDipHeight: dipRect.height,
    clientZoomScale
  }

  runtime.lastTrackedDipBounds = dipRect

  try {
    const cur = hud.getBounds()
    const targetChanged =
      !lastAppliedTargetBounds ||
      lastAppliedTargetBounds.x !== safeBounds.x ||
      lastAppliedTargetBounds.y !== safeBounds.y ||
      lastAppliedTargetBounds.width !== safeBounds.width ||
      lastAppliedTargetBounds.height !== safeBounds.height
    const actualDrifted =
      Math.abs(cur.x - safeBounds.x) > 1 ||
      Math.abs(cur.y - safeBounds.y) > 1 ||
      Math.abs(cur.width - safeBounds.width) > 1 ||
      Math.abs(cur.height - safeBounds.height) > 1
    const changed = targetChanged
      ? cur.x !== safeBounds.x ||
        cur.y !== safeBounds.y ||
        cur.width !== safeBounds.width ||
        cur.height !== safeBounds.height
      : actualDrifted

    if (changed) {
      hud.setBounds(safeBounds, false)
      perfTelemetry.record('hudBoundsResizeCount')
    }
    lastAppliedTargetBounds = safeBounds
    runtime.hudCaptureMaskRects = hudMasksToClient(
      runtime.hudLocalCaptureMaskRects,
      safeBounds,
      dipRect
    )
    let shown = false
    if (decision.action === 'show' && !hud.isVisible() && runtime.hudWindowReady !== false) {
      hud.showInactive()
      shown = true
      startHudCursorHitTestLoop()
    }
    if (shown || contextChanged) broadcastGameState({ forceHud: shown })
    perfTelemetry.setWindowMode(hud.isVisible() ? geometry.mode : 'hidden')
    perfTelemetry.updateEnvironment({
      hudBounds: {
        width: safeBounds.width,
        height: safeBounds.height,
        coversFullMonitor: geometry.mode === 'full-canvas' && coversFullMonitor
      }
    })

    if (tracked.isForeground && hud.isVisible()) {
      if (shown || forceRaiseTopmost || becameForeground || changed) {
        ensureHudTopmost(hud)
      }
    }
  } catch (err) {
    logDiag('HUD', `setBounds guarded error: ${String(err).slice(0, 120)}`)
  }
}
