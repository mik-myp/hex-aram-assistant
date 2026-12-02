import type { BoundItemRecommendation, EffectiveBuildStyle, SeedBundle } from '@shared/types'

export const SUPPORT_ITEM_IDS = new Set([
  '6617', '3107', '3504', '6620', '4005', '6616', '3222', '3190', '2065'
])
const ONHIT_AD_ITEM_IDS = new Set(['3124', '3091'])

export function itemFitsStyle(bundle: SeedBundle, itemId: string, style: EffectiveBuildStyle): boolean {
  const item = bundle.items[itemId]
  if (!item || item.types.includes('Boots')) return false
  const support = item.category === 'support' || SUPPORT_ITEM_IDS.has(itemId)
  const onHitCarry = ONHIT_AD_ITEM_IDS.has(itemId) || (
    item.types.includes('OnHit') && item.types.includes('AttackSpeed') && !item.types.includes('SpellDamage')
  )
  const ap = !support && !onHitCarry && (item.types.includes('SpellDamage') || item.category === 'mage')
  const ad = onHitCarry || item.types.includes('Damage') || item.types.includes('CriticalStrike') ||
    ['marksman', 'fighter', 'assassin'].includes(item.category)
  const tank = !support && (item.category === 'tank' || (!ap && !ad &&
    item.types.some((t) => ['Health', 'Armor', 'SpellBlock'].includes(t))))
  if (style === 'SUPPORT') return support
  if (style === 'AP') return ap
  if (style === 'TANK') return tank
  if (style === 'AD_CASTER') return ad && !item.types.includes('CriticalStrike') && !item.types.includes('AttackSpeed') &&
    (item.types.includes('AbilityHaste') || item.types.includes('CooldownReduction') || item.types.includes('ArmorPenetration'))
  return ad
}

/** Published rows are alternative first items. Select at most one that fits the current route. */
export function selectBoundFirstItem(
  rows: BoundItemRecommendation[] | undefined, style: EffectiveBuildStyle, bundle: SeedBundle
): BoundItemRecommendation | undefined {
  return rows?.find((row) => {
    if (row.lowSample) return false
    if (row.style === 'AP' && style !== 'AP') return false
    if (row.style === 'AD' && !style.startsWith('AD_')) return false
    if (row.style === '坦克' && style !== 'TANK') return false
    if (row.style && !['AP', 'AD', '坦克', '不拆'].includes(row.style)) return false
    return itemFitsStyle(bundle, row.itemId, style)
  })
}
