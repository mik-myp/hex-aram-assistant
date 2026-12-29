import type { CnCountRow, CnStatsOverlay } from '@shared/cnStatsTypes'
import { parseCnStatsOverlay } from '@shared/cnStatsSchema'
import type { SeedBundle } from '@shared/types'
import {
  allowCnFallback,
  cnFusionPolicy,
  currentPairCounts,
  type CnFusionPolicy
} from './cnOverlayPolicy'
import { CN_PRIOR_CAP, CN_PRIOR_MINIMUM, cnObservationSource } from './cnOverlayPolicy'
import { fuseWithPriorCap } from './cnPriorCalibration'
import { mergeCnHeroStyleBuilds, mergeCnStyleItems } from './cnStyleFusion'
export { isAdjacentMinorPatch } from './cnOverlayPolicy'
export { fuseWithPriorCap } from './cnPriorCalibration'

export const CN_SAMPLE_WEIGHT = 2
const MAX = Number.MAX_SAFE_INTEGER
const unfusedPriors = new WeakMap<SeedBundle, SeedBundle>()
/** Preserve safe integer counts, with CN evidence capped at three times an existing prior. */
export function fuseCnCounts(
  baseGames: number,
  baseWins: number,
  games: number,
  wins: number,
  weight = CN_SAMPLE_WEIGHT
): [number, number] {
  const effective = Math.max(
    0,
    Math.floor(Math.min(games * weight, baseGames > 0 ? baseGames * 3 : MAX, MAX - baseGames))
  )
  const total = baseGames + effective
  return [
    total,
    Math.min(
      total,
      Math.max(0, baseWins + (games > 0 ? Math.round(wins * (effective / games)) : 0))
    )
  ]
}

function normalizeSpellCombo(combo: string): string {
  const parts = combo
    .split(/[+_]/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length !== 2 || !parts.every((part) => /^[1-9]\d{0,6}$/.test(part))) return combo
  return parts.sort((a, b) => Number(a) - Number(b)).join('+')
}

function mergeSpellRows(
  base: CnCountRow[],
  cn: CnCountRow[],
  weight = CN_SAMPLE_WEIGHT,
  rates?: Record<string, number>,
  prefix = ''
): CnCountRow[] {
  const rows = new Map<string, CnCountRow>()
  for (const [combo, games, wins] of base) {
    const key = normalizeSpellCombo(combo)
    const prior = rows.get(key)
    rows.set(key, prior ? [key, prior[1] + games, prior[2] + wins] : [key, games, wins])
  }
  for (const [combo, games, wins] of cn) {
    if (games <= 0) continue
    const key = normalizeSpellCombo(combo)
    const prior = rows.get(key)
    if (rates && prefix) {
      rates[`${prefix}:${key}`] = fuseWithPriorCap(
        prior?.[1] ?? 0,
        prior?.[2] ?? 0,
        games,
        wins,
        CN_PRIOR_CAP,
        weight
      ).smoothedWinRate
    }
    rows.set(key, [key, ...fuseCnCounts(prior?.[1] ?? 0, prior?.[2] ?? 0, games, wins, weight)])
  }
  return [...rows.values()].sort((a, b) => b[1] - a[1])
}

function mergeRows(
  base: CnCountRow[],
  cn: CnCountRow[],
  valid: (id: string) => boolean,
  weight = CN_SAMPLE_WEIGHT,
  rates?: Record<string, number>,
  prefix = ''
): CnCountRow[] {
  const rows = new Map(base.map((row) => [row[0], row] as const))
  for (const [id, games, wins] of cn) {
    if (!valid(id) || games <= 0) continue
    const prior = rows.get(id)
    if (rates)
      rates[`${prefix}:${id}`] = fuseWithPriorCap(
        prior?.[1] ?? 0,
        prior?.[2] ?? 0,
        games,
        wins,
        CN_PRIOR_CAP,
        weight
      ).smoothedWinRate
    rows.set(id, [id, ...fuseCnCounts(prior?.[1] ?? 0, prior?.[2] ?? 0, games, wins, weight)])
  }
  return [...rows.values()]
}

