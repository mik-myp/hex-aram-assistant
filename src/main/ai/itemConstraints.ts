import { MANALESS_HERO_IDS } from './heroResources'
import type { GameLiveState, SeedBundle } from '@shared/types'
import type { ItemConstraint } from '@shared/seedExtensions'
import { ITEM_EVOLUTIONS, ITEM_EXCLUSIVE_GROUPS } from '@shared/seedMechanics'
import { augmentEffect } from './augmentItemRules'

export type ItemRecommendationState = Pick<
  GameLiveState,
  'myHeroId' | 'currentItemIds' | 'pickedAugmentIds' | 'liveStats'
>

export const BOOTLESS_HERO_IDS = new Set(['69'])
export const ANTI_HEAL_COMPONENT_IDS = new Set(['3123', '3916', '3076'])

/**
 * Ornn Masterwork (70xx) upgrade IDs mapped back to their base completed item IDs so
 * ownership, unique-group exclusivity, and build-plan slots stay accurate when Ornn upgrades gear.
 */
export const ORNN_MASTERWORK_BASE_MAP: Readonly<Record<string, string>> = {
  '7000': '6693',
  '7001': '2065',
  '7002': '6691',
  '7003': '3068',
  '7004': '3001',
  '7005': '6662',
  '7006': '6671',
  '7007': '6672',
  '7008': '6673',
  '7009': '6653',
  '7010': '6655',
  '7011': '6656',
  '7012': '3152',
  '7013': '4633',
  '7014': '4636',
  '7015': '6630',
  '7016': '6631',
  '7017': '6632',
  '7018': '3078',
  '7019': '3190',
  '7020': '2065',
  '7021': '6617',
  '7022': '4644',
  '7023': '3001',
  '7024': '6692',
  '7025': '3084',
  '7026': '6665',
  '7027': '6657',
  '7028': '3031',
  '7029': '3089',
  '7030': '3124',
  '7031': '3142',
  '7032': '6675',
  '7033': '6620',
  '7034': '3118',
  '7035': '3074',
  '7036': '3748',
  '7037': '3153',
  '7038': '6610',
  '7039': '3157',
  '7040': '2502',
  '7041': '2503',
  '7042': '3083',
  '7043': '3065',
  '7044': '6676',
  '7045': '3107',
  '7046': '3032',
  '7047': '4645',
  '7048': '6333',
  '7049': '3071',
  '7050': '3085'
}

export function isBootlessHero(heroId: string | null | undefined): boolean {
  return Boolean(heroId && BOOTLESS_HERO_IDS.has(heroId))
}

export function resolveBaseItemId(id: string): string {
  return ORNN_MASTERWORK_BASE_MAP[id] ?? id
}

export function isOrnnMasterworkId(id: string): boolean {
  const num = Number(id)
  return (
    Boolean(ORNN_MASTERWORK_BASE_MAP[id]) ||
    (Number.isSafeInteger(num) && num >= 7000 && num < 7100)
  )
}

export const ULTIMATE_DEPENDENT_ITEM_IDS = new Set(['6696', '3118', '3073', '2512', '3050'])
const ULTIMATE_DEPENDENT_ITEM_RE =
  /(?<!非)终极技能急速|施放你的终极技能|终极技能对一个英雄造成伤害|终极技能总冷却时间|返还.*终极技能/
const QUEST_CONSUMED_BASES: Readonly<Record<string, readonly string[]>> = {
  '228002': ['3089', '3157', '2420'],
  '223069': ['3068', '6664', '6660'],
  '226668': ['3077', '3074', '3748', '6631', '6698']
}
const DROWNED_GIFT_BLOCKED_ITEM_IDS = new Set(['3083', '3084'])

/**
 * Non-ARAM / Arena / SR-only / quest-only items that must never enter ARAM shop recommendations
 * even if present in an offline or LCU-healed item dictionary (e.g. 4015 困惑, 443064 飞升护符,
 * 3026 守护天使, 2520 破垒者, 6697 SR 狂妄, 22xxxx/32xxxx/44xxxx/66xxxx/99xxxx mode items).
 */
const NON_ARAM_SHOP_ITEM_IDS = new Set([
  '2520',
  '3026',
  '4015',
  '6697',
  '223069',
  '226668',
  '228002',
  '443064',
  '447118',
  '663064',
  '994403'
])

