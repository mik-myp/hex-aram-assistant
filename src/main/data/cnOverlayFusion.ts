import type { CnCountRow, CnStatsOverlay } from '@shared/cnStatsTypes'
import { parseCnStatsOverlay } from '@shared/cnStatsSchema'
import type { SeedBundle } from '@shared/types'
import { smoothWinRate } from './synergyEngine'

export const CN_SAMPLE_WEIGHT = 2
const MAX = Number.MAX_SAFE_INTEGER
const unfusedPriors = new WeakMap<SeedBundle, SeedBundle>()
interface FusionPolicy { full: boolean; weight: number; itemMinimum: number; stageMinimum: number; comboMinimum: number; scope: string }

export function isAdjacentMinorPatch(overlayPatch: string, basePatch: string): boolean {
  const format = /^\d{2}\.\d{1,2}$/
  if (!format.test(overlayPatch) || !format.test(basePatch)) return false
  const [oldMajor, oldMinor] = overlayPatch.split('.').map(Number)
  const [newMajor, newMinor] = basePatch.split('.').map(Number)
  return oldMajor === newMajor && newMinor - oldMinor === 1
}

/** Preserve safe integer counts, with CN evidence capped at three times an existing prior. */
export function fuseCnCounts(baseGames: number, baseWins: number, games: number, wins: number,
  weight = CN_SAMPLE_WEIGHT): [number, number] {
  const effective = Math.max(0, Math.floor(Math.min(games * weight, baseGames > 0 ? baseGames * 3 : MAX, MAX - baseGames)))
  const total = baseGames + effective
  return [total, Math.min(total, Math.max(0, baseWins + (games > 0 ? Math.round(wins * (effective / games)) : 0)))]
}

function mergeRows(base: CnCountRow[], cn: CnCountRow[], valid: (id: string) => boolean,
  weight = CN_SAMPLE_WEIGHT): CnCountRow[] {
  const rows = new Map(base.map(row => [row[0], row] as const))
  for (const [id, games, wins] of cn) {
    if (!valid(id) || games <= 0) continue
    const prior = rows.get(id)
    rows.set(id, [id, ...fuseCnCounts(prior?.[1] ?? 0, prior?.[2] ?? 0, games, wins, weight)])
  }
  return [...rows.values()]
}

function policyFor(base: SeedBundle, overlay: CnStatsOverlay): FusionPolicy | null {
  if (base.meta.mode !== 'normal') return null
  if (overlay.patch === base.meta.patch && overlay.matchesCount >= 10) {
    const full = base.meta.activeBand === 'all'
    return { full, weight: full ? CN_SAMPLE_WEIGHT : 1, itemMinimum: 5, stageMinimum: 30, comboMinimum: 20,
      scope: full ? 'cn-stats/normal/all' : 'cn-stats/normal/high-band-highdim-only' }
  }
  if (isAdjacentMinorPatch(overlay.patch, base.meta.patch) && overlay.matchesCount >= 100) {
    return { full: false, weight: 0.5, itemMinimum: 40, stageMinimum: 40, comboMinimum: 40,
      scope: 'cn-stats/normal/adjacent-minor-highdim-only' }
  }
  return null
}

function mergeHighDimensions(base: SeedBundle, next: SeedBundle, overlay: CnStatsOverlay,
  heroId: string, policy: FusionPolicy, provenance: string): boolean {
  const adjacent = overlay.patch !== base.meta.patch
  let changed = false
  // The previous snapshot's emitted hero/augment/item tables witness membership there;
  // intersect with the current catalog, including removals and quest-only equipment.
  const hasAugment = (id: string) => Boolean(base.augments[id]) && !base.excludedAugmentIds?.includes(id) &&
    (!adjacent || (overlay.heroAugments[heroId] ?? []).some(row => row[0] === id))
  const hasItem = (id: string) => {
    const item = base.items[id], constraint = base.itemConstraints?.[id]
    return Boolean(item) && !item.types.includes('Boots') && item.totalGold >= 2000 &&
      !['994403', '223069'].includes(id) && constraint?.purchasable !== false &&
      (!constraint?.acquisition || constraint.acquisition === 'shop') &&
      (!adjacent || (overlay.heroItems[heroId] ?? []).some(row => row[0] === id))
  }
  if (adjacent && !overlay.heroes[heroId]) return false
  for (const [augmentId, rows] of Object.entries(overlay.heroAugmentItems?.[heroId] ?? {})) {
    if (!hasAugment(augmentId)) continue
    for (const [itemId, games, wins] of rows) {
      if (games < policy.itemMinimum || !hasItem(itemId)) continue
      const target = (next.heroAugmentItems[heroId] ??= {})[augmentId] ??= []
      const index = target.findIndex(row => row[0] === itemId), old = target[index]
      const [total, won] = fuseCnCounts(old?.[2] ?? 0, old?.[3] ?? 0, games, wins, policy.weight)
      const merged: typeof target[number] = [itemId, old?.[1] ?? base.items[itemId].name, total, won,
        { ...old?.[4], lowSample: old?.[4]?.lowSample === true || total < 80 }]
      if (index >= 0) target[index] = merged
      else target.push(merged)
      next.componentSources![`cn-augment-item:${heroId}:${augmentId}:${itemId}`] = provenance
      changed = true
    }
  }
  for (const stage of ['1', '2', '3', '4'] as const) {
    const rows = (overlay.heroAugmentStages[heroId]?.[stage] ?? [])
      .filter(([id, games]) => hasAugment(id) && games >= policy.stageMinimum)
    if (!rows.length) continue
    const stages = next.heroAugmentStages![heroId] ??= {}
    stages[stage] = mergeRows(stages[stage] ?? [], rows, hasAugment, policy.weight)
    next.componentSources![`cn-stage:${heroId}:${stage}`] = provenance
    changed = true
  }
  const pairs = new Map((next.heroAugmentCombos![heroId] ?? []).map(row => [[...row.augmentIds].sort().join('_'), row]))
  const seen = new Set<string>()
  for (const row of overlay.heroAugmentCombos[heroId] ?? []) {
    if (row.games < policy.comboMinimum || !row.augmentIds.every(hasAugment)) continue
    const key = [...row.augmentIds].sort().join('_'), old = pairs.get(key)
    if (seen.has(key)) continue
    seen.add(key)
    const [games, wins] = fuseCnCounts(old?.games ?? 0, old?.wins ?? 0, row.games, row.wins, policy.weight)
    pairs.set(key, { augmentIds: [...row.augmentIds].sort(), games, wins })
    next.componentSources![`cn-pair:${heroId}:${key}`] = provenance
    changed = true
  }
  if (pairs.size) next.heroAugmentCombos![heroId] = [...pairs.values()]
  return changed
}

