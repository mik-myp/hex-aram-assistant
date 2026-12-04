import type { CnCountRow, CnStatsOverlay } from '@shared/cnStatsTypes'
import { parseCnStatsOverlay } from '@shared/cnStatsSchema'
import type { SeedBundle } from '@shared/types'
import { smoothWinRate } from './synergyEngine'

export const CN_SAMPLE_WEIGHT = 2
const MAX = Number.MAX_SAFE_INTEGER

/** Preserve safe integer counts, with CN evidence capped at three times an existing prior. */
export function fuseCnCounts(baseGames: number, baseWins: number, games: number, wins: number,
  weight = CN_SAMPLE_WEIGHT): [number, number] {
  const effective = Math.max(0, Math.floor(Math.min(games * weight, baseGames > 0 ? baseGames * 3 : MAX, MAX - baseGames)))
  const total = baseGames + effective
  return [total, Math.min(total, Math.max(0, baseWins + (games > 0 ? Math.round(wins * (effective / games)) : 0)))]
}

function mergeRows(base: CnCountRow[], cn: CnCountRow[], valid: (id: string) => boolean): CnCountRow[] {
  const rows = new Map(base.map(row => [row[0], row] as const))
  for (const [id, games, wins] of cn) {
    if (!valid(id) || games <= 0) continue
    const prior = rows.get(id)
    rows.set(id, [id, ...fuseCnCounts(prior?.[1] ?? 0, prior?.[2] ?? 0, games, wins)])
  }
  return [...rows.values()]
}

