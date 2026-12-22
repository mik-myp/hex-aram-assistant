import type { HeroDetailGuide, ItemMeta } from './types'

export function resolveHeroGuideShoe(guide: HeroDetailGuide, items: Record<string, ItemMeta>) {
  const isFinishedBoot = (itemId: string) =>
    itemId !== '1001' &&
    items[itemId]?.types.includes('Boots') === true &&
    items[itemId].totalGold >= 900
  const observedId = guide.hero.topShoes?.[0]?.itemId
  const observedItem = observedId ? items[observedId] : undefined
  if (observedId && observedItem && isFinishedBoot(observedId))
    return { item: observedItem, observed: true }
  const referenceId = guide.referenceBootIds?.find(isFinishedBoot)
  const referenceItem = referenceId ? items[referenceId] : undefined
  return referenceItem ? { item: referenceItem, observed: false } : null
}
