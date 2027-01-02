import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app, BrowserWindow, screen, shell } from 'electron'
import { resetAutoOcrVisualCache, terminateOcrWorker } from '../ocr/augmentOcr'
import { logDiag } from '../logger/diagLogger'
import { perfTelemetry } from '../logger/perfTelemetry'
import { broadcastGameState, runtime } from '../state/runtimeStore'
import {
  CrashRateWindow,
  RENDERER_RECOVERY_MAX_PER_WINDOW,
  RENDERER_RECOVERY_WINDOW_MS
} from './gpuFallbackGuard'
import {
  ensureHudTopmost,
  isLeagueCurrentlyForeground,
  normalizeIntegerBounds,
  registerHudRecreation,
  resetHudVisibility,
  syncHudBoundsToLeagueWindow
} from './hudBoundsSync'
import {
  resetHudInteractiveState,
  startHudCursorHitTestLoop,
  stopHudCursorHitTestLoop
} from './hudInteraction'
import { MANUAL_PEEK_DURATION_MS, shouldRevealCombatHud } from './hudVisibilityMachine'
import {
  createSystemTray as createSystemTrayImpl,
  updateSystemElevationWarning
} from './systemTray'
import { markMainWindowOpenedDuringMatch } from './mainWindowAutoRelease'
import type { WindowBoundsRect } from '@shared/types'

export {
  ensureHudTopmost,
  isLeagueCurrentlyForeground,
  normalizeIntegerBounds,
  syncHudBoundsToLeagueWindow
}

export function openSafeExternalUrl(url: unknown): void {
  if (typeof url !== 'string') return
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      void shell.openExternal(parsed.toString()).catch(() => {})
    }
  } catch {
    // ignore malformed URL
  }
}

function resolveIconPath(): string {
  const prod = resolve(process.resourcesPath || '', '../resources/icon.png')
  if (existsSync(prod)) return prod
  const dev = resolve(app.getAppPath(), 'resources/icon.png')
  if (existsSync(dev)) return dev
  return resolve(process.cwd(), 'resources/icon.png')
}

function resolveRendererUrl(hash = ''): { isUrl: boolean; target: string } {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    return { isUrl: true, target: hash ? `${devUrl}#${hash}` : devUrl }
  }
  return { isUrl: false, target: join(__dirname, '../renderer/index.html') }
}

export function clearHudIdleDestroyTimer(): void {
  if (runtime.hudIdleDestroyTimer) {
    clearTimeout(runtime.hudIdleDestroyTimer)
    runtime.hudIdleDestroyTimer = null
  }
}

export function scheduleIdleHudHibernation(): void {
  if (
    runtime.hudIdleDestroyTimer ||
    runtime.simulatorActive ||
    runtime.userPinnedHudWhileDisconnected
  ) {
    return
  }
  if (!runtime.hudWindow || runtime.hudWindow.isDestroyed()) return
  runtime.hudWindow.hide()
  runtime.hudIdleDestroyTimer = setTimeout(() => {
    runtime.hudIdleDestroyTimer = null
    if (
      runtime.gameState.connectionMode === 'disconnected' &&
      !runtime.simulatorActive &&
      !runtime.userPinnedHudWhileDisconnected &&
      runtime.hudWindow &&
      !runtime.hudWindow.isDestroyed()
    ) {
      const hud = runtime.hudWindow
      resetHudInteractiveState()
      resetHudVisibility()
      runtime.hudWindowReady = false
      hud.destroy()
      if (runtime.hudWindow === hud) runtime.hudWindow = null
      terminateOcrWorker().catch(() => {})
    }
  }, 120_000)
}

let lastMainWindowBounds: WindowBoundsRect | null = null

