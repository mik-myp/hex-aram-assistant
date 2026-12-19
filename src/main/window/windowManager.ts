import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app, BrowserWindow, nativeImage, screen, shell } from 'electron'
import { terminateOcrWorker } from '../ocr/augmentOcr'
import { applyHudCaptureExclusion } from '../game/hudOcrCapturePolicy'
import { perfTelemetry } from '../logger/perfTelemetry'
import { broadcastGameState, runtime } from '../state/runtimeStore'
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
import { createSystemTray as createSystemTrayImpl, updateSystemElevationWarning } from './systemTray'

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

export function createMainWindow(): void {
  const isMac = process.platform === 'darwin'
  runtime.mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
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
  runtime.mainWindow.webContents.once('did-finish-load', () => broadcastGameState())
  if (r.isUrl) runtime.mainWindow.loadURL(r.target)
  else runtime.mainWindow.loadFile(r.target)

  runtime.mainWindow.on('close', () => {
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
  if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) {
    createMainWindow()
    return
  }
  if (runtime.mainWindow.isMinimized()) runtime.mainWindow.restore()
  runtime.mainWindow.show()
  runtime.mainWindow.focus()
  broadcastGameState()
}

export function updateElevationMismatchWarning(active: boolean): void {
  updateSystemElevationWarning(active, showMainWindow)
}

export function createSystemTray(onManualOcr: () => void): void {
  createSystemTrayImpl(resolveIconPath(), {
    showMainWindow,
    toggleHud: () => { toggleSpatialHud(undefined, true) },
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

export function toggleSpatialHud(forceShow?: boolean, userInitiated = false): boolean {
  clearHudIdleDestroyTimer()
  if (userInitiated && forceShow === false) runtime.manualChampSelectHudReveal = false
  const isDisconnectedIdle =
    runtime.gameState.connectionMode === 'disconnected' && !runtime.simulatorActive
  const combatAutoHideEnabled = runtime.gameState.connectionMode === 'live-in-game' &&
    runtime.latestLive?.inGame === true &&
    runtime.currentPrefs.autoHideDuringCombat !== false
  const forcedCombatReveal = combatAutoHideEnabled && (runtime.latestLive?.isDead === true ||
    runtime.gameState.isDead === true ||
    runtime.gameState.cardSlots.length > 0 || runtime.gameState.candidateAugmentIds.length > 0 ||
    Boolean(runtime.gameState.pendingAugmentConfirmation))

  if (forceShow === true && !userInitiated && !runtime.simulatorActive) {
    if (runtime.manuallyHiddenHud) return false
    if (runtime.currentPrefs.autoHideWhenUnfocused && !isLeagueCurrentlyForeground()) {
      return false
    }
  }
  if (userInitiated && combatAutoHideEnabled && !forcedCombatReveal && forceShow !== true) {
    const currentHud = runtime.hudWindow
    if (runtime.manualCombatPeekActive && (!currentHud || currentHud.isDestroyed() || !currentHud.isVisible())) {
      hudDesiredVisible = false
      runtime.manualCombatPeekActive = false
      runtime.hudShoppingDrawerOpen = false
      return false
    }
    if (forceShow === undefined && (!currentHud || currentHud.isDestroyed() || !currentHud.isVisible())) {
      runtime.manuallyHiddenHud = false
      runtime.manualCombatPeekActive = true
      forceShow = true
    }
  }
  if (userInitiated && combatAutoHideEnabled && forcedCombatReveal &&
      runtime.manualCombatPeekActive && forceShow !== true) {
    runtime.manualCombatPeekActive = false
    runtime.manuallyHiddenHud = false
    return true
  }
  if (combatAutoHideEnabled && runtime.manualCombatPeekActive && !forcedCombatReveal &&
      runtime.hudWindow && !runtime.hudWindow.isDestroyed() &&
      userInitiated && forceShow !== true) {
    hudDesiredVisible = false
    runtime.manualCombatPeekActive = false
    runtime.hudShoppingDrawerOpen = false
    if (runtime.hudWindowReady !== false && runtime.hudWindow.isVisible()) {
      runtime.hudWindow.hide()
      syncHudBoundsToLeagueWindow()
    }
    return false
  }

  if (runtime.hudWindow && !runtime.hudWindow.isDestroyed()) {
    if (forceShow === true) {
      hudDesiredVisible = true
      if (userInitiated) {
        runtime.manuallyHiddenHud = false
        runtime.manualCombatPeekActive = combatAutoHideEnabled
        if (isDisconnectedIdle) runtime.userPinnedHudWhileDisconnected = true
      }
      if (!runtime.hudWindow.isVisible() && runtime.hudWindowReady !== false) {
        revealSpatialHud(userInitiated)
      }
      return true
    }
    if (forceShow === false) {
      hudDesiredVisible = false
      if (userInitiated) {
        const closingCombatPeek = combatAutoHideEnabled && runtime.manualCombatPeekActive &&
          !forcedCombatReveal
        runtime.manuallyHiddenHud = !closingCombatPeek
        runtime.manualCombatPeekActive = false
        runtime.userPinnedHudWhileDisconnected = false
      }
      if (isDisconnectedIdle) {
        resetHudInteractiveState()
        runtime.hudWindow.destroy()
        runtime.hudWindow = null
      } else {
        runtime.hudWindow.hide()
      }
      return false
    }
    if (runtime.hudWindow.isVisible()) {
      hudDesiredVisible = false
      runtime.manualChampSelectHudReveal = false
      const closingCombatPeek = combatAutoHideEnabled && runtime.manualCombatPeekActive &&
        !forcedCombatReveal
      runtime.manuallyHiddenHud = !closingCombatPeek
      runtime.manualCombatPeekActive = false
      runtime.userPinnedHudWhileDisconnected = false
      if (isDisconnectedIdle) {
        resetHudInteractiveState()
        runtime.hudWindow.destroy()
        runtime.hudWindow = null
      } else {
        runtime.hudWindow.hide()
      }
      return false
    }
    hudDesiredVisible = true
    runtime.manuallyHiddenHud = false
    runtime.manualCombatPeekActive = userInitiated && combatAutoHideEnabled
    if (userInitiated && isDisconnectedIdle) {
      runtime.userPinnedHudWhileDisconnected = true
    }
    if (runtime.hudWindowReady !== false) {
      revealSpatialHud(userInitiated)
    }
    return true
  }

  if (forceShow === false) {
    hudDesiredVisible = false
    return false
  }
  hudDesiredVisible = true
  runtime.manuallyHiddenHud = false
  runtime.manualCombatPeekActive = userInitiated && combatAutoHideEnabled
  if (userInitiated && isDisconnectedIdle) {
    runtime.userPinnedHudWhileDisconnected = true
  }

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
  runtime.hudCaptureExclusionActive = applyHudCaptureExclusion(
    hud,
    runtime.currentPrefs.excludeHudFromCapture === true
  )
  perfTelemetry.updateEnvironment({ captureExclusionActive: runtime.hudCaptureExclusionActive })

  const canRevealNow = (): boolean => {
    const latestMode = runtime.gameState.connectionMode === 'live-in-game' && runtime.latestLive?.inGame
      ? runtime.latestLive.modeSupport : runtime.latestLcu?.modeSupport
    if (!runtime.simulatorActive && (latestMode?.status === 'unsupported' ||
        runtime.gameState.modeSupport?.status === 'unsupported')) return false
    const stateManuallyConfirmed = runtime.gameState.modeSupport?.status === 'supported' &&
      runtime.gameState.modeSupport.manualConfirmed === true
    const liveEligible = runtime.latestLive?.inGame &&
      (runtime.latestLive.modeSupport?.status === 'supported' || stateManuallyConfirmed)
    const champEligible = runtime.latestLcu?.inChampSelect &&
      (runtime.latestLcu.modeSupport?.status === 'supported' || stateManuallyConfirmed)
    const stateEligible = ['live-in-game', 'lcu-champ-select'].includes(runtime.gameState.connectionMode) &&
      (runtime.gameState.modeSupport?.status === 'supported' || stateManuallyConfirmed)
    const manualReveal = (userInitiated || runtime.manualChampSelectHudReveal) && latestMode?.status !== 'unsupported' &&
      runtime.gameState.modeSupport?.status !== 'unsupported'
    const sessionEligible = runtime.simulatorActive || runtime.userPinnedHudWhileDisconnected ||
      Boolean(liveEligible || champEligible || stateEligible || manualReveal)
    const hiddenCombat = runtime.gameState.connectionMode === 'live-in-game' &&
      runtime.latestLive?.inGame === true &&
      runtime.currentPrefs.autoHideDuringCombat !== false &&
      !runtime.gameState.isDead && !runtime.gameState.cardSlots.length &&
      !runtime.gameState.candidateAugmentIds.length && !runtime.gameState.pendingAugmentConfirmation &&
      !runtime.hudShoppingDrawerOpen && !runtime.manualCombatPeekActive && latestMode?.status !== 'unknown'
    if (hiddenCombat) return false
    return hudDesiredVisible && !runtime.manuallyHiddenHud && sessionEligible &&
      (runtime.simulatorActive || runtime.userPinnedHudWhileDisconnected || runtime.manualChampSelectHudReveal ||
        !runtime.currentPrefs.autoHideWhenUnfocused || isLeagueCurrentlyForeground())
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
    stopHudCursorHitTestLoop()
    perfTelemetry.setWindowMode('hidden')
  })

  hud.on('closed', () => {
    if (runtime.hudWindow === hud) {
      runtime.hudWindow = null
      runtime.hudWindowReady = false
      runtime.manualCombatPeekActive = false
      runtime.hudCaptureExclusionActive = false
      runtime.hudShoppingDrawerOpen = false
      runtime.hudLocalCaptureMaskRects = []
      runtime.hudCaptureMaskRects = []
      perfTelemetry.setWindowMode('hidden')
      perfTelemetry.updateEnvironment({ captureExclusionActive: false })
      resetHudInteractiveState()
      resetHudVisibility()
    }
  })
  return true
}

registerHudRecreation(() => { toggleSpatialHud(true, false) })
