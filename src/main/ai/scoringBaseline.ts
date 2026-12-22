import type { GameLiveState, HeroAugmentStat, HeroDetailGuide, SeedBundle } from '@shared/types'
import { smoothWinRate } from '../data/synergyEngine'
import { cnRate } from '../data/cnPriorCalibration'

export function currentAugmentStage(state: GameLiveState): '1' | '2' | '3' | '4' {
  const fallback =
    state.currentLevel >= 15 ? 4 : state.currentLevel >= 11 ? 3 : state.currentLevel >= 7 ? 2 : 1
  const pickedCount = Array.isArray(state.pickedAugmentIds) ? state.pickedAugmentIds.length : 0
  return String(Math.min(4, pickedCount > 0 ? pickedCount + 1 : fallback)) as '1' | '2' | '3' | '4'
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
  const extraPrior = relative < 0.15 ? median * 0.15 * (1 - relative / 0.15) : 0
  const calibrated = bundle.cnCalibratedWinRates?.[`augment:${heroId}:${id}`]
  const all =
    extraPrior && stat
      ? calibrated === undefined
        ? smoothWinRate(stat.wins, stat.games, guide.hero.smoothedWinRate, 200 + extraPrior)
        : (calibrated * stat.games + guide.hero.smoothedWinRate * extraPrior) /
          (stat.games + extraPrior)
      : (stat?.smoothedWinRate ?? guide.hero.smoothedWinRate)
  const weight = row ? row[1] / (row[1] + 300) : 0
  const rate = row
    ? all * (1 - weight) +
      cnRate(bundle, `stage:${heroId}:${stage}:${id}`, smoothWinRate(row[2], row[1], all)) * weight
    : all
  const rank = peers.findIndex((peer) => peer.augmentId === id)
  const label = { prismatic: '棱彩', gold: '黄金', silver: '白银' }[bundle.augments[id].rarity]
  return {
    baseline: rate * 100,
    hasStage: Boolean(row),
    rarityRank: rank >= 0 ? { rank: rank + 1, total: peers.length, label } : undefined
  }
}
