import type { GameLiveState, HeroAugmentStat, HeroDetailGuide, SeedBundle } from '@shared/types'
import { smoothWinRate } from '../data/synergyEngine'
import { cnRate } from '../data/cnPriorCalibration'

type StageKey = '1' | '2' | '3' | '4'

interface GlobalAugmentStageAgg {
  totalGames: number
  totalWins: number
  byStage: Record<StageKey, [number, number]>
}

const globalStageCache = new WeakMap<SeedBundle, Map<string, GlobalAugmentStageAgg>>()

function getGlobalStageAgg(
  bundle: SeedBundle,
  augmentId: string
): GlobalAugmentStageAgg | undefined {
  let cache = globalStageCache.get(bundle)
  if (!cache) {
    cache = new Map()
    for (const heroStages of Object.values(bundle.heroAugmentStages ?? {})) {
      for (const stage of ['1', '2', '3', '4'] as const) {
        for (const [id, games, wins] of heroStages?.[stage] ?? []) {
          if (games <= 0) continue
          let entry = cache.get(id)
          if (!entry) {
            entry = {
              totalGames: 0,
              totalWins: 0,
              byStage: { '1': [0, 0], '2': [0, 0], '3': [0, 0], '4': [0, 0] }
            }
            cache.set(id, entry)
          }
          entry.totalGames += games
          entry.totalWins += wins
          entry.byStage[stage][0] += games
          entry.byStage[stage][1] += wins
        }
      }
    }
    globalStageCache.set(bundle, cache)
  }
  return cache.get(augmentId)
}

export function currentAugmentStage(state: GameLiveState): StageKey {
  const fallback =
    state.currentLevel >= 15 ? 4 : state.currentLevel >= 11 ? 3 : state.currentLevel >= 7 ? 2 : 1
  const pickedCount = Array.isArray(state.pickedAugmentIds) ? state.pickedAugmentIds.length : 0
  return String(Math.min(4, pickedCount > 0 ? pickedCount + 1 : fallback)) as StageKey
}

/** Stage counts blend with the all-stage prior; no synthetic observations are created. */
export function scoringBaseline(
  bundle: SeedBundle,
  state: GameLiveState,
  heroId: string,
  id: string,
  guide: HeroDetailGuide,
  stat?: HeroAugmentStat
) {
  const stage = currentAugmentStage(state)
  const row = bundle.heroAugmentStages?.[heroId]?.[stage]?.find(
    (row) => row[0] === id && row[1] >= 30
  )
  const peers = guide.augments.filter(
    (peer) =>
      !bundle.excludedAugmentIds?.includes(peer.augmentId) &&
      bundle.augments[peer.augmentId]?.rarity === bundle.augments[id]?.rarity
  )
  const counts = peers.map((peer) => peer.games).sort((a, b) => a - b)
  const median = counts.length
    ? (counts[Math.floor((counts.length - 1) / 2)] + counts[Math.floor(counts.length / 2)]) / 2
    : 0
  const relative = median > 0 ? (stat?.games ?? 0) / median : 1
  // Only apply relative-median shrinkage to genuinely low-sample cards (< 3,000 games)
  // so 5k-game reliable augments on popular heroes are not invisibly pulled down vs static display.
  const extraPrior =
    stat && stat.games < 3000 && relative < 0.15
      ? Math.min(1200, median * 0.15 * (1 - relative / 0.15))
      : 0
  const calibrated = bundle.cnCalibratedWinRates?.[`augment:${heroId}:${id}`]
  const allRaw =
    extraPrior && stat
      ? calibrated === undefined
        ? smoothWinRate(stat.wins, stat.games, guide.hero.smoothedWinRate, 200 + extraPrior)
        : (calibrated * stat.games + guide.hero.smoothedWinRate * extraPrior) /
          (stat.games + extraPrior)
      : (stat?.smoothedWinRate ?? guide.hero.smoothedWinRate)

  // Gently blend top-5% high-band relative winrate lift when sample is trustworthy (games >= 150).
  const highRow = bundle.heroAugmentsHigh?.[heroId]?.find((entry) => entry[0] === id)
  const highHeroBase = bundle.heroBaseRatesHigh?.[heroId]
  let all = allRaw
  let highBandSignal: { highGames: number; highDelta: number; allDelta: number } | undefined
  if (
    stat &&
    bundle.meta.activeBand !== 'high' &&
    highRow &&
    highRow[1] >= 150 &&
    highHeroBase !== undefined
  ) {
    const highSmoothed = smoothWinRate(highRow[2], highRow[1], highHeroBase, 200)
    const highDelta = highSmoothed - highHeroBase
    const allDelta = allRaw - guide.hero.smoothedWinRate
    const highWeight = 0.3 * (highRow[1] / (highRow[1] + 300))
    all = Math.max(0.05, Math.min(0.95, allRaw + (highDelta - allDelta) * highWeight))
    highBandSignal = { highGames: highRow[1], highDelta, allDelta }
  }

  let rate = all
  let globalStageUsed = false
  if (row) {
    const weight = row[1] / (row[1] + 300)
    rate =
      all * (1 - weight) +
      cnRate(bundle, `stage:${heroId}:${stage}:${id}`, smoothWinRate(row[2], row[1], all)) * weight
  } else {
    const globalAgg = getGlobalStageAgg(bundle, id)
    if (globalAgg && globalAgg.totalGames >= 250) {
      const [sGames, sWins] = globalAgg.byStage[stage]
      if (sGames >= 80) {
        const overallWr = globalAgg.totalWins / globalAgg.totalGames
        const stageWr = smoothWinRate(sWins, sGames, overallWr, 120)
        const stageWeight = 0.35 * (sGames / (sGames + 200))
        const lift = Math.max(-0.025, Math.min(0.025, (stageWr - overallWr) * stageWeight))
        rate = Math.max(0.05, Math.min(0.95, all + lift))
        globalStageUsed = Math.abs(lift) >= 0.002
      }
    }
  }

  const rank = peers.findIndex((peer) => peer.augmentId === id)
  const label = { prismatic: '棱彩', gold: '黄金', silver: '白银' }[bundle.augments[id].rarity]
  return {
    baseline: rate * 100,
    hasStage: Boolean(row) || globalStageUsed,
    highBandSignal,
    rarityRank: rank >= 0 ? { rank: rank + 1, total: peers.length, label } : undefined
  }
}