function isNonAramShopItemId(id: string): boolean {
  if (NON_ARAM_SHOP_ITEM_IDS.has(id)) return true
  const numId = Number(id)
  // ARAM Mayhem shop items live in standard 4-digit IDs and 12xxxx (123430/124011/126697);
  // 200000+ entries are Arena prismatic/quest/Swarm/Brawl mode copies that are not ARAM shop buys.
  return Number.isSafeInteger(numId) && numId >= 200_000
}

export function isBackToBasicsPicked(
  bundle: SeedBundle,
  pickedAugmentIds: readonly string[]
): boolean {
  return pickedAugmentIds.some(
    (aid) => aid === '1004' || Boolean(bundle.augments[aid]?.name.includes('回归基本功'))
  )
}

export function isBootQuestAugmentPicked(
  bundle: SeedBundle,
  pickedAugmentIds: readonly string[]
): boolean {
  return pickedAugmentIds.some(
    (aid) => aid === '1343' || Boolean(bundle.augments[aid]?.name.includes('王中王，靴中靴'))
  )
}

export function isPureSpellbladePicked(
  bundle: SeedBundle,
  pickedAugmentIds: readonly string[]
): boolean {
  return pickedAugmentIds.some(
    (aid) => aid === '2018' || /纯粹主义者\s*[-－]\s*术师/.test(bundle.augments[aid]?.name ?? '')
  )
}

export function isBigSpenderPicked(
  bundle: SeedBundle,
  pickedAugmentIds: readonly string[]
): boolean {
  return pickedAugmentIds.some((aid) => aid === '3018' || bundle.augments[aid]?.name === '大腕')
}

export function isDrownedGiftPicked(
  bundle: SeedBundle,
  pickedAugmentIds: readonly string[]
): boolean {
  return pickedAugmentIds.some(
    (aid) => aid === '3063' || bundle.augments[aid]?.name === '溺水之赠礼'
  )
}

export function isUltimateDependentItem(bundle: SeedBundle, id: string): boolean {
  if (id === '226668') return false
  if (ULTIMATE_DEPENDENT_ITEM_IDS.has(id)) return true
  const item = bundle.items[id]
  if (!item) return false
  return ULTIMATE_DEPENDENT_ITEM_RE.test(`${item.brief ?? ''} ${item.fullDesc ?? ''}`)
}

const STATIC_EXCLUSIVE_GROUPS_BY_ITEM = new Map<string, readonly string[]>()
for (const [group, ids] of Object.entries(ITEM_EXCLUSIVE_GROUPS)) {
  for (const itemId of ids) {
    const prev = STATIC_EXCLUSIVE_GROUPS_BY_ITEM.get(itemId)
    STATIC_EXCLUSIVE_GROUPS_BY_ITEM.set(itemId, prev ? [...prev, group] : [group])
  }
}

interface CachedConstraintRecord {
  itemRef: SeedBundle['items'][string] | undefined
  storedRef: ItemConstraint | undefined
  evolvesIntoRef: readonly string[] | undefined
  exclusiveGroupsRef: readonly string[] | undefined
  resolved: ItemConstraint
}

interface ConstraintCacheEntry {
  items: SeedBundle['items']
  constraints: SeedBundle['itemConstraints']
  map: Map<string, CachedConstraintRecord>
}
const constraintCache = new WeakMap<SeedBundle, ConstraintCacheEntry>()