function mergeHighDimensions(
  base: SeedBundle,
  next: SeedBundle,
  overlay: CnStatsOverlay,
  heroId: string,
  policy: CnFusionPolicy,
  provenance: string,
  primary: CnStatsOverlay | null
): boolean {
  const adjacent = overlay.patch !== base.meta.patch
  let changed = false
  // The previous snapshot's emitted hero/augment/item tables witness membership there;
  // intersect with the current catalog, including removals and quest-only equipment.
  const hasAugment = (id: string) =>
    Boolean(base.augments[id]) &&
    !base.excludedAugmentIds?.includes(id) &&
    (!adjacent || (overlay.heroAugments[heroId] ?? []).some((row) => row[0] === id))
  const hasItem = (id: string) => {
    const item = base.items[id],
      constraint = base.itemConstraints?.[id]
    return (
      Boolean(item) &&
      !item.types.includes('Boots') &&
      item.totalGold >= 2000 &&
      !['994403', '223069'].includes(id) &&
      constraint?.purchasable !== false &&
      (!constraint?.acquisition || constraint.acquisition === 'shop') &&
      (!adjacent || (overlay.heroItems[heroId] ?? []).some((row) => row[0] === id))
    )
  }
  if (adjacent && !overlay.heroes[heroId]) return false
  const FATE_WEAPON_AUGMENT_ID = '3081'
  for (const [augmentId, rows] of Object.entries(overlay.heroAugmentItems?.[heroId] ?? {})) {
    if (!hasAugment(augmentId)) continue
    // Upstream seed `3081` (Fate's Weapon) rows measure FIRST-LEGENDARY picks, whereas CN
    // `heroAugmentItems` measures end-of-game holdings. Never mix incompatible semantics into
    // existing first-item rows (CN first-item data flows through `.v4` `heroDecisions` instead).
    if (
      augmentId === FATE_WEAPON_AUGMENT_ID &&
      (base.heroAugmentItems[heroId]?.[FATE_WEAPON_AUGMENT_ID]?.length ?? 0) > 0
    )
      continue
    for (const [itemId, games, wins] of rows) {
      const observed = primary?.heroAugmentItems?.[heroId]?.[augmentId]?.find(
        (row) => row[0] === itemId
      )
      if (
        games < policy.itemMinimum ||
        !hasItem(itemId) ||
        (adjacent &&
          !allowCnFallback(observed ? [observed[1], observed[2]] : undefined, games, wins))
      )
        continue
      const target = ((next.heroAugmentItems[heroId] ??= {})[augmentId] ??= [])
      const index = target.findIndex((row) => row[0] === itemId),
        old = target[index]
      const [total, won] = fuseCnCounts(old?.[2] ?? 0, old?.[3] ?? 0, games, wins, policy.weight)
      next.cnCalibratedWinRates![`augment-item:${heroId}:${augmentId}:${itemId}`] =
        fuseWithPriorCap(
          old?.[2] ?? 0,
          old?.[3] ?? 0,
          games,
          wins,
          CN_PRIOR_CAP,
          policy.weight
        ).smoothedWinRate
      const rawItemTotal = (old?.[2] ?? 0) + games
      const merged: (typeof target)[number] = [
        itemId,
        old?.[1] ?? base.items[itemId].name,
        total,
        won,
        { ...old?.[4], lowSample: old?.[4]?.lowSample === true || rawItemTotal < 80 }
      ]
      if (index >= 0) target[index] = merged
      else target.push(merged)
      next.componentSources![`cn-augment-item:${heroId}:${augmentId}:${itemId}`] =
        cnObservationSource(provenance, games)
      changed = true
    }
  }
  for (const stage of ['1', '2', '3', '4'] as const) {
    const rows = (overlay.heroAugmentStages[heroId]?.[stage] ?? []).filter(([id, games, wins]) => {
      const observed = primary?.heroAugmentStages[heroId]?.[stage]?.find((row) => row[0] === id)
      return (
        hasAugment(id) &&
        games >= policy.stageMinimum &&
        (!adjacent ||
          allowCnFallback(observed ? [observed[1], observed[2]] : undefined, games, wins))
      )
    })
    if (!rows.length) continue
    const stages = (next.heroAugmentStages![heroId] ??= {})
    stages[stage] = mergeRows(
      stages[stage] ?? [],
      rows,
      hasAugment,
      policy.weight,
      next.cnCalibratedWinRates,
      `stage:${heroId}:${stage}`
    )
    next.componentSources![`cn-stage:${heroId}:${stage}`] = provenance
    for (const [id, games] of rows)
      next.componentSources![`cn-stage:${heroId}:${stage}:${id}`] = cnObservationSource(
        provenance,
        games
      )
    changed = true
  }
  const pairs = new Map(
    (next.heroAugmentCombos![heroId] ?? []).map((row) => [
      [...row.augmentIds].sort().join('_'),
      row
    ])
  )
  const seen = new Set<string>()
  for (const row of overlay.heroAugmentCombos[heroId] ?? []) {
    if (
      row.games < policy.comboMinimum ||
      !row.augmentIds.every(hasAugment) ||
      (adjacent &&
        !allowCnFallback(currentPairCounts(primary, heroId, row.augmentIds), row.games, row.wins))
    )
      continue
    const key = [...row.augmentIds].sort().join('_'),
      old = pairs.get(key)
    if (seen.has(key)) continue
    seen.add(key)
    const [games, wins] = fuseCnCounts(
      old?.games ?? 0,
      old?.wins ?? 0,
      row.games,
      row.wins,
      policy.weight
    )
    next.cnCalibratedWinRates![`pair:${heroId}:${key}`] = fuseWithPriorCap(
      old?.games ?? 0,
      old?.wins ?? 0,
      row.games,
      row.wins,
      CN_PRIOR_CAP,
      policy.weight
    ).smoothedWinRate
    pairs.set(key, { augmentIds: [...row.augmentIds].sort(), games, wins })
    next.componentSources![`cn-pair:${heroId}:${key}`] = cnObservationSource(provenance, row.games)
    changed = true
  }
  if (pairs.size) next.heroAugmentCombos![heroId] = [...pairs.values()]
  return changed
}

