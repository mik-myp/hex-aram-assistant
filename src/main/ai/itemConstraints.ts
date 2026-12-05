import { MANALESS_HERO_IDS } from './heroResources'
import type { GameLiveState, SeedBundle } from '@shared/types'
import type { ItemConstraint } from '@shared/seedExtensions'
import { augmentEffect } from './augmentItemRules'

const EVOLUTIONS: Record<string, string[]> = { '1001': ['3005', '3047', '3008', '3006', '3009', '3010', '3020', '3111', '3117', '3158'], '3004': ['3042'], '3003': ['3040'], '3119': ['3121'], '3006': ['3172'] }
const GROUPS: Record<string, string[]> = {
  lastwhisper: ['3035', '3036', '3033', '6694', '3302', '3071', '447118'],
  voidpen: ['3135', '3137', '8010'], lifeline: ['3156', '3053', '6673', '3040', '3003'],
  sheen: ['3078', '3100', '6662'], hydra: ['3074', '3748', '6698']
}
export type ItemRecommendationState = Pick<GameLiveState, 'myHeroId' | 'currentItemIds' | 'pickedAugmentIds' | 'liveStats'>

export function itemConstraint(bundle: SeedBundle, id: string): ItemConstraint {
  const item = bundle.items[id]
  const stored = bundle.itemConstraints?.[id]
  return {
    purchasable: Boolean(item && item.totalGold > 0), acquisition: 'shop',
    evolvesInto: EVOLUTIONS[id],
    hasCrit: item?.types.includes('CriticalStrike'), hasOnHit: item?.types.includes('OnHit'),
    ...stored,
    // Cached v0.8.0 constraints must not bypass newly completed deterministic rules.
    ...(['994403', '223069'].includes(id) ? { purchasable: false, acquisition: 'quest' as const } : {}),
    exclusiveGroups: [...new Set([...(stored?.exclusiveGroups ?? []),
      ...Object.entries(GROUPS).filter(([, ids]) => ids.includes(id)).map(([key]) => key)])],
    ...(id === '3085' ? { rangeReq: 'ranged' as const } : {})
  }
}
/** Recognize upgrades transitively; components in an ordinary recipe do not imply ownership. */
export function ownsItemOrEvolution(bundle: SeedBundle, owned: readonly string[], id: string, visited = new Set<string>()): boolean {
  if (owned.includes(id)) return true
  if (visited.has(id)) return false
  visited.add(id)
  return (itemConstraint(bundle, id).evolvesInto ?? []).some(next => ownsItemOrEvolution(bundle, owned, next, visited))
}
export function canRecommendItem(bundle: SeedBundle, state: ItemRecommendationState, id: string, planned: readonly string[] = []): boolean {
  if (!bundle.items[id]) return false
  const rule = itemConstraint(bundle, id)
  if (state.myHeroId && MANALESS_HERO_IDS.has(state.myHeroId) &&
      (bundle.items[id].types.includes('Mana') || ['3003', '3040', '3004', '3042', '6657', '3110', '3119', '3121', '2503', '6655'].includes(id))) return false
  if (!rule.purchasable || rule.acquisition && rule.acquisition !== 'shop') return false
  const effects = state.pickedAugmentIds.map(aid => augmentEffect(bundle, aid))
  if (effects.some(effect => effect.laterFreeItems?.includes(id))) return false
  const range = effects.some(e => e.rangeChange === 'melee') ? 125 : state.liveStats?.stats.attackRange ??
    (state.myHeroId ? bundle.heroCombatProfiles?.[state.myHeroId]?.attackRange : undefined)
  if (rule.rangeReq && (range === undefined || (rule.rangeReq === 'ranged') !== (range >= 300))) return false
  const allowed = new Set(effects.flatMap(effect => effect.allowsExclusiveGroups ?? []))
  const conflicts = (other: string) => other !== id && rule.exclusiveGroups?.some(group =>
    !allowed.has(group) && itemConstraint(bundle, other).exclusiveGroups?.includes(group))
  // Owned evolutions may be displayed as satisfied; planned items must never coexist in a unique group.
  return !state.currentItemIds.some(other => !ownsItemOrEvolution(bundle, [other], id) && conflicts(other)) &&
    !planned.some(other => conflicts(other) || other !== id &&
      (ownsItemOrEvolution(bundle, [other], id) || ownsItemOrEvolution(bundle, [id], other)))
}
export function completedItemIds(bundle: SeedBundle, ids: readonly string[]): string[] {
  return ids.filter(id => bundle.items[id]?.totalGold >= 2000 && !bundle.items[id].types.includes('Boots'))
}