export function itemConstraint(bundle: SeedBundle, id: string): ItemConstraint {
  let entry = constraintCache.get(bundle)
  if (!entry || entry.items !== bundle.items || entry.constraints !== bundle.itemConstraints) {
    entry = { items: bundle.items, constraints: bundle.itemConstraints, map: new Map() }
    constraintCache.set(bundle, entry)
  }
  const item = bundle.items[id]
  const stored = bundle.itemConstraints?.[id]
  const cached = entry.map.get(id)
  if (
    cached &&
    cached.itemRef === item &&
    cached.storedRef === stored &&
    cached.evolvesIntoRef === stored?.evolvesInto &&
    cached.exclusiveGroupsRef === stored?.exclusiveGroups
  ) {
    return cached.resolved
  }
  const staticGroups = STATIC_EXCLUSIVE_GROUPS_BY_ITEM.get(id)
  const exclusiveGroups =
    stored?.exclusiveGroups?.length || staticGroups?.length
      ? [...new Set([...(stored?.exclusiveGroups ?? []), ...(staticGroups ?? [])])]
      : []
  const resolved: ItemConstraint = {
    purchasable: Boolean(item && item.totalGold > 0),
    acquisition: 'shop',
    hasCrit: item?.types.includes('CriticalStrike'),
    hasOnHit: item?.types.includes('OnHit'),
    ...stored,
    // Deterministic guard: Arena / SR-only / quest-only / 200000+ mode items are never ARAM shop buys.
    ...(isNonAramShopItemId(id) ? { purchasable: false, acquisition: 'quest' as const } : {}),
    evolvesInto:
      stored?.evolvesInto || ITEM_EVOLUTIONS[id]
        ? [...new Set([...(stored?.evolvesInto ?? []), ...(ITEM_EVOLUTIONS[id] ?? [])])]
        : undefined,
    exclusiveGroups,
    ...(id === '3085' ? { rangeReq: 'ranged' as const } : {})
  }
  entry.map.set(id, {
    itemRef: item,
    storedRef: stored,
    evolvesIntoRef: stored?.evolvesInto,
    exclusiveGroupsRef: stored?.exclusiveGroups,
    resolved
  })
  return resolved
}
/** Recognize upgrades transitively; components in an ordinary recipe do not imply ownership. */
export function ownsItemOrEvolution(
  bundle: SeedBundle,
  owned: readonly string[],
  id: string,
  visited = new Set<string>()
): boolean {
  const normalizedTarget = resolveBaseItemId(id)
  if (owned.some((ownedId) => ownedId === id || resolveBaseItemId(ownedId) === normalizedTarget)) {
    return true
  }
  if (visited.has(normalizedTarget)) return false
  visited.add(normalizedTarget)
  return (itemConstraint(bundle, normalizedTarget).evolvesInto ?? []).some((next) =>
    ownsItemOrEvolution(bundle, owned, next, visited)
  )
}

interface ReverseEvolutionCacheEntry {
  constraints: SeedBundle['itemConstraints']
  parentsByTarget: Map<string, string[]>
}
const reverseEvolutionCache = new WeakMap<SeedBundle, ReverseEvolutionCacheEntry>()

function evolutionParents(bundle: SeedBundle): Map<string, string[]> {
  const cached = reverseEvolutionCache.get(bundle)
  if (cached && cached.constraints === bundle.itemConstraints) return cached.parentsByTarget
  const parentsByTarget = new Map<string, string[]>()
  const add = (baseId: string, targets: readonly string[] | undefined): void => {
    if (!targets) return
    for (const target of targets) {
      const prev = parentsByTarget.get(target)
      if (!prev) parentsByTarget.set(target, [baseId])
      else if (!prev.includes(baseId)) prev.push(baseId)
    }
  }
  for (const [baseId, targets] of Object.entries(ITEM_EVOLUTIONS)) add(baseId, targets)
  for (const [baseId, rule] of Object.entries(bundle.itemConstraints ?? {}))
    add(baseId, rule.evolvesInto)
  reverseEvolutionCache.set(bundle, { constraints: bundle.itemConstraints, parentsByTarget })
  return parentsByTarget
}

