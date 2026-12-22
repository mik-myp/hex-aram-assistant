export const CONFIRM_BAR_COMBAT_HIDE_MS = 8_000

export interface AugmentConfirmationVisibility {
  offerId: string | null
  isDead: boolean
  snoozed: boolean
  hovering: boolean
  deadline: number | null
}

export type VisibilityEvent =
  | { type: 'sync'; offerId: string | null; isDead: boolean; now: number }
  | { type: 'hover'; hovering: boolean; now: number }
  | { type: 'timeout'; now: number }

export function createConfirmationVisibility(
  offerId: string | null,
  isDead: boolean,
  now: number
): AugmentConfirmationVisibility {
  return {
    offerId,
    isDead,
    snoozed: false,
    hovering: false,
    deadline: offerId && !isDead ? now + CONFIRM_BAR_COMBAT_HIDE_MS : null
  }
}

export function confirmationVisibilityReducer(
  state: AugmentConfirmationVisibility,
  event: VisibilityEvent
): AugmentConfirmationVisibility {
  if (event.type === 'sync') {
    if (state.offerId !== event.offerId)
      return createConfirmationVisibility(event.offerId, event.isDead, event.now)
    if (state.isDead === event.isDead) return state
    return {
      ...state,
      isDead: event.isDead,
      snoozed: false,
      deadline: event.offerId && !event.isDead ? event.now + CONFIRM_BAR_COMBAT_HIDE_MS : null
    }
  }
  const next = event.type === 'hover' ? { ...state, hovering: event.hovering } : state
  return next.deadline !== null && event.now >= next.deadline && !next.hovering
    ? { ...next, snoozed: true, deadline: null }
    : next
}
