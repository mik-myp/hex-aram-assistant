import { getAugmentSelection, shoppingAvailability } from '@shared/augmentSelection'
import type { GameLiveState } from '@shared/types'

export type HudDrawerPreference = 'auto' | 'expanded' | 'collapsed'

export interface HudSessionState {
  gameState: GameLiveState | null
  drawerPreference: HudDrawerPreference
}

type HudSessionAction =
  | { type: 'game-state'; state: GameLiveState }
  | { type: 'set-drawer'; expanded: boolean }

export const INITIAL_HUD_SESSION: HudSessionState = { gameState: null, drawerPreference: 'auto' }

export function hudSessionReducer(state: HudSessionState, action: HudSessionAction): HudSessionState {
  if (action.type === 'set-drawer') {
    return { ...state, drawerPreference: action.expanded ? 'expanded' : 'collapsed' }
  }
  const respawned = state.gameState?.isDead && !action.state.isDead
  return {
    gameState: action.state,
    // A manual expansion ends on respawn; a manual collapse lasts until the user opens it.
    drawerPreference: respawned && state.drawerPreference === 'expanded' ? 'auto' : state.drawerPreference
  }
}

export function hasActiveAugmentOffer(state: GameLiveState): boolean {
  return getAugmentSelection(state).phase === 'offered' ||
    state.candidateAugmentIds.length > 0 || state.cardSlots.length > 0
}

export function shouldShowShoppingDrawer(
  state: GameLiveState,
  preference: HudDrawerPreference,
  enabled: boolean
): boolean {
  const inGame = state.connectionMode === 'live-in-game' ||
    (state.connectionMode === 'simulator' && state.simulatorScene !== 'champ-select')
  return enabled && inGame && !hasActiveAugmentOffer(state) &&
    shoppingAvailability(state).status !== 'blocked' &&
    (preference === 'expanded' || (state.isDead && preference === 'auto'))
}

export function confirmationPanelMaxHeight(cardTop: number, barTop: number, scale: number): number {
  // Reserve the control pill and a gap; the scrollable panel must end before the game cards.
  return Math.max(48, Math.min(260, Math.floor((cardTop - barTop) / scale - 52)))
}
