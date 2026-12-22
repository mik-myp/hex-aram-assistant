import type { BoundItemRow, ItemMeta, SeedBundle } from '@shared/types'
import type { RawCoreBuildRow } from './catalogSelfHeal'

export type RawHeroItems = Record<string, Record<string, { games: number; wins: number }>>
export type RawHeroAugmentItems = Record<
  string,
  Record<
    string,
    {
      items?: Array<{
        item: string
        name?: string
        games: number
        wins: number
        style?: string
        style_holders?: number
        low_sample?: boolean
      }>
    }
  >
>
export type RawHeroSpells = Record<string, Record<string, { games: number; wins: number }>>

export function collectRecommendedItemIds(
  rawCoreBuilds: Record<string, RawCoreBuildRow[]>,
  rawHeroItems: RawHeroItems,
  rawHeroAugmentItems?: RawHeroAugmentItems
): Set<string> {
  const ids = new Set<string>()
  for (const list of Object.values(rawCoreBuilds)) {
    for (const build of list || []) {
      for (const id of build.items || []) ids.add(String(id))
    }
  }
  for (const itemMap of Object.values(rawHeroItems)) {
    for (const [id, stat] of Object.entries(itemMap)) {
      if (stat.games >= 80) ids.add(id)
    }
  }
  if (rawHeroAugmentItems) {
    for (const augMap of Object.values(rawHeroAugmentItems)) {
      for (const obj of Object.values(augMap || {})) {
        for (const it of obj.items || []) {
          if (it.item) ids.add(String(it.item))
        }
      }
    }
  }
  return ids
}

/** Shared by background sync and dataset switching so every recommendation uses its own cohort. */
export function mapRawRecommendationTables(
  rawHeroItems: RawHeroItems,
  rawHeroAugmentItems: RawHeroAugmentItems,
  rawHeroSpells: RawHeroSpells,
  items: Record<string, ItemMeta>
): Pick<SeedBundle, 'heroItems' | 'heroAugmentItems' | 'heroSpells'> {
  const heroItems: SeedBundle['heroItems'] = {}
  for (const [heroId, itemMap] of Object.entries(rawHeroItems)) {
    heroItems[heroId] = Object.entries(itemMap)
      .filter(
        ([itemId, st]) =>
          st.games >= 80 && items[itemId] && !(items[itemId].types || []).includes('Boots')
      )
      .sort((a, b) => b[1].games - a[1].games)
      .slice(0, 18)
      .map(([itemId, st]) => [itemId, st.games, st.wins])
  }

  const heroAugmentItems: SeedBundle['heroAugmentItems'] = {}
  for (const [heroId, augMap] of Object.entries(rawHeroAugmentItems)) {
    const sub: SeedBundle['heroAugmentItems'][string] = {}
    for (const [augId, obj] of Object.entries(augMap)) {
      if (!obj.items?.length) continue
      sub[augId] = obj.items.map((it): BoundItemRow => {
        const row: BoundItemRow = [
          String(it.item),
          it.name || items[it.item]?.name || '',
          it.games,
          it.wins
        ]
        if (
          it.style !== undefined ||
          it.style_holders !== undefined ||
          it.low_sample !== undefined
        ) {
          row.push({ style: it.style, styleHolders: it.style_holders, lowSample: it.low_sample })
        }
        return row
      })
    }
    if (Object.keys(sub).length > 0) heroAugmentItems[heroId] = sub
  }

  const heroSpells: SeedBundle['heroSpells'] = {}
  for (const [heroId, spMap] of Object.entries(rawHeroSpells)) {
    heroSpells[heroId] = Object.entries(spMap)
      .filter(([, st]) => st.games >= 30)
      .sort((a, b) => b[1].games - a[1].games)
      .slice(0, 3)
      .map(([combo, st]) => [combo, st.games, st.wins])
  }
  return { heroItems, heroAugmentItems, heroSpells }
}