function resolveInitialMainWindowBounds(): Partial<WindowBoundsRect> {
  if (!lastMainWindowBounds) return {}
  try {
    const display = screen.getDisplayMatching(lastMainWindowBounds)
    const work = display?.workArea
    if (!work) return {}
    const width = Math.max(980, Math.min(lastMainWindowBounds.width, work.width))
    const height = Math.max(660, Math.min(lastMainWindowBounds.height, work.height))
    const x = Math.max(work.x, Math.min(lastMainWindowBounds.x, work.x + work.width - width))
    const y = Math.max(work.y, Math.min(lastMainWindowBounds.y, work.y + work.height - height))
    return { x, y, width, height }
  } catch {
    return {}
  }
}

export function createMainWindow(options?: { focusLiveHeroOnLoad?: boolean }): void {
  const isMac = process.platform === 'darwin'
  const restored = resolveInitialMainWindowBounds()
  runtime.mainWindow = new BrowserWindow({
    width: restored.width ?? 1240,
    height: restored.height ?? 820,
    ...(restored.x !== undefined && restored.y !== undefined
      ? { x: restored.x, y: restored.y }
      : {}),
    minWidth: 980,
    minHeight: 660,
    backgroundColor: '#070B12',
    icon: resolveIconPath(),
    title: 'HexBuddy',
    frame: isMac,
    titleBarStyle: isMac ? 'hiddenInset' : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  if (!isMac) {
    runtime.mainWindow.removeMenu()
  }

  const rememberBounds = (): void => {
    const win = runtime.mainWindow
    if (!win || win.isDestroyed() || win.isMaximized() || win.isMinimized()) return
    lastMainWindowBounds = win.getBounds()
  }
  runtime.mainWindow.on('moved', rememberBounds)
  runtime.mainWindow.on('resized', rememberBounds)

  runtime.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternalUrl(url)
    return { action: 'deny' }
  })

  runtime.mainWindow.on('maximize', () => {
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.webContents.send('window:maximized-changed', true)
    }
  })
  runtime.mainWindow.on('unmaximize', () => {
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.webContents.send('window:maximized-changed', false)
    }
  })
  runtime.mainWindow.on('restore', () => broadcastGameState())

  const r = resolveRendererUrl()
  runtime.mainWindow.webContents.once('did-finish-load', () => {
    broadcastGameState()
    if (options?.focusLiveHeroOnLoad && runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.webContents.send('main:focus-live-hero')
    }
  })
  if (r.isUrl) runtime.mainWindow.loadURL(r.target)
  else runtime.mainWindow.loadFile(r.target)

  runtime.mainWindow.on('close', () => {
    rememberBounds()
    if (!runtime.isQuitting && !runtime.currentPrefs.minimizeToTray) {
      runtime.isQuitting = true
      app.quit()
    }
  })

  runtime.mainWindow.on('closed', () => {
    runtime.mainWindow = null
  })
}

export function showMainWindow(): void {
  const isInActiveGame =
    runtime.gameState.connectionMode === 'live-in-game' ||
    runtime.gameState.connectionMode === 'lcu-champ-select'
  runtime.lastMainWindowShownAt = Date.now()
  runtime.hudInteractiveHovered = false
  if (isInActiveGame) {
    resetAutoOcrVisualCache()
  }
  markMainWindowOpenedDuringMatch()
  if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) {
    createMainWindow({ focusLiveHeroOnLoad: isInActiveGame })
    return
  }
  if (runtime.mainWindow.isMinimized()) runtime.mainWindow.restore()
  runtime.mainWindow.show()
  runtime.mainWindow.focus()
  broadcastGameState()
  if (isInActiveGame) {
    runtime.mainWindow.webContents.send('main:focus-live-hero')
  }
}

export function updateElevationMismatchWarning(active: boolean): void {
  updateSystemElevationWarning(active, showMainWindow)
}

export function createSystemTray(onManualOcr: () => void): void {
  createSystemTrayImpl(resolveIconPath(), {
    showMainWindow,
    toggleHud: () => {
      toggleSpatialHud(undefined, true)
    },
    manualOcr: onManualOcr
  })
}

let hudDesiredVisible = false