/** Always called against the unmodified seed prior, never against a previously fused bundle. */
export function mergeCnOverlayIntoBundle(base: SeedBundle, overlay: CnStatsOverlay | null): SeedBundle {
  if (!overlay || overlay.patch !== base.meta.patch || overlay.matchesCount < 10 ||
    base.meta.mode !== 'normal' || base.meta.activeBand !== 'all' || !parseCnStatsOverlay(overlay)) return base
  const next: SeedBundle = { ...base, heroes: { ...base.heroes }, heroAugments: { ...base.heroAugments },
    heroAugmentItems: structuredClone(base.heroAugmentItems), heroItems: { ...base.heroItems }, heroSpells: { ...base.heroSpells }, coreBuilds: { ...base.coreBuilds },
    heroAugmentStages: structuredClone(base.heroAugmentStages ?? {}),
    heroAugmentCombos: structuredClone(base.heroAugmentCombos ?? {}),
    heroBuildPaths: structuredClone(base.heroBuildPaths ?? {}), componentSources: { ...base.componentSources } }
  const hasAugment = (id: string) => Boolean(base.augments[id]) && !base.excludedAugmentIds?.includes(id)
  const hasItem = (id: string) => Boolean(base.items[id])
  for (const [heroId, prior] of Object.entries(base.heroes)) {
    const hero = next.heroes[heroId] = { ...prior }
    const observedHero = overlay.heroes[heroId]
    if (observedHero?.[0]) {
      const [games, wins] = fuseCnCounts(prior.games, prior.wins, ...observedHero)
      Object.assign(hero, { games, wins, winRate: wins / games, smoothedWinRate: smoothWinRate(wins, games, prior.smoothedWinRate) })
    }
    const augments = mergeRows((base.heroAugments[heroId] ?? []).map(([id, g, w]) => [id, g, w]),
      overlay.heroAugments[heroId] ?? [], hasAugment)
    next.heroAugments[heroId] = augments.map(([id, games, wins]) => [id, games, wins, games < 1000 ? 1 : 0])
    for (const [augmentId, rows] of Object.entries(overlay.heroAugmentItems?.[heroId] ?? {})) {
      if (!hasAugment(augmentId)) continue
      const target = (next.heroAugmentItems[heroId] ??= {})[augmentId] ??= []
      for (const [itemId, games, wins] of rows) {
        if (games < 5 || !hasItem(itemId) || base.items[itemId].types.includes('Boots') || base.items[itemId].totalGold < 2000) continue
        const index = target.findIndex(row => row[0] === itemId)
        const old = target[index]
        const [total, won] = fuseCnCounts(old?.[2] ?? 0, old?.[3] ?? 0, games, wins)
        const merged: typeof target[number] = [itemId, old?.[1] ?? base.items[itemId].name, total, won,
          { ...old?.[4], lowSample: old?.[4]?.lowSample === true || total < 80 }]
        if (index >= 0) target[index] = merged
        else target.push(merged)
        next.componentSources![`cn-augment-item:${heroId}:${augmentId}:${itemId}`] = `HexBuddy CN · ${overlay.patch}`
      }
    }
    next.heroItems[heroId] = mergeRows(base.heroItems[heroId] ?? [], overlay.heroItems[heroId] ?? [], hasItem)
    next.heroSpells[heroId] = mergeRows(base.heroSpells[heroId] ?? [], overlay.heroSpells[heroId] ?? [], () => true)
    for (const stage of ['1', '2', '3', '4'] as const) {
      const rows = (overlay.heroAugmentStages[heroId]?.[stage] ?? []).filter(([id, games]) => hasAugment(id) && games >= 30)
      if (!rows.length) continue
      const stages = next.heroAugmentStages![heroId] ??= {}
      const merged = new Map((stages[stage] ?? []).map(row => [row[0], row]))
      for (const row of rows) merged.set(row[0], [...row])
      stages[stage] = [...merged.values()]
    }
    const pairs = new Map((next.heroAugmentCombos![heroId] ?? []).map(row => [[...row.augmentIds].sort().join('_'), row]))
    for (const row of overlay.heroAugmentCombos[heroId] ?? []) {
      if (row.games < 20 || !row.augmentIds.every(hasAugment)) continue
      const key = [...row.augmentIds].sort().join('_')
      pairs.set(key, structuredClone(row))
      next.componentSources![`cn-pair:${heroId}:${key}`] = `HexBuddy CN · ${overlay.patch}`
    }
    if (pairs.size) next.heroAugmentCombos![heroId] = [...pairs.values()]
    const boots = (overlay.heroBoots[heroId] ?? []).filter(([id, games]) => hasItem(id) &&
      base.items[id].types.includes('Boots') && games >= 30).sort((a, b) => b[1] - a[1] || b[2] / b[1] - a[2] / a[1]).slice(0, 2)
    if (boots.length) {
      hero.topShoes = boots.map(([itemId, games, wins]) => ({ itemId,
        pickRate: Math.min(1, games / Math.max(games, observedHero?.[0] ?? overlay.playerSamples)), winRate: wins / games }))
      for (const path of next.heroBuildPaths![heroId] ?? []) path.boots = boots.map(row => row[0])
      next.componentSources![`cn-boots:${heroId}`] = `HexBuddy CN · ${overlay.patch}`
    }
    const builds = new Map((base.coreBuilds[heroId] ?? []).map(build => [[...build.items].sort().join('_'), { ...build }]))
    for (const row of overlay.coreBuilds[heroId] ?? []) {
      if (row.games < 30 || !row.items.every(id => hasItem(id) && !base.items[id].types.includes('Boots'))) continue
      const key = [...row.items].sort().join('_'), old = builds.get(key)
      const [games, wins] = fuseCnCounts(old?.games ?? 0, Math.round((old?.games ?? 0) * (old?.winRate ?? 0)), row.games, row.wins)
      builds.set(key, { items: [...row.items], ordered: false, games, winRate: wins / games,
        pickRate: Math.min(1, games / Math.max(games, hero.games)) })
    }
    next.coreBuilds[heroId] = [...builds.values()].sort((a, b) => b.games - a.games)
  }
  next.extensionSources = [...base.extensionSources ?? [], { source: `HexBuddy CN 匿名众包统计（${overlay.matchesCount} 局去重样本）`,
    version: overlay.patch, scope: 'cn-stats/normal/all', license: 'CC BY-NC 4.0' }]
  return next
}
