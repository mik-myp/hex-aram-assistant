import { type BrowserWindow, screen } from 'electron'
import type { WindowBoundsRect } from '@shared/types'
import { getActiveLeagueWindow, raiseWindowTopmostNoActivate } from '../game/windowTracker'
import { logDiag } from '../logger/diagLogger'
import { runtime } from '../state/runtimeStore'
import {
  startHudCursorHitTestLoop,
  stopHudCursorHitTestLoop
} from './hudInteraction'

import { initialHudVisibility, stepHudVisibility } from './hudVisibilityMachine'

let visibility = initialHudVisibility()
let createHud: (() => void) | null = null
export function registerHudRecreation(create: () => void): void { createHud = create }
export function resetHudVisibility(): void { visibility = initialHudVisibility() }

/**
 * Electron 36 strictly requires finite integer bounds for `setBounds` and `getDisplayMatching`.
 * On 125% / 150% / 175% DPI Windows laptops, `screen.screenToDipRect` can yield fractional values
 * that throw native conversion errors when League launches.
 */
export function normalizeIntegerBounds(rect: WindowBoundsRect): WindowBoundsRect | null {
  if (
    !rect ||
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    return null
  }
  const width = Math.round(rect.width)
  const height = Math.round(rect.height)
  if (width < 320 || height < 240 || width > 16384 || height > 16384) {
    return null
  }
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width,
    height
  }
}

export function isLeagueCurrentlyForeground(): boolean {
  if (process.platform !== 'win32') return true
  const tracked = getActiveLeagueWindow()
  return Boolean(tracked?.isForeground)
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

export function syncHudBoundsToLeagueWindow(forceRaiseTopmost = false): void {
  if (runtime.simulatorActive) return
  const tracked = getActiveLeagueWindow()
  const latestMode = runtime.latestLive?.inGame ? runtime.latestLive.modeSupport : runtime.latestLcu?.modeSupport
  const modeStatus = latestMode?.status === 'unsupported' ? 'unsupported'
    : latestMode?.status === 'supported' || runtime.gameState.modeSupport?.status === 'supported' &&
      runtime.gameState.modeSupport.manualConfirmed === true ? 'supported' : 'unknown'
  const existingHud = runtime.hudWindow && !runtime.hudWindow.isDestroyed() ? runtime.hudWindow : null
  const decision = stepHudVisibility(visibility, {
    inActiveSession: Boolean(runtime.latestLive?.inGame || runtime.latestLcu?.inChampSelect),
    modeStatus,
    manuallyHidden: runtime.manuallyHiddenHud || runtime.userPinnedHudWhileDisconnected,
    autoHideWhenUnfocused: runtime.currentPrefs.autoHideWhenUnfocused,
    tracked, windowExists: Boolean(existingHud), windowVisible: existingHud?.isVisible() === true, now: Date.now()
  })
  visibility = decision.state
  if (decision.needsCreate) createHud?.()
  const hud = runtime.hudWindow
  if (!hud || hud.isDestroyed()) return
  if (decision.clearBounds) {
    runtime.lastTrackedDipBounds = undefined
    runtime.lastTrackedPhysicalBounds = undefined
  }
  if (decision.action === 'hide' && (!runtime.userPinnedHudWhileDisconnected || modeStatus === 'unsupported')) {
    if (hud.isVisible()) { hud.hide(); stopHudCursorHitTestLoop() }
    return
  }
  let shown = false
  if (decision.action === 'show' && !hud.isVisible()) {
    hud.showInactive()
    shown = true
    startHudCursorHitTestLoop()
  }
  if (!tracked) return
  runtime.lastTrackedPhysicalBounds = tracked.physicalBounds
  runtime.gameState.targetWindowKind = tracked.kind
  const becameForeground = decision.becameForeground

  let dipRect: WindowBoundsRect | null = null
  try {
    const rawDip =
      process.platform === 'win32'
        ? screen.screenToDipRect(null, tracked.physicalBounds)
        : tracked.physicalBounds
    dipRect = normalizeIntegerBounds(rawDip)
  } catch (err) {
    logDiag('HUD', `screenToDipRect guarded fallback: ${String(err).slice(0, 120)}`)
    dipRect = normalizeIntegerBounds(tracked.physicalBounds)
  }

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

  const safeBounds = normalizeIntegerBounds({
    x: dipRect.x,
    y: dipRect.y,
    width: dipRect.width,
    height: coversFullMonitor ? Math.max(360, dipRect.height - 1) : dipRect.height
  })
  if (!safeBounds) return

  runtime.lastTrackedDipBounds = dipRect

  try {
    const cur = hud.getBounds()
    const changed =
      Math.abs(cur.x - safeBounds.x) > 1 ||
      Math.abs(cur.y - safeBounds.y) > 1 ||
      Math.abs(cur.width - safeBounds.width) > 1 ||
      Math.abs(cur.height - safeBounds.height) > 1

    if (changed) {
      hud.setBounds(safeBounds, false)
    }

    if (tracked.isForeground && hud.isVisible()) {
      if (shown || forceRaiseTopmost || becameForeground || changed) {
        ensureHudTopmost(hud)
      } else if (decision.raiseTopmost) {
        if (process.platform === 'win32') {
          raiseWindowTopmostNoActivate(hud.getNativeWindowHandle())
        }
        visibility.lastTopmostRaiseAt = Date.now()
      }
    }
  } catch (err) {
    logDiag('HUD', `setBounds guarded error: ${String(err).slice(0, 120)}`)
  }
}
