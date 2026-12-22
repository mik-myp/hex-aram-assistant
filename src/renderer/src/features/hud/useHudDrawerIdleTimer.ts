import { useEffect, useRef } from 'react'
import type { GameLiveState } from '@shared/types'
import { hasActiveAugmentOffer, type HudDrawerPreference } from './hudPresentation'

/** Respawn starts an idle grace period; hovering restarts the full eight seconds. */
export function useHudDrawerIdleTimer(
  state: GameLiveState | null,
  preference: HudDrawerPreference,
  hovered: boolean,
  collapse: () => void
): void {
  const wasDead = useRef(false)
  const armed = useRef(false)
  const isDead = state?.isDead ?? false
  const offered = state ? hasActiveAugmentOffer(state) : false
  useEffect(() => {
    if (wasDead.current && !isDead && preference === 'expanded') armed.current = true
    wasDead.current = isDead
    if (!state || isDead || offered || preference !== 'expanded') armed.current = false
    if (!armed.current || hovered) return
    const timer = setTimeout(collapse, 8000)
    return () => clearTimeout(timer)
  }, [isDead, offered, preference, hovered, collapse])
}
