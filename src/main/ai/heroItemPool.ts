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
  const heroRoles = heroId ? (bundle.heroes[heroId]?.roles ?? []) : []
  const isTankOrBruiserHero =
    style === 'TANK' ||
    heroRoles.includes('tank') ||
    (heroRoles.includes('fighter') &&
      !heroRoles.includes('mage') &&
      !heroRoles.includes('assassin'))
  const isPureTankItem = (id: string): boolean =>
    itemFitsStyle(bundle, id, 'TANK') &&
    !itemFitsStyle(bundle, id, style, true) &&
    [
      '3084',
      '2502',
      '2504',
      '3065',
      '6665',
      '3075',
      '3143',
      '3068',
      '6664',
      '3083',
      '4401'
    ].includes(id)
  return candidates.filter((id) => {
    if (!canRecommendItem(bundle, state, id)) return false
    if (requiredItemIds.includes(id) || contextualItemIds.includes(id)) return true
    if (itemFitsStyle(bundle, id, style, true)) return true
    // Never leak pure tank items (e.g. Heartsteel / Unending Despair) into AP mages,
    // ADCs, supports, or assassins via tiny-share raw heroItems rows, while still admitting
    // genuinely core defensive items (e.g. Spirit Visage 3065 on Sylas at >=5% pick share).
    if (!isTankOrBruiserHero && isPureTankItem(id)) {
      if (!heroId) return false
      const row = bundle.heroItems[heroId]?.find((entry) => entry[0] === id)
      const heroGames = bundle.heroes[heroId]?.games ?? 0
      return Boolean(row && row[1] >= 300 && (heroGames < 20_000 || row[1] >= heroGames * 0.05))
    }
    // Under stat-conversion augments (ADAPt / ESCAPADe), the hero's historical heroItems table
    // reflects their pre-conversion damage type — never leak opposite-stat legacy items across it.
    const statConverted = state.pickedAugmentIds.some((aid) =>
      /物理转魔法|魔法转物理/.test(bundle.augments[aid]?.name ?? '')
    )
    if (statConverted) {
      const constraint = bundle.itemConstraints?.[id]
      const pureAdOnly = (constraint?.ad ?? 0) > 0 && (constraint?.ap ?? 0) === 0
      const pureApOnly = (constraint?.ap ?? 0) > 0 && (constraint?.ad ?? 0) === 0
      if (style === 'AP' && pureAdOnly && id !== '3087') return false
      if (style.startsWith('AD_') && pureApOnly) return false
    }
    return Boolean(heroId && hasConfidentHeroItem(bundle, heroId, id))
  })
}

const TEAR_BASE_ITEM_IDS = new Set(['3003', '3004', '3119', '2526'])

/** Shared ranking for independent hero-item observations, not a joint build win rate. */
export function heroItemScore(bundle: SeedBundle, heroId: string, itemId: string): number {
  const hero = bundle.heroes[heroId]
  const prior = hero?.smoothedWinRate ?? 0.5
  const heroGames = hero?.games ?? 0
  const sample = bundle.heroItems[heroId]?.find((row) => row[0] === itemId)
  const matchingCores = (bundle.coreBuilds[heroId] ?? []).filter((row) =>
    row.items.includes(itemId)
  )
  const core = !sample ? [...matchingCores].sort((a, b) => b.games - a.games)[0] : undefined
  let games = sample?.[1] ?? core?.games ?? 0
  let wins = sample?.[2] ?? (core ? core.games * core.winRate : 0)
  // Upstream hero_items only records unstacked Tear items (3003/3004/3119/2526) from short/losing
  // games while coreBuilds folds evolved Tear completions (3040/3042/3121/2530) back into the base
  // ID. Recover the true full-game win rate from coreBuilds when survival bias is evident.
  let tearCoreRate: number | undefined
  if (TEAR_BASE_ITEM_IDS.has(itemId) && matchingCores.length > 0) {
    let coreGames = 0
    let coreWins = 0
    for (const row of matchingCores) {
      coreGames += row.games
      coreWins += row.games * row.winRate
    }
    const sampleRate = games > 0 ? smoothWinRate(wins, games, prior, 200) : 0
    const foldedRate = smoothWinRate(coreWins, coreGames, prior, 200)
    if (coreGames >= 500 && foldedRate > sampleRate + 0.03) {
      games = Math.max(games, coreGames)
      wins = coreWins
      tearCoreRate = foldedRate
    }
  }
  // Shrink ultra-low-pick-share (<1.5%) "win-more / 5th-slot" items gently toward champion baseline.
  const share = heroGames > 0 ? games / heroGames : 1
  const lowSharePrior =
    heroGames >= 50000 && games > 0 && share < 0.015
      ? Math.min(600, Math.round(heroGames * 0.015 * (1 - share / 0.015) * 0.08))
      : 0
  const baseRate = tearCoreRate ?? smoothWinRate(wins, games, prior, 200 + lowSharePrior)
  const resolvedRate =
    tearCoreRate !== undefined
      ? Math.max(tearCoreRate, cnRate(bundle, `item:${heroId}:${itemId}`, tearCoreRate))
      : cnRate(bundle, `item:${heroId}:${itemId}`, baseRate)
  return resolvedRate + Math.min(0.015, Math.log10(Math.max(10, games)) * 0.004)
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