/** Only real recipe/evolution edges can exempt an owned component from a unique group. */
export function isRecipeComponentOf(
  bundle: SeedBundle,
  componentId: string,
  targetId: string
): boolean {
  if (componentId === targetId) return false
  const visited = new Set<string>()
  const parentsByTarget = evolutionParents(bundle)
  const visit = (id: string): boolean => {
    if (visited.has(id)) return false
    visited.add(id)
    const components = bundle.itemRecipes?.[id]?.from ?? []
    if (components.includes(componentId) || components.some(visit)) return true
    const parents = parentsByTarget.get(id)
    if (parents) {
      for (const baseId of parents) {
        if (baseId === componentId || visit(baseId)) return true
      }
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
  if (isBootlessHero(state.myHeroId) && bundle.items[id].types.includes('Boots')) return false
  if (isBackToBasicsPicked(bundle, state.pickedAugmentIds) && isUltimateDependentItem(bundle, id))
    return false
  if (
    isBootQuestAugmentPicked(bundle, state.pickedAugmentIds) &&
    bundle.items[id].types.includes('Boots')
  )
    return false
  // Drowned Gift strips bonus HP into lethality; Warmog passive cannot trigger and Heartsteel loses its HP engine.
  if (isDrownedGiftPicked(bundle, state.pickedAugmentIds) && DROWNED_GIFT_BLOCKED_ITEM_IDS.has(id))
    return false
  if (state.currentItemIds.some((ownedId) => QUEST_CONSUMED_BASES[ownedId]?.includes(id)))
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
  const allowed = new Set(
    effects
      .filter(
        (effect) =>
          !(
            effect.combinesInto &&
            ownsItemOrEvolution(bundle, state.currentItemIds, effect.combinesInto)
          )
      )
      .flatMap((effect) => effect.allowsExclusiveGroups ?? [])
  )
  const conflicts = (other: string) => {
    const resolvedOther = resolveBaseItemId(other)
    return (
      resolvedOther !== id &&
      rule.exclusiveGroups?.some(
        (group) =>
          !allowed.has(group) &&
          itemConstraint(bundle, resolvedOther).exclusiveGroups?.includes(group)
      )
    )
  }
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

export interface AugmentRequiredItemConflict {
  requiredItemId: string
  requiredItemName: string
  ownedItemId: string
  ownedItemName: string
}

export function findAugmentRequiredItemConflict(
  bundle: SeedBundle,
  state: Pick<GameLiveState, 'currentItemIds' | 'pickedAugmentIds'>,
  candidateAugmentId: string
): AugmentRequiredItemConflict | null {
  if (!state.currentItemIds.length) return null
  const effect = augmentEffect(bundle, candidateAugmentId)
  if (effect.combinesInto && ownsItemOrEvolution(bundle, state.currentItemIds, effect.combinesInto))
    return null
  const augName = bundle.augments[candidateAugmentId]?.name ?? ''
  const combinedEffects = [
    ...state.pickedAugmentIds.map((aid) => augmentEffect(bundle, aid)),
    effect
  ]
  const allowed = new Set(
    combinedEffects
      .filter(
        (eff) =>
          !(eff.combinesInto && ownsItemOrEvolution(bundle, state.currentItemIds, eff.combinesInto))
      )
      .flatMap((eff) => eff.allowsExclusiveGroups ?? [])
  )
  const isSatisfied = (reqId: string): boolean =>
    ownsItemOrEvolution(bundle, state.currentItemIds, reqId) ||
    (augName.startsWith('升级：中娅') &&
      reqId === '3157' &&
      state.currentItemIds.includes('228002'))

  const findBlockingOwned = (reqId: string): string | undefined => {
    const reqGroups = itemConstraint(bundle, reqId).exclusiveGroups ?? []
    return state.currentItemIds.find((ownedId) => {
      if (ownedId === reqId) return false
      if (ownsItemOrEvolution(bundle, [ownedId], reqId)) return false
      if (isRecipeComponentOf(bundle, ownedId, reqId)) return false
      if (QUEST_CONSUMED_BASES[ownedId]?.includes(reqId)) return true
      const ownedGroups = itemConstraint(bundle, ownedId).exclusiveGroups ?? []
      return reqGroups.some((group) => !allowed.has(group) && ownedGroups.includes(group))
    })
  }

  for (const reqId of effect.requiredItems ?? []) {
    if (isSatisfied(reqId)) continue
    const ownedId = findBlockingOwned(reqId)
    if (ownedId) {
      return {
        requiredItemId: reqId,
        requiredItemName: bundle.items[reqId]?.name ?? reqId,
        ownedItemId: ownedId,
        ownedItemName: bundle.items[ownedId]?.name ?? ownedId
      }
    }
  }

  const anyOf = effect.anyOfItems ?? []
  if (anyOf.length > 0 && !anyOf.some(isSatisfied)) {
    const blockers = anyOf
      .map((reqId) => ({ reqId, ownedId: findBlockingOwned(reqId) }))
      .filter((row): row is { reqId: string; ownedId: string } => Boolean(row.ownedId))
    if (blockers.length === anyOf.length) {
      const first = blockers[0]
      return {
        requiredItemId: first.reqId,
        requiredItemName: bundle.items[first.reqId]?.name ?? first.reqId,
        ownedItemId: first.ownedId,
        ownedItemName: bundle.items[first.ownedId]?.name ?? first.ownedId
      }
    }
  }

  return null
}
export function completedItemIds(bundle: SeedBundle, ids: readonly string[]): string[] {
  const result: string[] = []
  for (const rawId of ids) {
    const baseId = resolveBaseItemId(rawId)
    const item = bundle.items[baseId]
    if (item && item.totalGold >= 2000 && !item.types.includes('Boots')) {
      result.push(baseId)
    } else if (isOrnnMasterworkId(rawId)) {
      result.push(rawId)
    }
  }
  return result
}
