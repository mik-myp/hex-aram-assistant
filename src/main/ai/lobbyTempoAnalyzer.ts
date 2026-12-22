import type { GameLiveState, HeroMeta, SeedBundle } from '@shared/types'
import { augmentEffect } from './augmentItemRules'
import { hasConfidentHeroItem } from './heroItemPool'
import { CLOSE_COMBAT_RANGED_IDS, type PlayerCombatProfile } from './teamCompAnalyzer'

const HP_STACK_AUGMENT_RE = /叠角龙|歌利亚巨人|钢化你心|坦克引擎|重量级打击手|尖端发明家/

/** Equipment and range describe this lobby; these are mechanism signals, not win rates. */
export function analyzeLobbyTempo(
  bundle: SeedBundle,
  state: GameLiveState,
  hero: HeroMeta | undefined,
  allies: PlayerCombatProfile[],
  enemies: PlayerCombatProfile[]
) {
  const forcedMelee = state.pickedAugmentIds.some(
    (id) => augmentEffect(bundle, id).rangeChange === 'melee'
  )
  const roleRange = hero?.roles.some((role) => ['tank', 'fighter', 'assassin'].includes(role))
    ? 175
    : 550
  const kayleRanged = hero?.id === '10' && state.currentLevel >= 6 ? 525 : undefined
  const selfRange = forcedMelee
    ? 125
    : (state.liveStats?.stats.attackRange ??
      kayleRanged ??
      (hero && bundle.heroCombatProfiles?.[hero.id]?.attackRange) ??
      roleRange)
  const selfShortRange = selfRange <= 350
  const hasHpAugment = state.pickedAugmentIds.some((id) =>
    HP_STACK_AUGMENT_RE.test(bundle.augments[id]?.name ?? '')
  )
  const selfHpStackEligible =
    selfShortRange ||
    Boolean(hero && CLOSE_COMBAT_RANGED_IDS.has(hero.id)) ||
    Boolean(hero && hasConfidentHeroItem(bundle, hero.id, '3084')) ||
    hasHpAugment ||
    state.currentItemIds.includes('3084')
  const enemyShortRangeCount = enemies.filter((p) => p.isShortRange).length
  const selfIndex = allies.findIndex((p) => p.heroId === hero?.id)
  const allyShortCount = allies.filter((p, index) =>
    index === selfIndex ? selfShortRange : p.isShortRange
  ).length
  const totalShortRangeCount = allyShortCount + enemyShortRangeCount
  const enemyHeartsteelCount = enemies.filter((p) => p.hasHeartsteel).length
  const meleeBrawlLobby =
    enemyShortRangeCount >= 3 || totalShortRangeCount >= 6 || enemyHeartsteelCount >= 2
  const enemyPokeCount = enemies.filter((p) => p.isPoke).length
  const heavyPokeLobby =
    !meleeBrawlLobby &&
    (enemyPokeCount >= 3 ||
      (enemies.length >= 4 && enemyShortRangeCount <= 1 && enemyPokeCount >= 2))
  return {
    selfShortRange,
    selfHpStackEligible,
    meleeBrawlLobby,
    heavyPokeLobby,
    enemyShortRangeCount,
    totalShortRangeCount,
    enemyHeartsteelCount
  }
}
