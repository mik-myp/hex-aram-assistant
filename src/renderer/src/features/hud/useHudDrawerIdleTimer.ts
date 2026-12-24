import { useEffect } from 'react'
import type { GameLiveState } from '@shared/types'
import { hasActiveAugmentOffer, type HudDrawerPreference } from './hudPresentation'

/** Auto-collapse expanded shopping drawer after 8s idle while alive so combat stays unobstructed. */
export function useHudDrawerIdleTimer(
  state: GameLiveState | null,
  preference: HudDrawerPreference,
  hovered: boolean,
  collapse: () => void
): void {
  const hasState = Boolean(state)
  const isSimulator = state?.connectionMode === 'simulator'
  const isDead = state?.isDead ?? false
  const offered = state ? hasActiveAugmentOffer(state) : false
  useEffect(() => {
    if (!hasState || isSimulator || isDead || offered || preference !== 'expanded' || hovered) {
      return
    }
    const timer = setTimeout(collapse, 8000)
    return () => clearTimeout(timer)
  }, [hasState, isSimulator, isDead, offered, preference, hovered, collapse])
}
