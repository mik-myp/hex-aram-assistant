import type { HeroDetailGuide, HeroMeta, SeedBundle } from '@shared/types'
import type { ArchetypeOption } from '@shared/tacticalTypes'
import { availableBuildStyles, routeId, routeItems, ROUTE_LABELS } from './buildProfiles'
import { canRecommendItem } from './itemConstraints'
import { effectiveBuildPathStyle, isDerivedBuildPath } from './heroItemPool'

export function buildRouteOptions(
  bundle: SeedBundle,
  hero?: HeroMeta,
  guide?: HeroDetailGuide | null
): ArchetypeOption[] {
  if (!hero) return []
  const state = { myHeroId: hero.id, currentItemIds: [], pickedAugmentIds: [] }
  const legal = (id: string, planned: string[] = []) =>
    bundle.items[id]?.totalGold >= 2000 &&
    !bundle.items[id].types.includes('Boots') &&
    canRecommendItem(bundle, state, id, planned)
  const paths = bundle.heroBuildPaths?.[hero.id] ?? []
  const styles = availableBuildStyles(hero, bundle).filter((style) =>
    paths.some(
      (path) =>
        effectiveBuildPathStyle(bundle, path) === style &&
        path.games > 0 &&
        path.coreItems.some((id) => legal(id))
    )
  )
  const realPaths = paths.filter(
    (path) =>
      !isDerivedBuildPath(path) &&
      path.games > 0 &&
      path.coreItems.length >= 3 &&
      path.coreItems.every((id, index) => legal(id, path.coreItems.slice(0, index)))
  )
  const realStyles = styles.filter((style) =>
    realPaths.some((path) => effectiveBuildPathStyle(bundle, path) === style)
  )
  const options: ArchetypeOption[] = styles.map((style) => {
    const isRealPath = realStyles.includes(style)
    return {
      id: routeId(hero.id, style),
      title: ROUTE_LABELS[style],
      badge: isRealPath ? '实测构建方向' : '机制备选方向',
      isRealPath,
      itemPivotTip: '切换后续装备、鞋子与铁砧方向；海克斯评分保持独立，套装不代表联合胜率'
    }
  })
  if (realStyles.length === 1) {
    const base = routeItems(realStyles[0], hero, bundle).slice(0, 3).sort().join(',')
    const signatures = new Set([base])
    for (const card of guide?.archetypes ?? []) {
      const path = realPaths.find(
        (path) =>
          path.id === card.buildPathId &&
          path.games >= 500 &&
          effectiveBuildPathStyle(bundle, path) === realStyles[0]
      )
      const signature = card.recommendedItems.slice(0, 3).sort().join(',')
      const core = card.recommendedItems.slice(0, 3)
      if (
        !path ||
        core.length < 3 ||
        signatures.has(signature) ||
        !core.every((id, index) => path.coreItems.includes(id) && legal(id, core.slice(0, index)))
      )
        continue
      signatures.add(signature)
      options.push({
        id: card.id,
        title: card.title,
        badge: card.badge,
        itemPivotTip: card.itemPivotTip,
        isRealPath: true
      })
    }
    // Cards may collapse identical item recommendations. Keep other measured cores selectable.
    for (const path of [...realPaths].sort((a, b) => b.games - a.games)) {
      const signature = path.coreItems.slice(0, 3).sort().join(',')
      if (path.games < 500 || signatures.has(signature)) continue
      signatures.add(signature)
      options.push({
        id: path.id,
        title: `${ROUTE_LABELS[realStyles[0]]} · ${path.coreItems
          .slice(0, 3)
          .map((id) => bundle.items[id].name)
          .join('／')}`,
        badge: '实测核心变体',
        isRealPath: true,
        itemPivotTip: '真实三件核心样本；后续装备为独立参考，未验证完整套装联合胜率'
      })
    }
  }
  return options
}
