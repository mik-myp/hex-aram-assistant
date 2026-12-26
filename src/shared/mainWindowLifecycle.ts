export const MAIN_WINDOW_IN_GAME_IDLE_RELEASE_MS = 45_000

export interface MainWindowReleaseCheckInput {
  releaseMainOnMatch: boolean
  inSupportedLiveMatch: boolean
  elevationMismatch: boolean
  mainExists: boolean
  mainVisible: boolean
  mainFocused: boolean
  mainMinimized: boolean
  /** True when mainWindow is on the same display as League (or display layout is unknown). */
  sameDisplayAsGame: boolean
  /** True on the first tick entering a supported live match. */
  enteredMatchJustNow: boolean
  /** True when the player explicitly opened mainWindow during the current match. */
  userOpenedDuringMatch: boolean
  /** Continuous milliseconds mainWindow has been unfocused while the game is foreground on the same display. */
  unfocusedInGameMs: number
}

/**
 * Player-first FPS/RAM release policy for the main guide window during a live match:
 * - Dual-monitor players who put the guide on a secondary display keep it open.
 * - Players actively reading the guide (focused) are never interrupted.
 * - Single-monitor players get immediate release at match start (when unfocused) and a 45s
 *   Alt+Tab grace window after manually opening the guide mid-match before auto-releasing.
 */
export function shouldAutoReleaseMainWindow(input: MainWindowReleaseCheckInput): boolean {
  if (
    !input.releaseMainOnMatch ||
    !input.inSupportedLiveMatch ||
    input.elevationMismatch ||
    !input.mainExists
  ) {
    return false
  }
  // Dual-monitor player intentionally watching the guide on another display
  if (input.mainVisible && !input.mainMinimized && !input.sameDisplayAsGame) {
    return false
  }
  // Never destroy the window while the player is actively reading it
  if (input.mainFocused) {
    return false
  }
  // Hidden / minimized or unfocused on match start (before any mid-match manual open)
  if (
    !input.userOpenedDuringMatch &&
    (input.enteredMatchJustNow || input.mainMinimized || !input.mainVisible)
  ) {
    return true
  }
  // After manual open mid-match (or after finishing reading during loading screen),
  // release once the player has been back in the game continuously for the grace window.
  return input.unfocusedInGameMs >= MAIN_WINDOW_IN_GAME_IDLE_RELEASE_MS
}

export interface LiveHeroFocusInput {
  connectionMode: 'disconnected' | 'lcu-champ-select' | 'live-in-game' | 'simulator'
  liveHeroId: string | null
  previousLiveHeroId: string | null
  selectedHeroId: string | null
  availableHeroIds: ReadonlySet<string>
  /** True on initial bootstrap or explicit "open guide" trigger from HUD/tray. */
  forceFocus: boolean
}

/**
 * Decides whether the Hero Guide should switch to the currently played hero.
 * Follows initial open, explicit HUD/tray open, and real hero changes (champ swap / new match),
 * while respecting manual browsing of other heroes during the same match.
 */
export function resolveAutoFocusedHeroId(input: LiveHeroFocusInput): string | null {
  const isActiveGame =
    input.connectionMode === 'lcu-champ-select' || input.connectionMode === 'live-in-game'
  if (!isActiveGame || !input.liveHeroId || !input.availableHeroIds.has(input.liveHeroId)) {
    return null
  }
  if (input.forceFocus) {
    return input.liveHeroId
  }
  if (!input.selectedHeroId) {
    return input.liveHeroId
  }
  if (input.liveHeroId !== input.previousLiveHeroId) {
    return input.liveHeroId
  }
  return null
}
