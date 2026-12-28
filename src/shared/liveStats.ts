import type { GameLiveState, SeedBundle } from './types'

/** Keep unknown range distinct until the first usable live sample. */
export function projectedMelee(
  state: Pick<GameLiveState, 'isMelee' | 'liveStats'>
): boolean | undefined {
  const range = state.liveStats?.stats.attackRange
  return state.isMelee ?? (range !== undefined && range > 0 ? range < 300 : undefined)
}

/** One stable late-game boundary for growth items and the sixth slot after selling boots. */
export function reachedLateShoppingStage(
  state: Pick<GameLiveState, 'currentLevel' | 'liveStats'>
): boolean {
  return state.currentLevel >= 16 || (state.liveStats?.gameTime ?? 0) >= 900
}

/** Cache keys must distinguish a missing panel (use equipment) from a real low value. */
export function critPurchaseDiscount(value?: number): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return
  const points = normalizeCritChance(value) * 100
  return points >= 90 ? 1 : points >= 85 ? 0.8 : points >= 80 ? 0.45 : 0
}

/** Live Client versions expose critical chance as either a fraction or percentage points. */
export function normalizeCritChance(value: number): number {
  return value > 1 ? value / 100 : value
}

/** Only unconditional stat lines count, never on-hit or stacking descriptions. */
export function equippedCritPoints(bundle: SeedBundle, ids: readonly string[]) {
  return ids.reduce(
    (sum, id) =>
      sum + Number(bundle.items[id]?.fullDesc?.match(/^\s*(\d+)%暴击几率\s*$/m)?.[1] ?? 0),
    0
  )
}
