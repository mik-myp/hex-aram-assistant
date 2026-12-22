import { matchesSearchQuery } from '@shared/pinyin'
import type { ItemMeta } from '@shared/types'

export interface IndexedCommandItem {
  item: ItemMeta
  full: string
  initials: string
}

export function searchCommandItems(query: string, indexed: IndexedCommandItem[]): ItemMeta[] {
  return indexed
    .map((entry) => {
      const search = {
        name: entry.item.name,
        pinyinFull: entry.full,
        pinyinInitials: entry.initials
      }
      return {
        item: entry.item,
        direct: matchesSearchQuery(query, search),
        matches: matchesSearchQuery(query, {
          ...search,
          extraKeywords: entry.item.brief + ' ' + entry.item.fullDesc
        })
      }
    })
    .filter((entry) => entry.matches)
    .sort(
      (left, right) =>
        Number(right.direct) - Number(left.direct) ||
        Number(right.item.category === 'complete_equipment') -
          Number(left.item.category === 'complete_equipment') ||
        right.item.totalGold - left.item.totalGold ||
        left.item.id.localeCompare(right.item.id)
    )
    .slice(0, 8)
    .map((entry) => entry.item)
}