function mergeSingleOverlay(
  base: SeedBundle,
  overlay: CnStatsOverlay,
  policy: CnFusionPolicy,
  primary: CnStatsOverlay | null
): SeedBundle {
  const next: SeedBundle = {
    ...base,
    heroAugmentItems: structuredClone(base.heroAugmentItems),
    heroAugmentStages: structuredClone(base.heroAugmentStages ?? {}),
    heroAugmentCombos: structuredClone(base.heroAugmentCombos ?? {}),
    heroSkillOrders: structuredClone(base.heroSkillOrders ?? {}),
    componentSources: { ...base.componentSources },
    cnCalibratedWinRates: { ...base.cnCalibratedWinRates },
    styleAugmentItems: structuredClone(base.styleAugmentItems ?? {})
  }
  if (policy.full)
    Object.assign(next, {
      heroes: { ...base.heroes },
      heroAugments: { ...base.heroAugments },
      heroItems: { ...base.heroItems },
      heroSpells: { ...base.heroSpells },
      coreBuilds: { ...base.coreBuilds },
      heroBuildPaths: structuredClone(base.heroBuildPaths ?? {})
    })
  const transition =
    overlay.patch === base.meta.patch
      ? ''
      : ` · 跨小补丁过渡先验（${overlay.patch} → ${base.meta.patch}，衰减权重）`
  const provenance = `HexBuddy CN · ${overlay.patch}${transition} · weight=${policy.weight}`
  const hasAugment = (id: string) =>
    Boolean(base.augments[id]) && !base.excludedAugmentIds?.includes(id)
  const hasItem = (id: string) => Boolean(base.items[id])
  const hasShopItem = (id: string) => {
    const constraint = base.itemConstraints?.[id]
    return (
      Boolean(base.items[id]) &&
      constraint?.purchasable !== false &&
      constraint?.acquisition === 'shop'
    )
  }
  const styleItemsChanged = mergeCnStyleItems(base, next, overlay, provenance)
  let highDimensionsChanged = styleItemsChanged
  if (overlay.heroDecisions) {
    const current = base.meta.patch === overlay.patch
    const table = { ...base.cnDecisionEvidence }
    for (const [hero, rows] of Object.entries(overlay.heroDecisions)) {
      if (!base.heroes[hero]) continue
      for (const [condition, id, games, wins] of rows) {
        if (!current && (!condition.startsWith('n') || games < 40)) continue
        const [kind, ...args] = condition.split(':')
        if (
          kind.startsWith('r') ? !hasAugment(id) || !hasShopItem(kind.slice(1)) : !hasShopItem(id)
        )
          continue
        if (kind.startsWith('i') && !hasShopItem(kind.slice(1))) continue
        if ((kind.startsWith('a') || kind.startsWith('p')) && args.some((a) => !hasAugment(a)))
          continue
        if (kind.startsWith('s') && args[1] && !hasAugment(args[1])) continue
        const key = [hero, condition, id].join('|')
        if (!current && table[key]) continue
        table[key] = { games, wins, weight: current ? 1 : policy.weight }
        highDimensionsChanged = true
      }
    }
    if (Object.keys(table).length) next.cnDecisionEvidence = table
  }
  for (const [heroId, prior] of Object.entries(base.heroes)) {
    highDimensionsChanged =
      mergeHighDimensions(base, next, overlay, heroId, policy, provenance, primary) ||
      highDimensionsChanged
    const skillOrders =
      overlay.patch === base.meta.patch
        ? [...(overlay.heroSkillOrders?.[heroId] ?? [])].sort((left, right) => right[1] - left[1])
        : []
    const preferredSkillOrder = skillOrders[0]
    const totalSkillGames = skillOrders.reduce((total, row) => total + row[1], 0)
    if (skillOrders.length > 0 && totalSkillGames >= 20) {
      next.heroSkillOrders![heroId] = skillOrders.slice(0, 3)
      highDimensionsChanged = true
    }
    if (
      preferredSkillOrder &&
      totalSkillGames >= 30 &&
      preferredSkillOrder[1] > (skillOrders[1]?.[1] ?? 0)
    ) {
      next.heroes = next.heroes === base.heroes ? { ...base.heroes } : next.heroes
      next.heroes[heroId] = {
        ...prior,
        skillOrder: preferredSkillOrder[0].split('').join(' > '),
        skillOrderSource: 'HexBuddy 国服海斗实测加点'
      }
      next.componentSources![`cn-skill:${heroId}`] = cnObservationSource(
        provenance,
        preferredSkillOrder[1]
      )
      highDimensionsChanged = true
    }
    const adjacentBoots =
      !policy.full && overlay.patch !== base.meta.patch && !prior.topShoes?.length
        ? (overlay.heroBoots[heroId] ?? [])
            .filter(([id, games]) => isFinishedBoot(id, base) && games >= 30)
            .sort((left, right) => right[1] - left[1] || right[2] / right[1] - left[2] / left[1])
            .slice(0, 2)
        : []
    if (adjacentBoots.length) {
      next.heroes = next.heroes === base.heroes ? { ...base.heroes } : next.heroes
      next.heroBuildPaths =
        next.heroBuildPaths === base.heroBuildPaths
          ? structuredClone(base.heroBuildPaths ?? {})
          : next.heroBuildPaths
      next.heroes[heroId] = {
        ...prior,
        topShoes: toObservedShoes(
          adjacentBoots,
          overlay.heroes[heroId]?.[0] ?? overlay.playerSamples,
          overlay
        )
      }
      for (const path of next.heroBuildPaths![heroId] ?? [])
        path.boots = adjacentBoots.map((row) => row[0])
      next.componentSources![`cn-boots:${heroId}`] = provenance
      highDimensionsChanged = true
    }
    if (!policy.full) continue
    const hero = (next.heroes[heroId] = { ...next.heroes[heroId] })
    const observedHero = overlay.heroes[heroId]
    if (observedHero?.[0]) {
      const [games, wins] = fuseCnCounts(prior.games, prior.wins, ...observedHero)
      Object.assign(hero, {
        games,
        wins,
        ...fuseWithPriorCap(prior.games, prior.wins, ...observedHero, CN_PRIOR_CAP, policy.weight)
      })
      next.componentSources![`cn-hero:${heroId}`] = cnObservationSource(provenance, observedHero[0])
    }
    const augments = mergeRows(
      (base.heroAugments[heroId] ?? []).map(([id, g, w]) => [id, g, w]),
      overlay.heroAugments[heroId] ?? [],
      hasAugment,
      policy.weight,
      next.cnCalibratedWinRates,
      `augment:${heroId}`
    )
    const heroWrShift = hero.smoothedWinRate - prior.smoothedWinRate
    if (Math.abs(heroWrShift) >= 0.001) {
      const cnAugGames = new Map(
        (overlay.heroAugments[heroId] ?? []).map(([id, games]) => [id, games] as const)
      )
      for (const [id, games, wins] of base.heroAugments[heroId] ?? []) {
        if (!hasAugment(id) || games <= 0) continue
        if ((cnAugGames.get(id) ?? 0) >= CN_PRIOR_MINIMUM) continue
        const baseSwr = (wins + 300 * prior.smoothedWinRate) / (games + 300)
        next.cnCalibratedWinRates![`augment:${heroId}:${id}`] = Math.max(
          0.01,
          Math.min(0.99, baseSwr + heroWrShift)
        )
      }
    }
    const baseAugmentMap = new Map(
      (base.heroAugments[heroId] ?? []).map((row) => [row[0], row] as const)
    )
    const cnAugmentRawGames = new Map(
      (overlay.heroAugments[heroId] ?? []).map(([id, games]) => [id, games] as const)
    )
    next.heroAugments[heroId] = augments.map(([id, games, wins]) => {
      const baseRow = baseAugmentMap.get(id)
      const rawGames = (baseRow?.[1] ?? 0) + (cnAugmentRawGames.get(id) ?? 0)
      const keepBaseLowSample = baseRow?.[3] === 1 && rawGames < 3000
      return [id, games, wins, keepBaseLowSample || rawGames < 1000 ? 1 : 0]
    })
    next.heroItems[heroId] = mergeRows(
      base.heroItems[heroId] ?? [],
      overlay.heroItems[heroId] ?? [],
      hasItem,
      policy.weight,
      next.cnCalibratedWinRates,
      `item:${heroId}`
    )
    for (const [id, games] of overlay.heroItems[heroId] ?? []) {
      if (hasItem(id) && games > 0)
        next.componentSources![`cn-item:${heroId}:${id}`] = cnObservationSource(provenance, games)
    }
    next.heroSpells[heroId] = mergeSpellRows(
      base.heroSpells[heroId] ?? [],
      overlay.heroSpells[heroId] ?? [],
      policy.weight,
      next.cnCalibratedWinRates,
      `spell:${heroId}`
    )
    const boots = (overlay.heroBoots[heroId] ?? [])
      .filter(([id, games]) => hasItem(id) && isFinishedBoot(id, base) && games >= 30)
      .sort((left, right) => right[1] - left[1] || right[2] / right[1] - left[2] / left[1])
      .slice(0, 2)
    if (boots.length) {
      const fusedShoes = fuseObservedShoes(
        prior.topShoes ?? [],
        prior.games,
        boots,
        observedHero?.[0] ?? overlay.playerSamples,
        policy.weight,
        base
      )
      hero.topShoes = fusedShoes
      for (const path of next.heroBuildPaths![heroId] ?? []) {
        path.boots = fusedShoes.map((row) => row.itemId)
      }
      next.componentSources![`cn-boots:${heroId}`] = provenance
    }
    const builds = new Map(
      (base.coreBuilds[heroId] ?? []).map((build) => [
        [...build.items].sort().join('_'),
        { ...build }
      ])
    )
    const boundedHeroGames = Math.min(prior.games, CN_PRIOR_CAP)
    const cnHeroEffective = (observedHero?.[0] ?? 0) * policy.weight
    const boundedDenominator = Math.max(1, boundedHeroGames + cnHeroEffective)
    const buildEffectiveShare = new Map<string, number>()
    for (const [key, build] of builds) {
      const boundedPriorBuild = Math.min(build.games, CN_PRIOR_CAP)
      buildEffectiveShare.set(key, boundedPriorBuild / boundedDenominator)
    }
    for (const row of overlay.coreBuilds[heroId] ?? []) {
      if (
        row.games < 30 ||
        !row.items.every((id) => hasItem(id) && !base.items[id].types.includes('Boots'))
      )
        continue
      const key = [...row.items].sort().join('_'),
        old = builds.get(key)
      const oldGames = old?.games ?? 0
      const oldWins = Math.round(oldGames * (old?.winRate ?? 0))
      const [games, wins] = fuseCnCounts(oldGames, oldWins, row.games, row.wins, policy.weight)
      const calibrated = fuseWithPriorCap(
        oldGames,
        oldWins,
        row.games,
        row.wins,
        CN_PRIOR_CAP,
        policy.weight
      )
      const boundedPickNum = Math.min(oldGames, CN_PRIOR_CAP) + row.games * policy.weight
      const boundedPickRate = Math.min(
        1,
        boundedPickNum / Math.max(boundedPickNum, boundedDenominator)
      )
      buildEffectiveShare.set(key, boundedPickRate)
      builds.set(key, {
        items: [...row.items],
        ordered: false,
        games,
        winRate: Number(calibrated.smoothedWinRate.toFixed(4)),
        pickRate: Number(boundedPickRate.toFixed(4))
      })
      next.cnCalibratedWinRates![`core:${heroId}:${key}`] = calibrated.smoothedWinRate
    }
    next.coreBuilds[heroId] = [...builds.values()].sort((a, b) => {
      const shareA = buildEffectiveShare.get([...a.items].sort().join('_')) ?? a.pickRate
      const shareB = buildEffectiveShare.get([...b.items].sort().join('_')) ?? b.pickRate
      return shareB - shareA || b.games - a.games
    })
  }
  // Apply per-style CN boots and later-item pools AFTER generic heroBoots so style-specific
  // boots (e.g. AP Ashe Sorcerer's Shoes) are never overwritten by generic hero-wide boots.
  highDimensionsChanged =
    mergeCnHeroStyleBuilds(base, next, overlay, policy.weight, provenance) || highDimensionsChanged
  if (!policy.full && !highDimensionsChanged) return base
  next.extensionSources = [
    ...(base.extensionSources ?? []),
    {
      source: `HexBuddy CN 匿名众包统计（${overlay.matchesCount} 局去重样本）${transition} · weight=${policy.weight}`,
      version: overlay.patch,
      scope: policy.scope,
      license: 'CC BY-NC 4.0'
    }
  ]
  return next
}

