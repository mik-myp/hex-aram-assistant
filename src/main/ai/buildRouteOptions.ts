import type { HeroDetailGuide, HeroMeta, SeedBundle } from '@shared/types'
import type { ArchetypeOption } from '@shared/tacticalTypes'
import { availableBuildStyles, routeId, routeItems, ROUTE_LABELS } from './buildProfiles'
import { canRecommendItem } from './itemConstraints'
import { effectiveBuildPathStyle, isDerivedBuildPath } from './heroItemPool'

export function buildRouteOptions(bundle: SeedBundle, hero?: HeroMeta, guide?: HeroDetailGuide | null): ArchetypeOption[] {
  if (!hero) return []
  const state = { myHeroId: hero.id, currentItemIds: [], pickedAugmentIds: [] }
  const legal = (id: string, planned: string[] = []) => bundle.items[id]?.totalGold >= 2000 &&
    !bundle.items[id].types.includes('Boots') && canRecommendItem(bundle, state, id, planned)
  const paths = bundle.heroBuildPaths?.[hero.id] ?? []
  const styles = availableBuildStyles(hero, bundle).filter(style => paths.some(path => effectiveBuildPathStyle(bundle, path) === style &&
    path.games > 0 && path.coreItems.some(id => legal(id))))
  const options = styles.map(style => ({ id: routeId(hero.id, style), title: ROUTE_LABELS[style], badge: '实测构建方向',
    isRealPath: paths.some(path => !isDerivedBuildPath(path) && effectiveBuildPathStyle(bundle, path) === style &&
      path.games > 0 && path.coreItems.some(id => legal(id))),
    itemPivotTip: '切换后续装备、鞋子与铁砧方向；海克斯评分保持独立，套装不代表联合胜率' }))
  if (styles.length === 1) {
    const base = routeItems(styles[0], hero, bundle).slice(0, 3).sort().join(',')
    const signatures = new Set([base])
    for (const card of guide?.archetypes ?? []) {
      const path = paths.find(path => path.id === card.buildPathId && path.games >= 500)
      const signature = card.recommendedItems.slice(0, 3).sort().join(',')
      const core = card.recommendedItems.slice(0, 3)
      if (!path || core.length < 3 || signatures.has(signature) || !core.every((id, index) =>
        path.coreItems.includes(id) && legal(id, core.slice(0, index)))) continue
      signatures.add(signature)
      options.push({ id: card.id, title: card.title, badge: card.badge, itemPivotTip: card.itemPivotTip,
        isRealPath: !isDerivedBuildPath(path) })
    }
  }
  return options
}
