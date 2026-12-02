import type { GameLiveState, SeedBundle } from '@shared/types'
import type { ItemConstraint } from '@shared/seedExtensions'
import { augmentEffect } from './augmentItemRules'

const EVOLUTIONS: Record<string, string[]> = { '1001': ['3005', '3047', '3008', '3006', '3009', '3010', '3020', '3111', '3117', '3158'], '3004': ['3042'], '3003': ['3040'], '3119': ['3121'], '3006': ['3172'] }
const GROUPS: Record<string, string[]> = {
  lastwhisper: ['3035', '3036', '3033', '6694', '3302', '447118'],
  voidpen: ['3135', '3137'], sheen: ['3078', '3100', '6662'], hydra: ['3074', '3748', '6698']
}
export function itemConstraint(bundle: SeedBundle, id: string): ItemConstraint {
  const item = bundle.items[id]
  return bundle.itemConstraints?.[id] ?? {
    purchasable: Boolean(item && item.totalGold > 0), acquisition: 'shop',
    evolvesInto: EVOLUTIONS[id],
    exclusiveGroups: Object.entries(GROUPS).filter(([, ids]) => ids.includes(id)).map(([key]) => key),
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
export function canRecommendItem(bundle: SeedBundle, state: GameLiveState, id: string, planned: readonly string[] = []): boolean {
  if (!bundle.items[id]) return false
  const rule = itemConstraint(bundle, id)
  if (!rule.purchasable || rule.acquisition && rule.acquisition !== 'shop') return false
  const effects = state.pickedAugmentIds.map(aid => augmentEffect(bundle, aid))
  if (effects.some(effect => effect.laterFreeItems?.includes(id))) return false
  const range = state.liveStats?.stats.attackRange ?? (effects.some(e => e.rangeChange === 'melee') ? 125 :
    state.myHeroId ? bundle.heroCombatProfiles?.[state.myHeroId]?.attackRange : undefined)
  if (rule.rangeReq && range !== undefined && (rule.rangeReq === 'ranged') !== (range >= 300)) return false
  const allowed = new Set(effects.flatMap(effect => effect.allowsExclusiveGroups ?? []))
  return ![...state.currentItemIds, ...planned].some(other => other !== id && !ownsItemOrEvolution(bundle, [other], id) &&
    rule.exclusiveGroups?.some(group => !allowed.has(group) && itemConstraint(bundle, other).exclusiveGroups?.includes(group)))
}
export function completedItemIds(bundle: SeedBundle, ids: readonly string[]): string[] {
  return ids.filter(id => bundle.items[id]?.totalGold >= 2000 && !bundle.items[id].types.includes('Boots'))
}