/** Recover the original prior even if a caller passes a result of an earlier fusion. */
export function mergeCnOverlayIntoBundle(input: SeedBundle, overlay: CnStatsOverlay | null): SeedBundle {
  const base = unfusedPriors.get(input) ?? input
  if (!overlay || !parseCnStatsOverlay(overlay)) return base
  const policy = policyFor(base, overlay)
  if (!policy) return base
  const next: SeedBundle = { ...base, heroAugmentItems: structuredClone(base.heroAugmentItems),
    heroAugmentStages: structuredClone(base.heroAugmentStages ?? {}), heroAugmentCombos: structuredClone(base.heroAugmentCombos ?? {}),
    componentSources: { ...base.componentSources } }
  if (policy.full) Object.assign(next, { heroes: { ...base.heroes }, heroAugments: { ...base.heroAugments },
    heroItems: { ...base.heroItems }, heroSpells: { ...base.heroSpells }, coreBuilds: { ...base.coreBuilds },
    heroBuildPaths: structuredClone(base.heroBuildPaths ?? {}) })
  const transition = overlay.patch === base.meta.patch ? '' :
    ` · 跨小补丁过渡先验（${overlay.patch} → ${base.meta.patch}，衰减权重）`
  const provenance = `HexBuddy CN · ${overlay.patch}${transition} · weight=${policy.weight}`
  const hasAugment = (id: string) => Boolean(base.augments[id]) && !base.excludedAugmentIds?.includes(id)
  const hasItem = (id: string) => Boolean(base.items[id])
  let highDimensionsChanged = false
  for (const [heroId, prior] of Object.entries(base.heroes)) {
    highDimensionsChanged = mergeHighDimensions(base, next, overlay, heroId, policy, provenance) || highDimensionsChanged
    if (!policy.full) continue
    const hero = next.heroes[heroId] = { ...prior }
    const observedHero = overlay.heroes[heroId]
    if (observedHero?.[0]) {
      const [games, wins] = fuseCnCounts(prior.games, prior.wins, ...observedHero)
      Object.assign(hero, { games, wins, winRate: wins / games, smoothedWinRate: smoothWinRate(wins, games, prior.smoothedWinRate) })
    }
    const augments = mergeRows((base.heroAugments[heroId] ?? []).map(([id, g, w]) => [id, g, w]),
      overlay.heroAugments[heroId] ?? [], hasAugment)
    next.heroAugments[heroId] = augments.map(([id, games, wins]) => [id, games, wins, games < 1000 ? 1 : 0])
    next.heroItems[heroId] = mergeRows(base.heroItems[heroId] ?? [], overlay.heroItems[heroId] ?? [], hasItem)
    next.heroSpells[heroId] = mergeRows(base.heroSpells[heroId] ?? [], overlay.heroSpells[heroId] ?? [], () => true)
    const boots = (overlay.heroBoots[heroId] ?? []).filter(([id, games]) => hasItem(id) &&
      base.items[id].types.includes('Boots') && games >= 30).sort((a, b) => b[1] - a[1] || b[2] / b[1] - a[2] / a[1]).slice(0, 2)
    if (boots.length) {
      hero.topShoes = boots.map(([itemId, games, wins]) => ({ itemId,
        pickRate: Math.min(1, games / Math.max(games, observedHero?.[0] ?? overlay.playerSamples)), winRate: wins / games }))
      for (const path of next.heroBuildPaths![heroId] ?? []) path.boots = boots.map(row => row[0])
      next.componentSources![`cn-boots:${heroId}`] = provenance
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
  if (!policy.full && !highDimensionsChanged) return base
  next.extensionSources = [...base.extensionSources ?? [], { source:
    `HexBuddy CN 匿名众包统计（${overlay.matchesCount} 局去重样本）${transition} · weight=${policy.weight}`,
    version: overlay.patch, scope: policy.scope, license: 'CC BY-NC 4.0' }]
  unfusedPriors.set(next, base)
  return next
}