function revealSpatialHud(userInitiated = false): void {
  const hud = runtime.hudWindow
  if (!hud || hud.isDestroyed() || runtime.hudWindowReady === false) return
  if (runtime.simulatorActive || runtime.userPinnedHudWhileDisconnected) {
    if (!hud.isVisible()) {
      hud.showInactive()
      broadcastGameState({ forceHud: true })
      ensureHudTopmost(hud)
    }
  } else {
    syncHudBoundsToLeagueWindow(true, userInitiated || runtime.manualChampSelectHudReveal)
  }
}

export function syncHudContentProtection(target: BrowserWindow | null = runtime.hudWindow): void {
  if (!target || target.isDestroyed()) return
  const enabled = Boolean(runtime.currentPrefs.hideHudFromCapture) && !runtime.simulatorActive
  try {
    target.setContentProtection?.(enabled)
  } catch {
    // ignore unsupported platform/window error
  }
}

export function toggleSpatialHud(forceShow?: boolean, userInitiated = false): boolean {
  clearHudIdleDestroyTimer()
  const currentHud =
    runtime.hudWindow && !runtime.hudWindow.isDestroyed() ? runtime.hudWindow : null
  const shouldShow = forceShow ?? !currentHud?.isVisible()
  const isDisconnectedIdle =
    runtime.gameState.connectionMode === 'disconnected' && !runtime.simulatorActive
  const inLiveGame =
    runtime.gameState.connectionMode === 'live-in-game' && runtime.latestLive?.inGame === true
  const liveProgressionComplete = inLiveGame && runtime.liveProgressionComplete === true
  const combatAutoHideEnabled =
    inLiveGame && (runtime.currentPrefs.autoHideDuringCombat !== false || liveProgressionComplete)
  const forcedCombatReveal =
    runtime.gameState.connectionMode === 'lcu-champ-select' ||
    (runtime.gameState.connectionMode === 'live-in-game' &&
      ((!liveProgressionComplete &&
        (runtime.latestLive?.isDead === true || runtime.gameState.isDead === true)) ||
        runtime.gameState.cardSlots.length > 0 ||
        runtime.gameState.candidateAugmentIds.length > 0))

  if (!shouldShow) {
    hudDesiredVisible = false
    runtime.manualCombatPeekActive = false
    runtime.manualCombatPeekOpenedAt = 0
    runtime.manualCombatPeekUntil = 0
    runtime.manualCombatPeekInteractionActive = false
    runtime.hudInteractiveHovered = false
    runtime.hudShoppingDrawerOpen = false
    if (userInitiated) {
      runtime.manualChampSelectHudReveal = false
      runtime.manuallyHiddenHud = !combatAutoHideEnabled || forcedCombatReveal
      if (combatAutoHideEnabled && !forcedCombatReveal) runtime.lastRespawnedAt = 0
      runtime.userPinnedHudWhileDisconnected = false
    }
    if (currentHud && isDisconnectedIdle) {
      resetHudInteractiveState()
      currentHud.destroy()
      runtime.hudWindow = null
    } else {
      currentHud?.hide()
    }
    return false
  }

  if (!userInitiated && !runtime.simulatorActive) {
    if (runtime.manuallyHiddenHud) return false
    if (runtime.currentPrefs.autoHideWhenUnfocused && !isLeagueCurrentlyForeground()) {
      return false
    }
  }
  hudDesiredVisible = true
  if (userInitiated) {
    runtime.manuallyHiddenHud = false
    runtime.manualCombatPeekActive = inLiveGame
    runtime.manualCombatPeekOpenedAt = Date.now()
    runtime.manualCombatPeekUntil = runtime.manualCombatPeekOpenedAt + MANUAL_PEEK_DURATION_MS
    runtime.manualCombatPeekInteractionActive = false
    if (isDisconnectedIdle) runtime.userPinnedHudWhileDisconnected = true
  }
  if (currentHud) {
    syncHudContentProtection(currentHud)
    if (!currentHud.isVisible() && runtime.hudWindowReady !== false) {
      revealSpatialHud(userInitiated)
    }
    return true
  }
  runtime.manuallyHiddenHud = false

  const rawBounds = screen.getPrimaryDisplay().bounds
  const initBounds = normalizeIntegerBounds({
    x: rawBounds.x,
    y: rawBounds.y,
    width: rawBounds.width,
    height: Math.max(360, rawBounds.height - 1)
  }) || { x: 0, y: 0, width: 1280, height: 719 }

  runtime.hudWindowReady = false
  const hud = new BrowserWindow({
    x: initBounds.x,
    y: initBounds.y,
    width: initBounds.width,
    height: initBounds.height,
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    title: 'HexBuddy Spatial HUD',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  runtime.hudWindow = hud
  hud.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  hud.setIgnoreMouseEvents(true)
  syncHudContentProtection(hud)

  const canRevealNow = (): boolean => {
    const latestMode =
      runtime.gameState.connectionMode === 'live-in-game' && runtime.latestLive?.inGame
        ? runtime.latestLive.modeSupport
        : runtime.latestLcu?.modeSupport
    if (
      !runtime.simulatorActive &&
      (latestMode?.status === 'unsupported' ||
        runtime.gameState.modeSupport?.status === 'unsupported')
    )
      return false
    const stateManuallyConfirmed =
      runtime.gameState.modeSupport?.status === 'supported' &&
      runtime.gameState.modeSupport.manualConfirmed === true
    const liveEligible =
      runtime.latestLive?.inGame &&
      (runtime.latestLive.modeSupport?.status === 'supported' || stateManuallyConfirmed)
    const champEligible =
      runtime.latestLcu?.inChampSelect &&
      (runtime.latestLcu.modeSupport?.status === 'supported' || stateManuallyConfirmed)
    const stateEligible =
      ['live-in-game', 'lcu-champ-select'].includes(runtime.gameState.connectionMode) &&
      (runtime.gameState.modeSupport?.status === 'supported' || stateManuallyConfirmed)
    const manualReveal =
      (userInitiated || runtime.manualChampSelectHudReveal) &&
      latestMode?.status !== 'unsupported' &&
      runtime.gameState.modeSupport?.status !== 'unsupported'
    const sessionEligible =
      runtime.simulatorActive ||
      runtime.userPinnedHudWhileDisconnected ||
      Boolean(liveEligible || champEligible || stateEligible || manualReveal)
    const isLiveNow =
      runtime.gameState.connectionMode === 'live-in-game' && runtime.latestLive?.inGame === true
    const progressionDone = isLiveNow && runtime.liveProgressionComplete === true
    const revealedCombat = shouldRevealCombatHud({
      inLiveGame: isLiveNow,
      autoHideDuringCombat: runtime.currentPrefs.autoHideDuringCombat !== false,
      liveProgressionComplete: progressionDone,
      hasAugmentOffer:
        runtime.gameState.cardSlots.length > 0 || runtime.gameState.candidateAugmentIds.length > 0,
      isDead: runtime.gameState.isDead || runtime.latestLive?.isDead === true,
      lastRespawnedAt: runtime.lastRespawnedAt,
      manualPeekUntil: runtime.manualCombatPeekUntil,
      now: Date.now(),
      drawerOpen: runtime.hudShoppingDrawerOpen,
      hovered: runtime.hudInteractiveHovered
    })
    const hiddenCombat =
      isLiveNow &&
      (runtime.currentPrefs.autoHideDuringCombat !== false || progressionDone) &&
      !revealedCombat &&
      latestMode?.status !== 'unknown'
    if (hiddenCombat) return false
    return (
      hudDesiredVisible &&
      !runtime.manuallyHiddenHud &&
      sessionEligible &&
      (runtime.simulatorActive ||
        runtime.userPinnedHudWhileDisconnected ||
        runtime.manualChampSelectHudReveal ||
        !runtime.currentPrefs.autoHideWhenUnfocused ||
        isLeagueCurrentlyForeground())
    )
  }

  let readinessHandled = false
  const markHudReady = (): void => {
    if (readinessHandled || runtime.hudWindow !== hud || hud.isDestroyed()) return
    readinessHandled = true
    runtime.hudWindowReady = true
    const wasVisible = hud.isVisible()
    if (canRevealNow()) {
      revealSpatialHud(userInitiated)
    }
    if (wasVisible) broadcastGameState({ forceHud: true })
  }
  hud.webContents.once('did-finish-load', markHudReady)
  hud.once('ready-to-show', markHudReady)

  const r = resolveRendererUrl('mini')
  if (r.isUrl) hud.loadURL(r.target)
  else hud.loadFile(r.target, { hash: 'mini' })

  hud.on('show', () => {
    startHudCursorHitTestLoop()
    perfTelemetry.setWindowMode(runtime.gameState.hudWindowContext?.mode ?? 'full-canvas')
  })
  hud.on('hide', () => {
    runtime.hudShoppingDrawerOpen = false
    stopHudCursorHitTestLoop()
    perfTelemetry.setWindowMode('hidden')
  })

  hud.on('closed', () => {
    if (runtime.hudWindow === hud) {
      runtime.hudWindow = null
      runtime.hudWindowReady = false
      runtime.manualCombatPeekActive = false
      runtime.manualCombatPeekOpenedAt = 0
      runtime.manualCombatPeekUntil = 0
      runtime.manualCombatPeekInteractionActive = false
      runtime.hudShoppingDrawerOpen = false
      runtime.hudLocalCaptureMaskRects = []
      runtime.hudCaptureMaskRects = []
      perfTelemetry.setWindowMode('hidden')
      resetHudInteractiveState()
      resetHudVisibility()
    }
  })
  return true
}

const mainRecoveryBudget = new CrashRateWindow(
  RENDERER_RECOVERY_MAX_PER_WINDOW,
  RENDERER_RECOVERY_WINDOW_MS
)
const hudRecoveryBudget = new CrashRateWindow(
  RENDERER_RECOVERY_MAX_PER_WINDOW,
  RENDERER_RECOVERY_WINDOW_MS
)

/**
 * Safely recovers from an unexpected Chromium `render-process-gone` crash (e.g. GPU driver TDR)
 * with a bounded per-minute budget so users are never stranded on a permanently blank window.
 */
export function recoverCrashedWindow(target: 'main' | 'hud'): boolean {
  if (runtime.isQuitting) return false
  const budget = target === 'hud' ? hudRecoveryBudget : mainRecoveryBudget
  if (!budget.canConsume()) {
    logDiag('RENDERER', `auto-recovery skipped target=${target} reason=budget-exhausted`)
    return false
  }
  if (target === 'hud') {
    const hud = runtime.hudWindow
    resetHudInteractiveState()
    resetHudVisibility()
    runtime.hudWindowReady = false
    runtime.hudLocalCaptureMaskRects = []
    runtime.hudCaptureMaskRects = []
    if (hud && !hud.isDestroyed()) {
      try {
        hud.destroy()
      } catch {
        // ignore teardown error on already-crashed webContents
      }
    }
    if (runtime.hudWindow === hud) runtime.hudWindow = null
    logDiag('RENDERER', 'auto-recovery target=hud action=destroyed-for-recreate')
    return true
  }

  const main = runtime.mainWindow
  const wasVisible = Boolean(main && !main.isDestroyed() && main.isVisible())
  if (main && !main.isDestroyed()) {
    try {
      main.destroy()
    } catch {
      // ignore teardown error on already-crashed webContents
    }
  }
  if (runtime.mainWindow === main) runtime.mainWindow = null
  const timer = setTimeout(() => {
    if (runtime.isQuitting || (runtime.mainWindow && !runtime.mainWindow.isDestroyed())) return
    createMainWindow()
    if (!wasVisible && runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.hide()
    }
    logDiag('RENDERER', `auto-recovery target=main action=recreated visible=${wasVisible}`)
  }, 800)
  timer.unref()
  return true
}

registerHudRecreation(() => {
  toggleSpatialHud(true, false)
})
