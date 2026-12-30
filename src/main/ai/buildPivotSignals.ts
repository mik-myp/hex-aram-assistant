import type {
  BuildRouteDecision,
  EffectiveBuildStyle,
  GameLiveState,
  HeroMeta,
  SeedBundle
} from '@shared/types'
import { effectiveBuildPathStyle, isDerivedBuildPath } from './heroItemPool'
import { completedItemIds } from './itemConstraints'
import { itemFitsStyle } from '../data/boundItemSelection'
import { availableBuildStyles, routeId, ROUTE_LABELS, supportsApRoute } from './buildProfiles'

/** Only observed acquisition order is treated as recency; inventory slots are not timestamps. */
export function suggestBuildPivot(
  bundle: SeedBundle,
  state: GameLiveState,
  hero: HeroMeta,
  style: EffectiveBuildStyle,
  strongAp: boolean
): BuildRouteDecision['pivotSuggestion'] {
  const order = state.itemAcquisitionOrder ?? []
  const latest = completedItemIds(bundle, order).at(-1)
  const styles = availableBuildStyles(hero, bundle)
  const dualScaling = state.pickedAugmentIds.some((id) => bundle.augments[id]?.name === '物法皆修')
  const lastComponents = order.filter((id) => ['1058', '1026', '1043'].includes(id)).slice(-2)
  let target =
    strongAp && supportsApRoute(hero, bundle)
      ? ('AP' as const)
      : (undefined as EffectiveBuildStyle | undefined)
  if (!target && latest && !itemFitsStyle(bundle, latest, style, true)) {
    target = styles.find(
      (candidate) => candidate !== style && itemFitsStyle(bundle, latest, candidate)
    )
  }
  if (!target && lastComponents.length === 2) {
    if (
      lastComponents.every((id) => ['1058', '1026'].includes(id)) &&
      supportsApRoute(hero, bundle)
    )
      target = 'AP'
    else if (
      lastComponents.every((id) => id === '1043') &&
      style !== 'AP' &&
      styles.includes('AD_ONHIT')
    )
      target = 'AD_ONHIT'
  }
  // Duality scales both damage types; offer a real alternate path instead of inventing a mandatory conversion.
  if (!target && dualScaling) {
    target =
      style.startsWith('AD_') && supportsApRoute(hero, bundle)
        ? 'AP'
        : style === 'AP'
          ? (bundle.heroBuildPaths?.[hero.id] ?? [])
              .filter((path) => !isDerivedBuildPath(path))
              .map((path) => ({ ...path, style: effectiveBuildPathStyle(bundle, path) }))
              .filter((path) => path.style.startsWith('AD_') && path.games >= 500)
              .sort((a, b) => b.games - a.games)[0]?.style
          : undefined
  }
  if (!target || target === style) return undefined
  return {
    targetStyle: target,
    routeId: routeId(hero.id, target),
    title: `切后续 ${ROUTE_LABELS[target]} 出装`,
    reason: strongAp
      ? '已选强 AP 核心且英雄存在法术路线；保留已有成装，仅调整后续空位'
      : dualScaling
        ? '物法皆修支持物法循环，可选择英雄真实副路线；保留已有成装，仅调整后续空位'
        : '近期观测到另一方向的装备投入；可确认转型，保留已有成装'
  }
}

export function measuredTeamAlternative(bundle: SeedBundle, heroId: string, damage: 'AP' | 'AD') {
  const paths = (bundle.heroBuildPaths?.[heroId] ?? [])
    .filter((path) => !isDerivedBuildPath(path))
    .map((path) => ({ ...path, style: effectiveBuildPathStyle(bundle, path) }))
  const total = paths.reduce((sum, path) => sum + path.games, 0)
  return paths
    .filter(
      (path) =>
        path.games >= 500 &&
        (damage === 'AP' ? path.style === 'AP' : path.style.startsWith('AD_')) &&
        paths.filter((row) => row.style === path.style).reduce((sum, row) => sum + row.games, 0) >=
          total * 0.2
    )
    .sort((a, b) => b.games - a.games)[0]
}
