import { screen } from 'electron'
import { shouldAutoReleaseMainWindow } from '@shared/mainWindowLifecycle'
import { getActiveLeagueWindow } from '../game/windowTracker'
import { logDiag } from '../logger/diagLogger'
import { runtime } from '../state/runtimeStore'

let userOpenedMainDuringMatch = false
let mainUnfocusedInGameSince: number | null = null

export function markMainWindowOpenedDuringMatch(): void {
  if (runtime.gameState.connectionMode === 'live-in-game') {
    userOpenedMainDuringMatch = true
  }
  mainUnfocusedInGameSince = null
}

export function resetMainWindowMatchReleaseState(): void {
  userOpenedMainDuringMatch = false
  mainUnfocusedInGameSince = null
}

function isMainOnSameDisplayAsGame(main: Electron.BrowserWindow): boolean {
  try {
    // At match entry the last HUD bounds may still describe the selection client.
    const tracked = getActiveLeagueWindow('game')
    if (tracked?.kind !== 'game') return false
    const gameBounds = screen.screenToDipRect(null, tracked.physicalBounds)
    if (gameBounds.width <= 0 || gameBounds.height <= 0) return false
    return (
      screen.getDisplayMatching(main.getBounds()).id === screen.getDisplayMatching(gameBounds).id
    )
  } catch {
    // Wait for a usable game window before releasing a visible guide.
    return false
  }
}

export function evaluateMainWindowMatchRelease(params: {
  inSupportedLiveMatch: boolean
  elevationMismatch: boolean
  enteredMatchJustNow: boolean
  now?: number
}): boolean {
  const now = params.now ?? Date.now()
  if (params.enteredMatchJustNow) {
    userOpenedMainDuringMatch = false
    mainUnfocusedInGameSince = null
  }
  const main = runtime.mainWindow
  if (!main || main.isDestroyed()) {
    mainUnfocusedInGameSince = null
    return false
  }
  const enabled = runtime.currentPrefs.releaseMainOnMatch !== false
  if (!enabled || !params.inSupportedLiveMatch || params.elevationMismatch) {
    mainUnfocusedInGameSince = null
    return false
  }

  const mainVisible = typeof main.isVisible === 'function' ? main.isVisible() : true
  const mainFocused = typeof main.isFocused === 'function' ? main.isFocused() : false
  const mainMinimized = typeof main.isMinimized === 'function' ? main.isMinimized() : false
  const sameDisplayAsGame =
    mainVisible && !mainMinimized && !mainFocused && isMainOnSameDisplayAsGame(main)

  if (mainFocused || (mainVisible && !mainMinimized && !sameDisplayAsGame)) {
    mainUnfocusedInGameSince = null
  } else if (mainUnfocusedInGameSince === null) {
    mainUnfocusedInGameSince = now
  }

  const unfocusedInGameMs =
    mainUnfocusedInGameSince === null ? 0 : Math.max(0, now - mainUnfocusedInGameSince)

  const shouldRelease = shouldAutoReleaseMainWindow({
    releaseMainOnMatch: enabled,
    inSupportedLiveMatch: params.inSupportedLiveMatch,
    elevationMismatch: params.elevationMismatch,
    mainExists: true,
    mainVisible,
    mainFocused,
    mainMinimized,
    sameDisplayAsGame,
    enteredMatchJustNow: params.enteredMatchJustNow,
    userOpenedDuringMatch: userOpenedMainDuringMatch,
    unfocusedInGameMs
  })

  if (!shouldRelease) return false

  main.destroy()
  if (runtime.mainWindow === main) runtime.mainWindow = null
  mainUnfocusedInGameSince = null
  logDiag(
    'WINDOW',
    `auto-released main window (userOpened=${userOpenedMainDuringMatch} unfocusedMs=${unfocusedInGameMs} sameDisplay=${sameDisplayAsGame})`
  )
  return true
}
