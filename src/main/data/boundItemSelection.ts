import type { BoundItemRecommendation, EffectiveBuildStyle, SeedBundle } from '@shared/types'

export const SUPPORT_ITEM_IDS = new Set([
  '6617',
  '3107',
  '3504',
  '6620',
  '6621',
  '4005',
  '6616',
  '3222',
  '3190',
  '2065',
  '2526',
  '2530',
  '124011'
])
export function isSupportItem(item: SeedBundle['items'][string] | undefined): boolean {
  return Boolean(
    item &&
    (item.category === 'support' ||
      SUPPORT_ITEM_IDS.has(item.id) ||
      /耳语头环|歌之权冠|圣洁珠光|治疗和护盾强度/.test(
        `${item.name} ${item.brief} ${item.fullDesc}`
      ))
  )
}
export function itemFitsStyle(
  bundle: SeedBundle,
  itemId: string,
  style: EffectiveBuildStyle,
  allowGeneralAd = false
): boolean {
  const item = bundle.items[itemId]
  if (!item || item.types.includes('Boots')) return false
  const constraint = bundle.itemConstraints?.[itemId]
  const support = isSupportItem(item)
  const onHit = item.types.includes('OnHit') || constraint?.hasOnHit === true
  const crit = item.types.includes('CriticalStrike') || constraint?.hasCrit === true
  const attackSpeed = item.types.includes('AttackSpeed')
  const onHitCarry =
    onHit && attackSpeed && (!item.types.includes('SpellDamage') || item.types.includes('Damage'))
  const pureApOnly = (constraint?.ap ?? 0) > 0 && (constraint?.ad ?? 0) === 0
  const ap =
    !support && !onHitCarry && (item.types.includes('SpellDamage') || item.category === 'mage')
  const ad =
    !pureApOnly &&
    (onHitCarry ||
      item.types.includes('Damage') ||
      item.types.includes('CriticalStrike') ||
      ['marksman', 'fighter', 'assassin'].includes(item.category))
  const tank =
    !support &&
    (item.category === 'tank' ||
      (!ap && !ad && item.types.some((t) => ['Health', 'Armor', 'SpellBlock'].includes(t))))
  if (style === 'SUPPORT') return support
  if (style === 'AP') return ap
  if (style === 'TANK') return tank
  if (style === 'AD_ONHIT')
    return (
      ad &&
      (onHit || attackSpeed) &&
      !(item.types.includes('ArmorPenetration') && !attackSpeed && !item.types.includes('OnHit'))
    )
  if (style === 'AD_CASTER')
    return (
      ad &&
      !crit &&
      item.types.some((type) =>
        ['AbilityHaste', 'CooldownReduction', 'ArmorPenetration', 'Health'].includes(type)
      )
    )
  return (
    ad &&
    (allowGeneralAd ||
      ((crit || item.types.includes('ArmorPenetration') || item.types.includes('LifeSteal')) &&
        !['3124', '3091', '3115'].includes(itemId)))
  )
}

/** Published rows are alternative first items. Select at most one that fits the current route. */
export function selectBoundFirstItem(
  rows: BoundItemRecommendation[] | undefined,
  style: EffectiveBuildStyle,
  bundle: SeedBundle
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
