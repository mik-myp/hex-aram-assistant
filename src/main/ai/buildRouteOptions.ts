import type { HeroDetailGuide, HeroMeta, SeedBundle } from '@shared/types'
import type { ArchetypeOption } from '@shared/tacticalTypes'
import { shortItemLabel, STYLE_ARCHETYPE_META } from '../data/archetypeBuilder'
import { availableBuildStyles, routeId, routeItems } from './buildProfiles'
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
  const cardByStyle = new Map(
    (guide?.archetypes ?? []).filter((c) => c.style).map((c) => [c.style!, c] as const)
  )
  const options: ArchetypeOption[] = styles.map((style) => {
    const isRealPath = realStyles.includes(style)
    const matchedCard = cardByStyle.get(style)
    const shortLabel =
      realStyles.length >= 2 && matchedCard?.shortTitle
        ? matchedCard.shortTitle
        : STYLE_ARCHETYPE_META[style].shortTitle
    return {
      id: routeId(hero.id, style),
      title: shortLabel,
      badge: isRealPath ? '实测构建方向' : '机制备选方向',
      isRealPath,
      itemPivotTip:
        matchedCard?.itemPivotTip ??
        '切换后续装备、鞋子与铁砧方向；海克斯评分保持独立，套装不代表联合胜率'
    }
  })

  if (realStyles.length === 1) {
    const base = routeItems(realStyles[0], hero, bundle).slice(0, 3).sort().join(',')
    const signatures = new Set([base])
    for (const card of guide?.archetypes ?? []) {
      const path = realPaths.find(
        (p) =>
          p.id === card.buildPathId &&
          p.games >= 500 &&
          effectiveBuildPathStyle(bundle, p) === realStyles[0]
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
        title: card.shortTitle ?? card.title,
        badge: '实测核心变体',
        itemPivotTip: card.itemPivotTip,
        isRealPath: true
      })
    }
    // Keep other measured cores selectable with compact, non-truncated labels.
    const primaryItems = routeItems(realStyles[0], hero, bundle).slice(0, 3)
    for (const path of [...realPaths].sort((a, b) => b.games - a.games)) {
      const signature = path.coreItems.slice(0, 3).sort().join(',')
      if (path.games < 500 || signatures.has(signature)) continue
      signatures.add(signature)
      const diffId = path.coreItems.find((id) => !primaryItems.includes(id)) ?? path.coreItems[0]
      const diffName = shortItemLabel(bundle.items[diffId]?.name ?? '')
      options.push({
        id: path.id,
        title: diffName ? `${diffName}变阵` : STYLE_ARCHETYPE_META[realStyles[0]].shortTitle,
        badge: '实测核心变体',
        isRealPath: true,
        itemPivotTip: `实测核心：${path.coreItems.map((id) => bundle.items[id]?.name ?? id).join(' → ')}；后续装备按局势动态调整`
      })
    }
  }
  return options
}
