import type { CnStatsOverlay } from '@shared/cnStatsTypes'
import type { SeedBundle } from '@shared/types'

export const CN_PRIOR_CAP = 600
export const CN_PRIOR_MINIMUM = 15
export const cnPriorDecay = (cnGames: number): number =>
  Math.max(0, 1 - Math.max(0, cnGames - 500) / 1000)
export const cnObservationSource = (source: string, cnGames: number): string =>
  cnGames >= 1500 ? `${source} · cn-standalone` : source

export interface CnFusionPolicy {
  full: boolean
  weight: number
  itemMinimum: number
  stageMinimum: number
  comboMinimum: number
  scope: string
}
export function isAdjacentMinorPatch(overlayPatch: string, basePatch: string): boolean {
  const format = /^\d{2}\.\d{1,2}$/
  if (!format.test(overlayPatch) || !format.test(basePatch)) return false
  const [oldMajor, oldMinor] = overlayPatch.split('.').map(Number)
  const [newMajor, newMinor] = basePatch.split('.').map(Number)
  return oldMajor === newMajor && newMinor - oldMinor === 1
}
export const cnFallbackWeight = (primaryMatches: number): number =>
  Number((0.5 * Math.max(0, 1 - primaryMatches / 300)).toFixed(3))

export function cnFusionPolicy(
  base: SeedBundle,
  overlay: CnStatsOverlay,
  primaryMatches: number
): CnFusionPolicy | null {
  if (base.meta.mode !== 'normal') return null
  if (overlay.patch === base.meta.patch && overlay.matchesCount >= 10) {
    const full = base.meta.activeBand === 'all'
    return {
      full,
      weight: full ? 2 : 1,
      itemMinimum: 5,
      stageMinimum: 30,
      comboMinimum: 20,
      scope: full ? 'cn-stats/normal/all' : 'cn-stats/normal/high-band-highdim-only'
    }
  }
  const weight = cnFallbackWeight(primaryMatches)
  if (
    isAdjacentMinorPatch(overlay.patch, base.meta.patch) &&
    overlay.matchesCount >= 50 &&
    weight > 0
  ) {
    return {
      full: false,
      weight,
      itemMinimum: 40,
      stageMinimum: 40,
      comboMinimum: 40,
      scope: 'cn-stats/normal/adjacent-minor-highdim-only'
    }
  }
  return null
}

/** Decisions use raw current-patch observations, never counts already combined with another prior. */
export function allowCnFallback(
  prior: readonly [number, number] | undefined,
  games: number,
  wins: number
): boolean {
  if (!prior) return true
  if (prior[0] >= 20) return false
  // Compare integer cross products so exactly ten percentage points does not trip floating-point rounding.
  return prior[0] < 10 || Math.abs(prior[1] * games - wins * prior[0]) * 10 <= prior[0] * games
}
export function currentPairCounts(
  primary: CnStatsOverlay | null,
  heroId: string,
  ids: string[]
): [number, number] | undefined {
  const key = [...ids].sort().join('_')
  const row = primary?.heroAugmentCombos[heroId]
    ?.filter((row) => [...row.augmentIds].sort().join('_') === key)
    .sort((a, b) => b.games - a.games)[0]
  return row ? [row.games, row.wins] : undefined
}