function isFinishedBoot(itemId: string, base: Pick<SeedBundle, 'items'>): boolean {
  return (
    itemId !== '1001' &&
    Boolean(base.items[itemId]?.types.includes('Boots')) &&
    base.items[itemId].totalGold >= 900
  )
}

function toObservedShoes(boots: CnCountRow[], heroGames: number, overlay: CnStatsOverlay) {
  return boots.map(([itemId, games, wins]) => ({
    itemId,
    pickRate: Math.min(1, games / Math.max(games, heroGames || overlay.playerSamples)),
    winRate: wins / games
  }))
}

function fuseObservedShoes(
  priorShoes: NonNullable<SeedBundle['heroes'][string]['topShoes']>,
  priorHeroGames: number,
  cnBoots: CnCountRow[],
  cnHeroGames: number,
  weight: number,
  base: Pick<SeedBundle, 'items'>
): NonNullable<SeedBundle['heroes'][string]['topShoes']> {
  const priorById = new Map(priorShoes.map((shoe) => [shoe.itemId, shoe] as const))
  const boundedPriorHero = Math.min(Math.max(0, priorHeroGames), CN_PRIOR_CAP)
  const cnDenom = Math.max(1, cnHeroGames)
  const totalDenom = Math.max(1, boundedPriorHero + cnDenom * weight)
  const fused = cnBoots.map(([itemId, games, wins]) => {
    const prior = priorById.get(itemId)
    const priorGames = prior ? Math.round(Math.max(0, priorHeroGames) * prior.pickRate) : 0
    const priorWins = prior ? Math.round(priorGames * prior.winRate) : 0
    const calibrated = fuseWithPriorCap(priorGames, priorWins, games, wins, CN_PRIOR_CAP, weight)
    const blendedPick = prior
      ? (boundedPriorHero * prior.pickRate + games * weight) / totalDenom
      : games / Math.max(games, cnDenom)
    return {
      itemId,
      pickRate: Number(Math.min(1, blendedPick).toFixed(4)),
      winRate: Number(calibrated.smoothedWinRate.toFixed(4))
    }
  })
  if (fused.length < 2) {
    const seen = new Set(fused.map((row) => row.itemId))
    for (const fallback of priorShoes) {
      if (fused.length >= 2) break
      if (seen.has(fallback.itemId) || !isFinishedBoot(fallback.itemId, base)) continue
      fused.push({ ...fallback })
      seen.add(fallback.itemId)
    }
  }
  return fused
}

/** Recover the unfused base on every call; a previous result can never compound observations. */
export function mergeCnOverlayIntoBundle(
  input: SeedBundle,
  primary: CnStatsOverlay | null,
  fallback: CnStatsOverlay | null = null
): SeedBundle {
  const base = unfusedPriors.get(input) ?? input
  const valid = (overlay: CnStatsOverlay | null) => overlay && parseCnStatsOverlay(overlay)
  const current = valid(primary)
  const same = current?.patch === base.meta.patch ? current : null
  // A legacy two-argument call containing the preceding patch is still a transition prior.
  const previous = valid(fallback) ?? (current?.patch !== base.meta.patch ? current : null)
  const matches = same?.matchesCount ?? 0
  let next = base
  if (same) {
    const policy = cnFusionPolicy(base, same, matches)
    if (policy) next = mergeSingleOverlay(next, same, policy, null)
  }
  if (previous && previous.patch !== base.meta.patch) {
    const policy = cnFusionPolicy(base, previous, matches)
    if (policy) next = mergeSingleOverlay(next, previous, policy, same)
  }
  if (next !== base) unfusedPriors.set(next, base)
  return next
}
