import type { AugmentMeta, HeroDetailGuide, ItemMeta, SeedBundle } from './types'
import { smoothWinRate } from './statistics'

export type ItemSlotFilter = 'all' | '1' | '2' | '3' | '4+'
export type ItemStatScope = 'all' | 'exclude-augment' | 'by-augment'
export type ItemAttributeCategory =
  | 'all'
  | 'ad'
  | 'ap'
  | 'crit'
  | 'onhit'
  | 'tank'
  | 'pen-grievous'
  | 'sustain-haste'

export function matchesItemAttributeCategory(
  item: ItemMeta,
  category: ItemAttributeCategory
): boolean {
  if (category === 'all') return true
  const types = new Set(item.types)
  const desc = `${item.brief} ${item.fullDesc}`
  switch (category) {
    case 'ad':
      return types.has('Damage')
    case 'ap':
      return types.has('SpellDamage')
    case 'crit':
      return types.has('CriticalStrike') || /暴击几率|暴击伤害/.test(desc)
    case 'onhit':
      return types.has('AttackSpeed') || types.has('OnHit')
    case 'tank':
      return types.has('Armor') || types.has('SpellBlock') || types.has('Health')
    case 'pen-grievous':
      return (
        types.has('ArmorPenetration') ||
        types.has('MagicPenetration') ||
        /重伤|穿甲|护甲穿透|法术穿透/.test(desc)
      )
    case 'sustain-haste':
      return (
        types.has('AbilityHaste') ||
        types.has('LifeSteal') ||
        types.has('SpellVamp') ||
        types.has('ManaRegen') ||
        /治疗和护盾强度|生命偷取|全能吸血|技能急速/.test(desc)
      )
  }
}

export interface HeroItemAnalyticsRow {
  itemId: string
  slot: Exclude<ItemSlotFilter, 'all'>
  games: number
  winRate: number
  deltaWinRate: number
  lowSample: boolean
  /** Augment IDs that strongly trigger or bind this item for this hero. */
  linkedAugmentIds: string[]
  /** True when the item primarily appears via augment pivot rather than standard core builds. */
  augmentDependentOnly: boolean
  source: 'ordered-core' | 'hero-holdings' | 'augment-bound' | 'augment-rule'
}

export interface HeroItemAnalyticsResult {
  rows: HeroItemAnalyticsRow[]
  /** Augments that have empirical or rule-based item bindings for this hero (for quick selector). */
  selectableAugmentIds: string[]
  /** How many rows were hidden by the active minSampleThreshold. */
  hiddenLowSampleCount: number
}

export interface HeroItemAnalyticsOptions {
  slot: ItemSlotFilter
  scope: ItemStatScope
  augmentId?: string | null
  minSample?: number
  attribute?: ItemAttributeCategory
}

function collectHeroAugmentItemLinks(
  guide: HeroDetailGuide,
  bundle?: Pick<SeedBundle, 'augmentEffects' | 'itemConstraints' | 'items'>
): {
  itemToAugments: Map<string, Set<string>>
  augmentToRuleItems: Map<string, Set<string>>
  coreItemIds: Set<string>
} {
  const itemToAugments = new Map<string, Set<string>>()
  const augmentToRuleItems = new Map<string, Set<string>>()
  const coreItemIds = new Set<string>()

  for (const build of guide.coreBuilds) {
    for (const iid of build.items) coreItemIds.add(iid)
  }

  const addLink = (itemId: string, augmentId: string): void => {
    let set = itemToAugments.get(itemId)
    if (!set) {
      set = new Set<string>()
      itemToAugments.set(itemId, set)
    }
    set.add(augmentId)
  }

  // 1. Empirical augment-bound items (e.g. Destiny weapon / CN overlay bound items)
  for (const pivot of guide.augmentPivotBuilds) {
    for (const item of pivot.items) {
      addLink(item.itemId, pivot.augmentId)
    }
  }
  for (const aug of guide.augments) {
    for (const bound of aug.boundItems ?? []) {
      addLink(bound.itemId, aug.augmentId)
    }
  }

  // 2. Augment mechanics effects (from guide.augmentRuleItems or SeedBundle.augmentEffects)
  if (guide.augmentRuleItems) {
    for (const [augId, related] of Object.entries(guide.augmentRuleItems)) {
      if (!related.length) continue
      const ruleSet = augmentToRuleItems.get(augId) ?? new Set<string>()
      for (const itemId of related) {
        ruleSet.add(itemId)
        addLink(itemId, augId)
      }
      augmentToRuleItems.set(augId, ruleSet)
    }
  } else if (bundle?.augmentEffects) {
    const heroAugIds = new Set(guide.augments.map((a) => a.augmentId))
    for (const [augId, effect] of Object.entries(bundle.augmentEffects)) {
      if (!heroAugIds.has(augId)) continue
      const related = [
        ...(effect.requiredItems ?? []),
        ...(effect.anyOfItems ?? []),
        ...(effect.combinesInto ? [effect.combinesInto] : [])
      ].filter((id) => Boolean(bundle.items[id]))
      if (!related.length) continue
      const ruleSet = augmentToRuleItems.get(augId) ?? new Set<string>()
      for (const itemId of related) {
        ruleSet.add(itemId)
        addLink(itemId, augId)
      }
      augmentToRuleItems.set(augId, ruleSet)
    }
  }

  return { itemToAugments, augmentToRuleItems, coreItemIds }
}

