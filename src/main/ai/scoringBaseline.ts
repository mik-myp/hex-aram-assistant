import type { GameLiveState, HeroAugmentStat, HeroDetailGuide, SeedBundle } from '@shared/types'
import { smoothWinRate } from '../data/synergyEngine'

/** Stage counts blend with the all-stage prior; no synthetic observations are created. */
export function scoringBaseline(bundle: SeedBundle, state: GameLiveState, heroId: string, id: string, guide: HeroDetailGuide, stat?: HeroAugmentStat) {
  const stage = String(state.currentLevel >= 15 ? 4 : state.currentLevel >= 11 ? 3 : state.currentLevel >= 7 ? 2 : 1) as '1' | '2' | '3' | '4'
  const row = bundle.heroAugmentStages?.[heroId]?.[stage]?.find(row => row[0] === id && row[1] >= 500)
  const all = stat?.smoothedWinRate ?? guide.hero.smoothedWinRate
  const weight = row ? row[1] / (row[1] + 1000) : 0
  const rate = row ? all * (1 - weight) + smoothWinRate(row[2], row[1], all) * weight : all
  const peers = guide.augments.filter(peer => !bundle.excludedAugmentIds?.includes(peer.augmentId) &&
    bundle.augments[peer.augmentId]?.rarity === bundle.augments[id]?.rarity)
  const rank = peers.findIndex(peer => peer.augmentId === id)
  const label = { prismatic: '棱彩', gold: '黄金', silver: '白银' }[bundle.augments[id].rarity]
  return { baseline: rate * 100, hasStage: Boolean(row),
    rarityRank: rank >= 0 ? { rank: rank + 1, total: peers.length, label } : undefined }
}
