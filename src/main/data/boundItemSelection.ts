import type { BoundItemRecommendation, EffectiveBuildStyle, SeedBundle } from '@shared/types'

export function itemFitsStyle(bundle: SeedBundle, itemId: string, style: EffectiveBuildStyle): boolean {
  const item = bundle.items[itemId]
  if (!item || item.types.includes('Boots')) return false
  const ap = item.types.includes('SpellDamage') || item.category === 'mage'
  const ad = item.types.includes('Damage') || item.types.includes('CriticalStrike') ||
    ['marksman', 'fighter', 'assassin'].includes(item.category)
  const tank = item.category === 'tank' || (!ap && !ad &&
    item.types.some((t) => ['Health', 'Armor', 'SpellBlock'].includes(t)))
  if (style === 'AP') return ap
  if (style === 'TANK') return tank
  if (style === 'SUPPORT') return item.category === 'support' || ['6617', '3107', '3504', '6620', '4005'].includes(itemId)
  return ad
}

/** Published rows are alternative first items. Select at most one that fits the current route. */
export function selectBoundFirstItem(
  rows: BoundItemRecommendation[] | undefined, style: EffectiveBuildStyle, bundle: SeedBundle
): BoundItemRecommendation | undefined {
  return rows?.find((row) => {
    if (row.style === 'AP' && style !== 'AP') return false
    if (row.style === 'AD' && !style.startsWith('AD_')) return false
    if (row.style === '坦克' && style !== 'TANK') return false
    if (row.style && !['AP', 'AD', '坦克', '不拆'].includes(row.style)) return false
    return itemFitsStyle(bundle, row.itemId, style)
  })
}
