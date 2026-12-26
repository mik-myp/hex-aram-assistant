import { screen } from 'electron'
import { shouldAutoReleaseMainWindow } from '@shared/mainWindowLifecycle'
import type { WindowBoundsRect } from '@shared/types'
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

function isMainOnSameDisplayAsGame(
  mainBounds: WindowBoundsRect | null,
  gameBounds?: WindowBoundsRect | null
): boolean {
  if (!mainBounds || !gameBounds || gameBounds.width <= 0 || gameBounds.height <= 0) {
    return true
  }
  try {
    if (typeof screen?.getDisplayMatching !== 'function') return true
    const mainDisplay = screen.getDisplayMatching(mainBounds)
    const gameDisplay = screen.getDisplayMatching(gameBounds)
    if (!mainDisplay || !gameDisplay) return true
    return mainDisplay.id === gameDisplay.id
  } catch {
    return true
  }
}

export function evaluateMainWindowMatchRelease(params: {
  inSupportedLiveMatch: boolean
  elevationMismatch: boolean
  enteredMatchJustNow: boolean
  gameBounds?: WindowBoundsRect | null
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
  if (!params.inSupportedLiveMatch || params.elevationMismatch) {
    mainUnfocusedInGameSince = null
    return false
  }

  const mainVisible = typeof main.isVisible === 'function' ? main.isVisible() : true
  const mainFocused = typeof main.isFocused === 'function' ? main.isFocused() : false
  const mainMinimized = typeof main.isMinimized === 'function' ? main.isMinimized() : false
  const mainBounds =
    typeof main.getBounds === 'function' ? (main.getBounds() as WindowBoundsRect) : null
  const sameDisplayAsGame = isMainOnSameDisplayAsGame(mainBounds, params.gameBounds)

  if (mainFocused || (mainVisible && !mainMinimized && !sameDisplayAsGame)) {
    mainUnfocusedInGameSince = null
  } else if (mainUnfocusedInGameSince === null) {
    mainUnfocusedInGameSince = now
  }

  const unfocusedInGameMs =
    mainUnfocusedInGameSince === null ? 0 : Math.max(0, now - mainUnfocusedInGameSince)

  const shouldRelease = shouldAutoReleaseMainWindow({
    releaseMainOnMatch: runtime.currentPrefs.releaseMainOnMatch !== false,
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
