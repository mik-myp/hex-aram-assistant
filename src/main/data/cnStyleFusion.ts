import type { CnStatsOverlay } from '@shared/cnStatsTypes'
import type { EffectiveBuildStyle, SeedBundle } from '@shared/types'
import { itemFitsStyle } from './boundItemSelection'
import { CN_PRIOR_CAP } from './cnOverlayPolicy'
import { fuseWithPriorCap } from './cnPriorCalibration'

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

function isLegalCompleteStyleItem(
  base: SeedBundle,
  itemId: string,
  style: EffectiveBuildStyle
): boolean {
  const item = base.items[itemId]
  const constraint = base.itemConstraints?.[itemId]
  return Boolean(
    item &&
    !item.types.includes('Boots') &&
    item.totalGold >= 2000 &&
    !['994403', '223069'].includes(itemId) &&
    constraint?.purchasable !== false &&
    (!constraint?.acquisition || constraint.acquisition === 'shop') &&
    itemFitsStyle(base, itemId, style, style === 'AD_CRIT')
  )
}

function isLegalFinishedBoot(base: SeedBundle, itemId: string): boolean {
  const item = base.items[itemId]
  return Boolean(item && itemId !== '1001' && item.types.includes('Boots') && item.totalGold >= 900)
}

/**
 * Merges CN per-hero per-style boots, 4-6th later items, and measured 3-item cores
 * into `heroBuildPaths` so each playstyle gets real CN-specific boots and late-game pools.
 */
export function mergeCnHeroStyleBuilds(
  base: SeedBundle,
  next: SeedBundle,
  overlay: CnStatsOverlay,
  weight: number,
  provenance: string
): boolean {
  if (overlay.patch !== base.meta.patch || !overlay.heroStyleBuilds) return false
  let changed = false
  for (const [heroId, byStyle] of Object.entries(overlay.heroStyleBuilds)) {
    if (!base.heroes[heroId] || !byStyle) continue
    for (const [rawStyle, bucket] of Object.entries(byStyle)) {
      if (!bucket || bucket.games < 20) continue
      const style = rawStyle as EffectiveBuildStyle
      const legalBoots = bucket.boots
        .filter(([id, games]) => games >= 10 && isLegalFinishedBoot(base, id))
        .sort((a, b) => b[1] - a[1] || b[2] / b[1] - a[2] / a[1])
        .slice(0, 2)
        .map(([id]) => id)
      const legalLaterPool = bucket.items
        .filter(([id, games]) => games >= 8 && isLegalCompleteStyleItem(base, id, style))
        .sort((a, b) => b[2] / b[1] - a[2] / a[1] || b[1] - a[1])

      const ensureClonedPaths = () => {
        if (next.heroBuildPaths === base.heroBuildPaths || !next.heroBuildPaths) {
          next.heroBuildPaths = structuredClone(base.heroBuildPaths ?? {})
        }
        return (next.heroBuildPaths[heroId] ??= [])
      }

      const heroPaths = ensureClonedPaths()
      const existingRealForStyle = heroPaths.filter(
        (path) => !path.id.endsWith('-derived') && path.style === style
      )

      // Update boots and enrich laterItems on existing measured paths for this style
      for (const path of existingRealForStyle) {
        if (legalBoots.length > 0) {
          path.boots = [...legalBoots]
          changed = true
        }
        if (legalLaterPool.length > 0) {
          const coreSet = new Set(path.coreItems)
          const mergedLater = new Map<string, number>()
          for (const [itemId, games] of legalLaterPool) {
            if (!coreSet.has(itemId)) mergedLater.set(itemId, Math.min(games * weight, path.games))
          }
          for (const existingLater of path.laterItems) {
            if (!coreSet.has(existingLater.itemId) && !mergedLater.has(existingLater.itemId)) {
              mergedLater.set(existingLater.itemId, Math.min(existingLater.games, path.games))
            }
          }
          path.laterItems = [...mergedLater.entries()]
            .slice(0, 10)
            .map(([itemId, games]) => ({ itemId, games }))
          changed = true
        }
      }

      // Fuse or add measured CN 3-item cores for this style
      for (const core of bucket.coreBuilds) {
        if (core.games < 15) continue
        if (!core.items.every((id) => isLegalCompleteStyleItem(base, id, style))) continue
        const sig = [...core.items].sort().join('_')
        const matched = existingRealForStyle.find(
          (path) => [...path.coreItems].sort().join('_') === sig
        )
        if (matched) {
          const calibrated = fuseWithPriorCap(
            matched.games,
            matched.wins,
            core.games,
            core.wins,
            CN_PRIOR_CAP,
            weight
          )
          const addedGames = Math.min(core.games * weight, matched.games * 3)
          matched.games += addedGames
          matched.wins = Math.min(
            matched.games,
            Math.round(matched.games * calibrated.smoothedWinRate)
          )
          next.cnCalibratedWinRates![`path:${heroId}:${matched.id}`] = calibrated.smoothedWinRate
          changed = true
        } else if (existingRealForStyle.length < 3) {
          const id = `${heroId}-${style.toLowerCase()}-cn-${sig}`
          if (!heroPaths.some((p) => p.id === id)) {
            const coreSet = new Set(core.items)
            const cnLater = legalLaterPool
              .filter(([itemId]) => !coreSet.has(itemId))
              .slice(0, 10)
              .map(([itemId, games]) => ({ itemId, games: Math.min(games, core.games) }))
            heroPaths.push({
              id,
              style,
              label: 'HexBuddy 国服海斗分流派实测核心',
              games: core.games,
              wins: Math.min(core.games, core.wins),
              coreItems: [...core.items],
              boots: legalBoots.length ? [...legalBoots] : [],
              laterItems: cnLater,
              source: 'cn-crowdsourced'
            })
            changed = true
          }
        }
      }

      if (changed) {
        next.componentSources![`cn-style-builds:${heroId}:${style}`] = provenance
      }
    }
  }
  return changed
}
