import type { EffectiveBuildStyle, SeedBundle } from '@shared/types'
import { smoothWinRate } from '@shared/statistics'
import type { HeroBuildPath } from '@shared/seedExtensions'
import { isSupportItem, itemFitsStyle } from '../data/boundItemSelection'
import { canRecommendItem, type ItemRecommendationState } from './itemConstraints'
import { cnRate } from '../data/cnPriorCalibration'

export const isDerivedBuildPath = (path: Pick<HeroBuildPath, 'id'>): boolean =>
  path.id.endsWith('-derived')
export function effectiveBuildPathStyle(
  bundle: SeedBundle,
  path: HeroBuildPath
): EffectiveBuildStyle {
  return path.coreItems.filter((id) => isSupportItem(bundle.items[id])).length >= 2
    ? 'SUPPORT'
    : path.style
}
export function preferredStylePaths(
  bundle: SeedBundle,
  heroId: string,
  style: EffectiveBuildStyle
): HeroBuildPath[] {
  const paths = (bundle.heroBuildPaths?.[heroId] ?? []).filter(
    (path) => effectiveBuildPathStyle(bundle, path) === style
  )
  const real = paths.filter((path) => !isDerivedBuildPath(path))
  return (real.length ? real : paths).slice().sort((a, b) => b.games - a.games)
}
export function hasConfidentHeroItem(bundle: SeedBundle, heroId: string, itemId: string): boolean {
  const row = bundle.heroItems[heroId]?.find((row) => row[0] === itemId)
  return Boolean(
    row &&
    row[1] > 0 &&
    (row[1] >= 300 || row[1] >= (bundle.heroes[heroId]?.games ?? Infinity) * 0.04)
  )
}

export function selectPrimaryBuildPath(
  bundle: SeedBundle,
  hero: { id: string },
  style: EffectiveBuildStyle
) {
  const state = { myHeroId: hero.id, currentItemIds: [], pickedAugmentIds: [] }
  return preferredStylePaths(bundle, hero.id, style)
    .filter((path) =>
      path.coreItems.some(
        (id) =>
          bundle.items[id]?.totalGold >= 2000 &&
          itemFitsStyle(bundle, id, style) &&
          canRecommendItem(bundle, state, id)
      )
    )
    .sort((a, b) => b.games - a.games)[0]
}

export function buildLegalItemPool(
  bundle: SeedBundle,
  state: ItemRecommendationState,
  style: EffectiveBuildStyle,
  requiredItemIds: readonly string[] = [],
  contextualItemIds: readonly string[] = []
): string[] {
  const heroId = state.myHeroId
  const observed = heroId
    ? [
        ...(bundle.heroItems[heroId] ?? []).map((row) => row[0]),
        ...(bundle.heroBuildPaths?.[heroId] ?? []).flatMap((path) => [
          ...path.coreItems,
          ...path.laterItems.map((row) => row.itemId)
        ])
      ]
    : []
  const shop = Object.values(bundle.items)
    .filter(
      (item) =>
        item.totalGold >= 2000 &&
        !item.types.includes('Boots') &&
        itemFitsStyle(bundle, item.id, style, true)
    )
    .map((item) => item.id)
  const candidates = [...new Set([...requiredItemIds, ...contextualItemIds, ...observed, ...shop])]
  return candidates.filter(
    (id) =>
      canRecommendItem(bundle, state, id) &&
      (requiredItemIds.includes(id) ||
        contextualItemIds.includes(id) ||
        (heroId && hasConfidentHeroItem(bundle, heroId, id)) ||
        itemFitsStyle(bundle, id, style, true))
  )
}

/** Shared ranking for independent hero-item observations, not a joint build win rate. */
export function heroItemScore(bundle: SeedBundle, heroId: string, itemId: string): number {
  const hero = bundle.heroes[heroId]
  const prior = hero?.smoothedWinRate ?? 0.5
  const heroGames = hero?.games ?? 0
  const sample = bundle.heroItems[heroId]?.find((row) => row[0] === itemId)
  const core = !sample
    ? [...(bundle.coreBuilds[heroId] ?? [])]
        .filter((row) => row.items.includes(itemId))
        .sort((a, b) => b.games - a.games)[0]
    : undefined
  const games = sample?.[1] ?? core?.games ?? 0
  const wins = sample?.[2] ?? (core ? core.games * core.winRate : 0)
  // Shrink ultra-low-pick-share (<1.5%) "win-more / 5th-slot" items gently toward champion baseline.
  const share = heroGames > 0 ? games / heroGames : 1
  const lowSharePrior =
    heroGames >= 50000 && games > 0 && share < 0.015
      ? Math.min(600, Math.round(heroGames * 0.015 * (1 - share / 0.015) * 0.08))
      : 0
  return (
    cnRate(
      bundle,
      `item:${heroId}:${itemId}`,
      smoothWinRate(wins, games, prior, 200 + lowSharePrior)
    ) + Math.min(0.015, Math.log10(Math.max(10, games)) * 0.004)
  )
}

export function rankHeroStyleItems(
  bundle: SeedBundle,
  heroId: string,
  style: EffectiveBuildStyle
): string[] {
  const primary = selectPrimaryBuildPath(bundle, { id: heroId }, style)
  const paths = preferredStylePaths(bundle, heroId, style)
  const core = [...(primary?.coreItems ?? []), ...paths.flatMap((path) => path.coreItems)]
  const observed = (bundle.heroItems[heroId] ?? [])
    .map((row) => row[0])
    .sort((a, b) => heroItemScore(bundle, heroId, b) - heroItemScore(bundle, heroId, a))
  const candidates = [...new Set([...core, ...observed])]
  const state = { myHeroId: heroId, currentItemIds: [], pickedAugmentIds: [] }
  const eligible = (allowGeneralAd: boolean) =>
    candidates.filter(
      (id) =>
        bundle.items[id]?.totalGold >= 2000 &&
        itemFitsStyle(bundle, id, style, allowGeneralAd) &&
        canRecommendItem(bundle, state, id)
    )
  const result: string[] = []
  const append = (ids: string[]): void => {
    for (const id of ids) {
      if (result.length >= 5) break
      if (!result.includes(id) && canRecommendItem(bundle, state, id, result)) result.push(id)
    }
  }
  append(eligible(false))
  if (style === 'AD_CRIT' && result.length < 3) append(eligible(true))
  return result
}