/**
 * Builds slot-aware (1st / 2nd / 3rd / 4+) & scope-aware (all / exclude-augment / by-augment)
 * item tables from a HeroDetailGuide and optional SeedBundle mechanics.
 */
export function buildHeroItemAnalytics(
  guide: HeroDetailGuide,
  items: Record<string, ItemMeta>,
  augments: Record<string, AugmentMeta>,
  options: HeroItemAnalyticsOptions,
  bundle?: Pick<SeedBundle, 'augmentEffects' | 'itemConstraints' | 'items'>
): HeroItemAnalyticsResult {
  const heroBase = guide.hero.smoothedWinRate
  const minSample = options.minSample ?? 0
  const { itemToAugments, augmentToRuleItems, coreItemIds } = collectHeroAugmentItemLinks(
    guide,
    bundle
  )

  const selectableSet = new Set<string>()
  for (const pivot of guide.augmentPivotBuilds) {
    if (augments[pivot.augmentId] && pivot.items.length > 0) selectableSet.add(pivot.augmentId)
  }
  for (const aug of guide.augments) {
    if (
      augments[aug.augmentId] &&
      ((aug.boundItems?.length ?? 0) > 0 || (augmentToRuleItems.get(aug.augmentId)?.size ?? 0) > 0)
    ) {
      selectableSet.add(aug.augmentId)
    }
  }
  const selectableAugmentIds = [...selectableSet].sort((a, b) => {
    const aPivot = guide.augmentPivotBuilds.some((p) => p.augmentId === a) ? 1 : 0
    const bPivot = guide.augmentPivotBuilds.some((p) => p.augmentId === b) ? 1 : 0
    if (aPivot !== bPivot) return bPivot - aPivot
    const aStat = guide.augments.find((s) => s.augmentId === a)?.games ?? 0
    const bStat = guide.augments.find((s) => s.augmentId === b)?.games ?? 0
    return bStat - aStat
  })

  // Scope: by-augment — show empirical bound items + rule items for a specific augment
  if (options.scope === 'by-augment') {
    const targetAugId = options.augmentId || selectableAugmentIds[0] || null
    if (!targetAugId) {
      return { rows: [], selectableAugmentIds, hiddenLowSampleCount: 0 }
    }
    const map = new Map<string, HeroItemAnalyticsRow>()
    const pivot = guide.augmentPivotBuilds.find((p) => p.augmentId === targetAugId)
    const augStat = guide.augments.find((s) => s.augmentId === targetAugId)
    const boundList = [...(pivot?.items ?? []), ...(augStat?.boundItems ?? [])]
    for (const bound of boundList) {
      if (!items[bound.itemId]) continue
      const existing = map.get(bound.itemId)
      if (existing && existing.games >= bound.games) continue
      const swr = smoothWinRate(Math.round(bound.winRate * bound.games), bound.games, heroBase, 150)
      map.set(bound.itemId, {
        itemId: bound.itemId,
        slot: '1',
        games: bound.games,
        winRate: Number(swr.toFixed(4)),
        deltaWinRate: Number((swr - heroBase).toFixed(4)),
        lowSample: Boolean(bound.lowSample) || bound.games < 200,
        linkedAugmentIds: [targetAugId],
        augmentDependentOnly: !coreItemIds.has(bound.itemId),
        source: 'augment-bound'
      })
    }
    for (const itemId of augmentToRuleItems.get(targetAugId) ?? []) {
      if (!items[itemId] || map.has(itemId)) continue
      const sit = guide.situationalItems.find((s) => s.itemId === itemId)
      const wr = sit?.winRate ?? heroBase
      const games = sit?.games ?? 0
      map.set(itemId, {
        itemId,
        slot: '1',
        games,
        winRate: Number(wr.toFixed(4)),
        deltaWinRate: Number((wr - heroBase).toFixed(4)),
        lowSample: games < 200,
        linkedAugmentIds: [targetAugId],
        augmentDependentOnly: !coreItemIds.has(itemId),
        source: 'augment-rule'
      })
    }
    const allAugRows = [...map.values()].sort((a, b) => b.winRate - a.winRate || b.games - a.games)
    const filtered = allAugRows.filter(
      (row) => row.source === 'augment-rule' || row.games >= minSample
    )
    return {
      rows: filtered,
      selectableAugmentIds,
      hiddenLowSampleCount: allAugRows.length - filtered.length
    }
  }

  // Build ordered slot 1/2/3 aggregates from guide.coreBuilds
  const slotAcc = new Map<string, { games: number; wins: number }>()
  for (const build of guide.coreBuilds) {
    if (!build.ordered || build.games <= 0) continue
    const wins = build.winRate * build.games
    build.items.slice(0, 3).forEach((itemId, idx) => {
      if (!items[itemId]) return
      const key = `${idx + 1}:${itemId}`
      const prev = slotAcc.get(key) ?? { games: 0, wins: 0 }
      prev.games += build.games
      prev.wins += wins
      slotAcc.set(key, prev)
    })
  }

  const rawRows: HeroItemAnalyticsRow[] = []
  const seenKey = new Set<string>()

  const pushSlotRows = (slot: '1' | '2' | '3'): void => {
    for (const [key, acc] of slotAcc.entries()) {
      const [s, itemId] = key.split(':')
      if (s !== slot || !items[itemId]) continue
      const linked = [...(itemToAugments.get(itemId) ?? [])].filter((id) => Boolean(augments[id]))
      const swr = smoothWinRate(Math.round(acc.wins), acc.games, heroBase, 150)
      rawRows.push({
        itemId,
        slot,
        games: acc.games,
        winRate: Number(swr.toFixed(4)),
        deltaWinRate: Number((swr - heroBase).toFixed(4)),
        lowSample: acc.games < 200,
        linkedAugmentIds: linked,
        augmentDependentOnly: false,
        source: 'ordered-core'
      })
      seenKey.add(`${slot}:${itemId}`)
    }
  }

  const pushLaterRows = (): void => {
    const itemsSource = guide.allItems ?? guide.situationalItems
    for (const row of itemsSource) {
      if (!items[row.itemId]) continue
      if (options.slot === '4+' && coreItemIds.has(row.itemId) && guide.coreBuilds.length > 0) {
        continue
      }
      const linked = [...(itemToAugments.get(row.itemId) ?? [])].filter((id) =>
        Boolean(augments[id])
      )
      const isQuestOnly = bundle?.itemConstraints?.[row.itemId]?.acquisition === 'quest'
      const augmentDependentOnly =
        isQuestOnly || (linked.length > 0 && !coreItemIds.has(row.itemId))
      rawRows.push({
        itemId: row.itemId,
        slot: '4+',
        games: row.games,
        winRate: row.winRate,
        deltaWinRate: row.deltaWinRate,
        lowSample: row.games < 200,
        linkedAugmentIds: linked,
        augmentDependentOnly,
        source: 'hero-holdings'
      })
    }
  }

  if (options.slot === '1' || options.slot === '2' || options.slot === '3') {
    pushSlotRows(options.slot)
  } else if (options.slot === '4+') {
    pushLaterRows()
  } else {
    // 'all': merge best ordered slot (1/2/3) + hero holdings (4+), deduplicated by itemId
    pushSlotRows('1')
    pushSlotRows('2')
    pushSlotRows('3')
    pushLaterRows()
  }

  // Deduplicate by itemId when slot === 'all':
  // prefer the highest-sample ordered core slot (1/2/3) over generic 4+ holdings so core items
  // display their true primary build position instead of being overwritten by all-slot holding totals.
  let combined = rawRows
  if (options.slot === 'all') {
    const byItem = new Map<string, HeroItemAnalyticsRow>()
    for (const row of rawRows) {
      const prev = byItem.get(row.itemId)
      if (!prev) {
        byItem.set(row.itemId, row)
        continue
      }
      if (prev.source === 'ordered-core' && row.source !== 'ordered-core') {
        continue
      }
      if (row.source === 'ordered-core' && prev.source !== 'ordered-core') {
        byItem.set(row.itemId, row)
        continue
      }
      if (row.games > prev.games) {
        byItem.set(row.itemId, row)
      }
    }
    combined = [...byItem.values()]
  }

  // Scope: exclude-augment filters out augment-dependent-only items
  const scoped =
    options.scope === 'exclude-augment'
      ? combined.filter((row) => !row.augmentDependentOnly)
      : combined

  const attribute = options.attribute ?? 'all'
  const attrFiltered =
    attribute === 'all'
      ? scoped
      : scoped.filter((row) => {
          const meta = items[row.itemId]
          return meta ? matchesItemAttributeCategory(meta, attribute) : false
        })

  const filtered = attrFiltered
    .filter((row) => row.games >= minSample)
    .sort((a, b) => b.winRate - a.winRate || b.games - a.games)

  return {
    rows: filtered,
    selectableAugmentIds,
    hiddenLowSampleCount: attrFiltered.length - filtered.length
  }
}
