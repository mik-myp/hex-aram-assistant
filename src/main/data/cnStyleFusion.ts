import type { CnStatsOverlay } from '@shared/cnStatsTypes'
import type { SeedBundle } from '@shared/types'
import { itemFitsStyle } from './boundItemSelection'

/** Cross-hero style counts are raw current-patch samples; never inflate the 20-game consumer gate. */
export function mergeCnStyleItems(
  base: SeedBundle,
  next: SeedBundle,
  overlay: CnStatsOverlay,
  provenance: string
): boolean {
  if (overlay.patch !== base.meta.patch) return false
  let changed = false
  for (const [style, augments] of Object.entries(overlay.styleAugmentItems ?? {})) {
    const typedStyle = style as keyof NonNullable<SeedBundle['styleAugmentItems']>
    for (const [augmentId, rows] of Object.entries(augments)) {
      if (!base.augments[augmentId] || base.excludedAugmentIds?.includes(augmentId)) continue
      const legal = rows.filter(([id, games]) => {
        const item = base.items[id],
          constraint = base.itemConstraints?.[id]
        return (
          games >= 10 &&
          item?.category === 'complete_equipment' &&
          !item.types.includes('Boots') &&
          !['994403', '223069'].includes(id) &&
          constraint?.purchasable !== false &&
          (!constraint?.acquisition || constraint.acquisition === 'shop') &&
          itemFitsStyle(base, id, typedStyle, true)
        )
      })
      if (!legal.length) continue
      const target = (next.styleAugmentItems![typedStyle] ??= {})
      // A snapshot replaces this source's rows. Top-level fusion recovers the unfused seed first.
      target[augmentId] = legal.map((row) => [...row])
      next.componentSources![`cn-style-items:${style}:${augmentId}`] = provenance
      changed = true
    }
  }
  return changed
}
