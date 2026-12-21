/** Pure admission/hysteresis policy; no native window or Electron dependencies. */
import type { GameModeSupport } from '@shared/types'

export const RESPAWN_HUD_GRACE_MS = 7_000
export const MANUAL_PEEK_DURATION_MS = 12_000
export const MANUAL_PEEK_IDLE_GRACE_MS = 3_000
export const RESPAWN_MANUAL_PEEK_PROTECTION_MS = 2_500

export interface CombatHudRevealInput {
  inLiveGame: boolean
  autoHideDuringCombat: boolean
  hasAugmentOffer: boolean
  isDead: boolean
  lastRespawnedAt: number
  manualPeekUntil: number
  now: number
  drawerOpen: boolean
  hovered: boolean
}

export function shouldRevealCombatHud(input: CombatHudRevealInput): boolean {
  if (!input.inLiveGame || !input.autoHideDuringCombat) return false
  const respawnGraceActive = input.lastRespawnedAt > 0 &&
    input.now - input.lastRespawnedAt < RESPAWN_HUD_GRACE_MS
  return input.hasAugmentOffer || input.isDead || respawnGraceActive ||
    input.manualPeekUntil > input.now || input.drawerOpen || input.hovered
}

export interface HudVisibilityState {
  unfocusedStreak: number
  missingWindowStreak: number
  lastTopmostRaiseAt: number
  lastLeagueForeground: boolean
}
export const initialHudVisibility = (): HudVisibilityState => ({
  unfocusedStreak: 0, missingWindowStreak: 0, lastTopmostRaiseAt: 0, lastLeagueForeground: false
})
interface Input {
  inActiveSession: boolean
  modeStatus: GameModeSupport['status']
  manuallyHidden: boolean
  autoHideWhenUnfocused: boolean
  combatAutoHide?: boolean
  tracked: { isForeground: boolean } | null
  windowExists: boolean
  windowVisible: boolean
  now: number
}
export function stepHudVisibility(previous: HudVisibilityState, input: Input) {
  const foreground = input.tracked?.isForeground === true
  const state: HudVisibilityState = {
    ...previous,
    unfocusedStreak: foreground ? 0 : previous.unfocusedStreak + 1,
    missingWindowStreak: input.tracked ? 0 : previous.missingWindowStreak + 1,
    lastLeagueForeground: foreground
  }
  // Unknown modes never auto-open, but a HUD the user has shown must retain its confirmation UI.
  const modeAdmitted = input.modeStatus === 'supported' ||
    input.modeStatus === 'unknown' && input.windowExists && input.windowVisible
  const admitted = input.inActiveSession && modeAdmitted && !input.manuallyHidden
  const visible = admitted && !input.combatAutoHide &&
    (input.modeStatus !== 'unknown' || input.windowVisible) &&
    (foreground || !input.autoHideWhenUnfocused)
  const hide = !admitted || input.combatAutoHide === true ||
    input.autoHideWhenUnfocused && state.unfocusedStreak >= 3
  const raiseTopmost = visible && foreground && (!previous.lastLeagueForeground || !input.windowVisible)
  if (raiseTopmost) state.lastTopmostRaiseAt = input.now
  return { state, action: visible ? 'show' as const : hide ? 'hide' as const : 'keep' as const,
    needsCreate: admitted && !input.windowExists && (foreground || !input.autoHideWhenUnfocused),
    clearBounds: (!admitted && !input.manuallyHidden) ||
      input.autoHideWhenUnfocused && state.unfocusedStreak >= 3,
    raiseTopmost, becameForeground: foreground && !previous.lastLeagueForeground }
}
