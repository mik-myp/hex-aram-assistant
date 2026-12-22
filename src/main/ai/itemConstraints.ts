import { MANALESS_HERO_IDS } from './heroResources'
import type { GameLiveState, SeedBundle } from '@shared/types'
import type { ItemConstraint } from '@shared/seedExtensions'
import { ITEM_EVOLUTIONS, ITEM_EXCLUSIVE_GROUPS } from '@shared/seedMechanics'
import { augmentEffect } from './augmentItemRules'

export type ItemRecommendationState = Pick<
  GameLiveState,
  'myHeroId' | 'currentItemIds' | 'pickedAugmentIds' | 'liveStats'
>

export const ULTIMATE_DEPENDENT_ITEM_IDS = new Set(['6696', '3118', '3073', '2512', '3050'])
const ULTIMATE_DEPENDENT_ITEM_RE =
  /(?<!非)终极技能急速|施放你的终极技能|终极技能对一个英雄造成伤害|终极技能总冷却时间|返还.*终极技能/

export function isBackToBasicsPicked(
  bundle: SeedBundle,
  pickedAugmentIds: readonly string[]
): boolean {
  return pickedAugmentIds.some(
    (aid) => aid === '1004' || Boolean(bundle.augments[aid]?.name.includes('回归基本功'))
  )
}

export function isUltimateDependentItem(bundle: SeedBundle, id: string): boolean {
  if (id === '226668') return false
  if (ULTIMATE_DEPENDENT_ITEM_IDS.has(id)) return true
  const item = bundle.items[id]
  if (!item) return false
  return ULTIMATE_DEPENDENT_ITEM_RE.test(`${item.brief ?? ''} ${item.fullDesc ?? ''}`)
}

export function itemConstraint(bundle: SeedBundle, id: string): ItemConstraint {
  const item = bundle.items[id]
  const stored = bundle.itemConstraints?.[id]
  return {
    purchasable: Boolean(item && item.totalGold > 0),
    acquisition: 'shop',
    hasCrit: item?.types.includes('CriticalStrike'),
    hasOnHit: item?.types.includes('OnHit'),
    ...stored,
    // Cached v0.8.0 constraints must not bypass newly completed deterministic rules.
    ...(['994403', '223069'].includes(id)
      ? { purchasable: false, acquisition: 'quest' as const }
      : {}),
    evolvesInto:
      stored?.evolvesInto || ITEM_EVOLUTIONS[id]
        ? [...new Set([...(stored?.evolvesInto ?? []), ...(ITEM_EVOLUTIONS[id] ?? [])])]
        : undefined,
    exclusiveGroups: [
      ...new Set([
        ...(stored?.exclusiveGroups ?? []),
        ...Object.entries(ITEM_EXCLUSIVE_GROUPS)
          .filter(([, ids]) => ids.includes(id))
          .map(([key]) => key)
      ])
    ],
    ...(id === '3085' ? { rangeReq: 'ranged' as const } : {})
  }
}
/** Recognize upgrades transitively; components in an ordinary recipe do not imply ownership. */
export function ownsItemOrEvolution(
  bundle: SeedBundle,
  owned: readonly string[],
  id: string,
  visited = new Set<string>()
): boolean {
  if (owned.includes(id)) return true
  if (visited.has(id)) return false
  visited.add(id)
  return (itemConstraint(bundle, id).evolvesInto ?? []).some((next) =>
    ownsItemOrEvolution(bundle, owned, next, visited)
  )
}

/** Only real recipe/evolution edges can exempt an owned component from a unique group. */
export function isRecipeComponentOf(
  bundle: SeedBundle,
  componentId: string,
  targetId: string
): boolean {
  if (componentId === targetId) return false
  const visited = new Set<string>()
  const evolutionBases = new Set([
    ...Object.keys(ITEM_EVOLUTIONS),
    ...Object.keys(bundle.itemConstraints ?? {})
  ])
  const visit = (id: string): boolean => {
    if (visited.has(id)) return false
    visited.add(id)
    const components = bundle.itemRecipes?.[id]?.from ?? []
    if (components.includes(componentId) || components.some(visit)) return true
    for (const baseId of evolutionBases) {
      if (
        itemConstraint(bundle, baseId).evolvesInto?.includes(id) &&
        (baseId === componentId || visit(baseId))
      )
        return true
    }
    return false
  }
  return visit(targetId)
}

export function canRecommendItem(
  bundle: SeedBundle,
  state: ItemRecommendationState,
  id: string,
  planned: readonly string[] = []
): boolean {
  if (!bundle.items[id]) return false
  if (isBackToBasicsPicked(bundle, state.pickedAugmentIds) && isUltimateDependentItem(bundle, id))
    return false
  const rule = itemConstraint(bundle, id)
  if (
    state.myHeroId &&
    MANALESS_HERO_IDS.has(state.myHeroId) &&
    (bundle.items[id].types.includes('Mana') ||
      [
        '3003',
        '3040',
        '3004',
        '3042',
        '6657',
        '3110',
        '3119',
        '3121',
        '2526',
        '2530',
        '2503',
        '6655'
      ].includes(id))
  )
    return false
  if (!rule.purchasable || (rule.acquisition && rule.acquisition !== 'shop')) return false
  const effects = state.pickedAugmentIds.map((aid) => augmentEffect(bundle, aid))
  if (effects.some((effect) => effect.laterFreeItems?.includes(id))) return false
  const range = effects.some((e) => e.rangeChange === 'melee')
    ? 125
    : (state.liveStats?.stats.attackRange ??
      (state.myHeroId ? bundle.heroCombatProfiles?.[state.myHeroId]?.attackRange : undefined))
  if (rule.rangeReq && (range === undefined || (rule.rangeReq === 'ranged') !== range >= 300))
    return false
  const allowed = new Set(effects.flatMap((effect) => effect.allowsExclusiveGroups ?? []))
  const conflicts = (other: string) =>
    other !== id &&
    rule.exclusiveGroups?.some(
      (group) =>
        !allowed.has(group) && itemConstraint(bundle, other).exclusiveGroups?.includes(group)
    )
  // Owned evolutions may be displayed as satisfied; planned items must never coexist in a unique group.
  return (
    !state.currentItemIds.some(
      (other) =>
        conflicts(other) &&
        !ownsItemOrEvolution(bundle, [other], id) &&
        !isRecipeComponentOf(bundle, other, id)
    ) &&
    !planned.some(
      (other) =>
        conflicts(other) ||
        (other !== id &&
          (ownsItemOrEvolution(bundle, [other], id) || ownsItemOrEvolution(bundle, [id], other)))
    )
  )
}
export function completedItemIds(bundle: SeedBundle, ids: readonly string[]): string[] {
  return ids.filter(
    (id) => bundle.items[id]?.totalGold >= 2000 && !bundle.items[id].types.includes('Boots')
  )
}
