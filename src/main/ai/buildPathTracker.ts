import type { GameLiveState, SeedBundle } from '@shared/types'
import type { HeroBuildPath } from '@shared/seedExtensions'
import { completedItemIds, ownsItemOrEvolution } from './itemConstraints'
import { augmentEffect } from './augmentItemRules'
import { effectiveBuildPathStyle, isDerivedBuildPath } from './heroItemPool'

/** Pure posterior update. Callers retain the current path explicitly; no global cross-match cache. */
export function trackBuildPath(
  bundle: SeedBundle,
  state: GameLiveState,
  heroId: string,
  currentId?: string
): HeroBuildPath | null {
  const all = (bundle.heroBuildPaths?.[heroId] ?? [])
    .filter((path) => path.games > 0)
    .map((path) => ({ ...path, style: effectiveBuildPathStyle(bundle, path) }))
  const realPaths = all.filter((path) => !isDerivedBuildPath(path))
  const owned = completedItemIds(bundle, state.currentItemIds)
  const derivedPriorCap = realPaths.length
    ? Math.min(...realPaths.map((path) => path.games)) * 0.25
    : Infinity
  // Independent item holdings are not joint path samples. A derived direction needs
  // an owned core item before competing with any real paths, using a conservative prior.
  const paths = all.filter(
    (path) =>
      !isDerivedBuildPath(path) ||
      !realPaths.length ||
      (!realPaths.some((real) => real.style === path.style) &&
        owned.some((item) =>
          path.coreItems.some((core) => ownsItemOrEvolution(bundle, [item], core))
        ))
  )
  const weighted = paths.map((path) => {
    let logWeight = Math.log(
      isDerivedBuildPath(path) ? Math.min(path.games, derivedPriorCap) : path.games
    )
    for (const item of owned) {
      if (path.coreItems.some((core) => ownsItemOrEvolution(bundle, [item], core))) continue
      const later = path.laterItems.find((row) => row.itemId === item)
      logWeight += Math.log(
        owned.length <= 3 ? 0.003 : later ? (later.games + 1) / (path.games + 2) : 0.003
      )
    }
    for (const aid of state.pickedAugmentIds) {
      if (augmentEffect(bundle, aid).shiftsStyleTo === path.style)
        logWeight += Math.log(owned.length < 2 ? 2000 : 80)
      const conditional = bundle.heroAugmentItems[heroId]?.[aid] ?? []
      if (conditional.some((row) => path.coreItems.includes(row[0]) && row[2] >= 500))
        logWeight += Math.log(3)
    }
    return { path, logWeight }
  })
  if (!weighted.length) return null
  const max = Math.max(...weighted.map((row) => row.logWeight))
  const total = weighted.reduce((sum, row) => sum + Math.exp(row.logWeight - max), 0)
  const ranked = weighted
    .map((row) => ({ path: row.path, probability: Math.exp(row.logWeight - max) / total }))
    .sort((a, b) => b.probability - a.probability)
  // Hysteresis protects measured paths; a formerly inflated derived prior must not linger.
  const current = ranked.find((row) => row.path.id === currentId && !isDerivedBuildPath(row.path))
  const best = ranked[0]
  return current &&
    best.path.id !== currentId &&
    (best.probability < 0.55 || best.probability - current.probability < 0.15)
    ? current.path
    : best.path
}
