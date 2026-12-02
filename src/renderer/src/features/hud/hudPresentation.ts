import { getAugmentSelection, shoppingAvailability } from '@shared/augmentSelection'
import type { GameLiveState } from '@shared/types'
import type { GameAugmentCardBox } from '@shared/layoutGeometry'

export function cardBadgeCssWidth(boxes: GameAugmentCardBox[], slotIndex: number, viewportWidth: number, userScale: number): number {
  const box = boxes[slotIndex]
  const gaps = boxes.filter((_, i) => i !== slotIndex).map((b) => Math.abs(b.centerX - box.centerX))
  const available = Math.min(...gaps, 2 * box.centerX, 2 * (viewportWidth - box.centerX)) - 8
  return Math.max(1, Math.min(304, Math.round(box.badgeWidth / Math.max(0.5, box.uiScale)),
    Math.floor(available / Math.max(0.1, box.uiScale * userScale))))
}

export function unrecognizedCardBadgeTop(box: GameAugmentCardBox, badgeAtBottom: boolean): string {
  return `${badgeAtBottom ? box.badgeBottomModeTopY : box.badgeTopModeBottomY}px`
}

export function shouldShowManualAugmentEntry(state: GameLiveState, editorOpen: boolean): boolean {
  return state.connectionMode === 'live-in-game' && state.pickedAugmentIds.length === 0 &&
    !state.pendingAugmentConfirmation && !state.modeSupport?.manualConfirmed && !editorOpen
}

export function shouldShowAugmentConfirmStrip(
  state: GameLiveState,
  editing: boolean,
  editorOpen: boolean,
  error: string
): boolean {
  return state.connectionMode === 'live-in-game' && (state.pickedAugmentIds.length > 0 ||
    Boolean(state.pendingAugmentConfirmation) || editing || editorOpen || Boolean(error))
}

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

export function adviceContextKey(state: GameLiveState | null, heroId: string | null): string {
  if (!state || !heroId) return ''
  return [
    heroId,
    state.connectionMode,
    state.modeSupport?.status || '',
    state.modeSupport?.gameId || '',
    state.simulatorScene || ''
  ].join('|')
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
