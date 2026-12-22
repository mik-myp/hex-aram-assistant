import type { SeedBundle } from '@shared/types'

/** Restore newly retained labels only when both the cohort and the exact count row agree. */
export function restoreBoundItemEvidence(
  cached: SeedBundle,
  bundled: SeedBundle | null
): SeedBundle {
  if (
    !bundled ||
    cached.meta.patch !== bundled.meta.patch ||
    cached.meta.mode !== bundled.meta.mode ||
    cached.meta.activeBand !== bundled.meta.activeBand ||
    cached.meta.seq !== bundled.meta.seq ||
    cached.meta.snapshotAt !== bundled.meta.snapshotAt
  )
    return cached
  const heroAugmentItems: SeedBundle['heroAugmentItems'] = {}
  for (const [heroId, augMap] of Object.entries(cached.heroAugmentItems)) {
    heroAugmentItems[heroId] = {}
    for (const [augId, rows] of Object.entries(augMap)) {
      heroAugmentItems[heroId][augId] = rows.map((row) => {
        if (row[4]) return row
        const source = bundled.heroAugmentItems[heroId]?.[augId]?.find(
          (r) => r[0] === row[0] && r[2] === row[2] && r[3] === row[3]
        )
        return source?.[4] ? [row[0], row[1], row[2], row[3], { ...source[4] }] : row
      })
    }
  }
  return { ...cached, heroAugmentItems }
}
