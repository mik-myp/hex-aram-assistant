import type { GameLiveState, PickPerceptionStats } from '@shared/types'

const emptyStats = (): PickPerceptionStats => ({
  apiVerified: 0,
  clickInferred: 0,
  userConfirmed: 0,
  pendingFallbackShown: 0,
  manualRemoved: 0
})
let counters = emptyStats()

export function resetPickPerceptionStats(): void {
  counters = emptyStats()
}
export function getPickPerceptionStats(): PickPerceptionStats {
  return { ...counters }
}
export function recordPickPerceptionStat(key: keyof PickPerceptionStats): void {
  counters[key]++
}

/** Stores counters only: no hero/card IDs, offer tokens, timestamps, player data, I/O or uploads. */
export function recordPickPerceptionTransition(
  before: GameLiveState,
  after: GameLiveState,
  clickAugmentId?: string
): void {
  if (after.connectionMode !== 'live-in-game' || after.modeSupport?.status !== 'supported') return
  for (const record of after.pickedAugments ?? []) {
    if (before.pickedAugmentIds.includes(record.augmentId)) continue
    if (record.source === 'api-verified') recordPickPerceptionStat('apiVerified')
    else if (record.source === 'user-confirmed') recordPickPerceptionStat('userConfirmed')
    else if (
      record.source === 'auto-inferred' &&
      record.augmentId === clickAugmentId &&
      record.evidence.startsWith('只读点击落点')
    )
      recordPickPerceptionStat('clickInferred')
  }
  if (
    after.pendingAugmentConfirmation &&
    after.pendingAugmentConfirmation.offerId !== before.pendingAugmentConfirmation?.offerId
  ) {
    recordPickPerceptionStat('pendingFallbackShown')
  }
}
