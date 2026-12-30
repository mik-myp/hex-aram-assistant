import { analyzeTeamComposition } from './teamCompAnalyzer'
import { analyzeEnemyControlThreats, type EnemyControlThreatProfile } from './controlThreats'
import { inferBuildRoute, inferItemCommitment } from './playstyleEngine'
import { analyzeLobbyTempo } from './lobbyTempoAnalyzer'
import type { BuildRouteDecision, EffectiveBuildStyle } from '@shared/types'
import type {
  AugmentMeta,
  EnemyPlayerLiveInfo,
  GameLiveState,
  HeroMeta,
  SeedBundle,
  ThreatRadar
} from '@shared/types'

export const HEAVY_HEAL_HERO_IDS = new Set([
  '8',
  '16',
  '19',
  '27',
  '36',
  '37',
  '50',
  '114',
  '141',
  '154',
  '223',
  '233',
  '266',
  '267',
  '350',
  '517',
  '777',
  '895'
])

export const HEAVY_POKE_HERO_IDS = new Set([
  '101',
  '115',
  '99',
  '126',
  '76',
  '110',
  '96',
  '910',
  '81',
  '161',
  '142',
  '45',
  '74',
  '143',
  '63',
  '30'
])

export const HEAVY_SHIELD_HERO_IDS = new Set([
  '40',
  '43',
  '117',
  '147',
  '497',
  '98',
  '223',
  '89',
  '111',
  '82',
  '875',
  '61',
  '16'
])

import { MANALESS_HERO_IDS } from './heroResources'
export { MANALESS_HERO_IDS } from './heroResources'

export const TANK_ITEMS = new Set([
  '3084',
  '3075',
  '2502',
  '3068',
  '3065',
  '2504',
  '3143',
  '3110',
  '3076',
  '3742',
  '6665'
])
export const ARMOR_ITEMS = new Set([
  '3075',
  '3143',
  '3110',
  '3068',
  '3742',
  '2502',
  '6333',
  '3157',
  '3026'
])
export const MR_ITEMS = new Set(['3065', '2504', '3102', '3156', '4401', '3091', '8020'])
export const HEAL_ITEMS = new Set(['3065', '2502', '6617', '3153', '3072', '6610'])
export const CRIT_ITEMS = new Set([
  '3031',
  '3094',
  '3085',
  '3046',
  '3036',
  '3033',
  '6676',
  '3032',
  '6675'
])
export const ONHIT_ITEMS = new Set(['3153', '3124', '3302', '6672', '3091', '3115'])
export const AP_ITEMS = new Set([
  '3118',
  '4645',
  '3089',
  '4646',
  '3135',
  '6653',
  '2503',
  '3116',
  '3157',
  '3165',
  '6655',
  '3102',
  '3152',
  '4628'
])
export const BURN_ITEMS = new Set(['6653', '2503', '3118'])

export type { EffectiveBuildStyle } from '@shared/types'
export type GamePhase = 'early' | 'mid' | 'late'

export interface GlobalMatchContext {
  team: ReturnType<typeof analyzeTeamComposition>
  controlThreats: EnemyControlThreatProfile
  selfShortRange: boolean
  selfHpStackEligible: boolean
  meleeBrawlLobby: boolean
  heavyPokeLobby: boolean
  myHero: HeroMeta | undefined
  allies: HeroMeta[]
  otherAllies: HeroMeta[]
  enemies: HeroMeta[]
  pickedMetas: AugmentMeta[]
  threatRadar: ThreatRadar
  fedBoss: EnemyPlayerLiveInfo | null
  fedBossHero: HeroMeta | null
  effectiveStyle: EffectiveBuildStyle
  route: BuildRouteDecision
  inferredFromItems: boolean
  isManalessHero: boolean
  gamePhase: GamePhase
  allyApCount: number
  allyAdCount: number
  allyTankCount: number
  allyHasNoTank: boolean
  enemyPokeThreat: number
  enemyShieldThreat: number
  enemyArmorStackers: number
  enemyMrStackers: number
  enemyCritThreats: number
  builtTankCount: number
  builtSupportCount: number
  builtApCount: number
  builtAdCritCount: number
  builtOnHitCount: number
  builtBurnCount: number
  builtAdCasterCount: number
}

export function analyzeMatchContext(
  bundle: SeedBundle,
  state: GameLiveState,
  heroId: string
): GlobalMatchContext {
  const myHero = bundle.heroes[heroId]
  const enemies = state.enemyHeroIds
    .map((id) => bundle.heroes[id])
    .filter((h): h is HeroMeta => Boolean(h))
  const allies = state.allyHeroIds
    .map((id) => bundle.heroes[id])
    .filter((h): h is HeroMeta => Boolean(h))

  let removedSelf = false
  const otherAllies = allies.filter((h) => {
    if (!removedSelf && h.id === heroId) {
      removedSelf = true
      return false
    }
    return true
  })

  const pickedMetas = state.pickedAugmentIds
    .map((id) => bundle.augments[id])
    .filter((x): x is AugmentMeta => Boolean(x))

  const route = inferBuildRoute(bundle, state, myHero || Object.values(bundle.heroes)[0])
  const team = analyzeTeamComposition(bundle, state, heroId, route.style)
  const controlThreats = analyzeEnemyControlThreats(bundle, team.enemies)
  const tempo = analyzeLobbyTempo(bundle, state, myHero, team.allies, team.enemies)
  const { allyApCount, allyAdCount, allyTankCount, allyHasNoTank } = team
  const enemyPokeThreat = team.enemies.filter((p) => p.isPoke).length
  const enemyShieldThreat = team.enemies.filter((p) => p.isShielder).length
  const enemyArmorStackers = team.enemies.filter((p) => p.armorStacker).length
  const enemyMrStackers = team.enemies.filter((p) => p.mrStacker).length
  const enemyCritThreats = team.enemies.filter((p) => p.isCrit).length
  const fedBoss =
    [...state.enemyPlayers]
      .filter((ep) => ep.kills >= 6 && ep.kills - ep.deaths >= 4)
      .sort((a, b) => b.kills - a.kills)[0] ?? null
  const fedBossHero = fedBoss ? bundle.heroes[fedBoss.heroId] || null : null
  const allyDamageWarning =
    team.allies.length < 4
      ? null
      : allyApCount >= 4
        ? '我方 4+ AP 偏法伤'
        : allyAdCount >= 4
          ? '我方纯物理菜刀队'
          : allyTankCount === 0
            ? '我方无坦克前排'
            : null
  const threatRadar: ThreatRadar = {
    enemyShortRangeCount: tempo.enemyShortRangeCount,
    totalShortRangeCount: tempo.totalShortRangeCount,
    enemyHeartsteelCount: tempo.enemyHeartsteelCount,
    meleeBrawlLobby: tempo.meleeBrawlLobby,
    heavyPokeLobby: tempo.heavyPokeLobby,
    enemyAdRatio: 1 - team.magicShare,
    enemyApRatio: team.magicShare,
    damageEstimateBasis: '英雄物法占比先验 + 实时装备金币估算，非实测伤害',
    enemyTankCount: team.enemies.filter((p) => p.style === 'TANK').length,
    enemyHealThreat: team.enemies.filter((p) => p.isHealer).length,
    enemyDiveThreat: team.enemies.filter((p) => p.isDive).length,
    enemyPokeThreat,
    enemyShieldThreat,
    enemyArmorStackers,
    enemyMrStackers,
    enemyHealthStackers: team.enemies.filter((p) => p.healthStacker).length,
    enemyCcThreat: team.enemies.filter(
      (p) => bundle.heroCombatProfiles?.[p.heroId]?.hasHardCc || p.hasEngage
    ).length,
    enemyReducibleCcCount: controlThreats.reducibleHardCcCount,
    ...(controlThreats.suppressionHeroNames.length > 0
      ? { enemySuppressionNames: controlThreats.suppressionHeroNames }
      : {}),
    enemyDisplacementHeavy: controlThreats.displacementHeavy,
    allyApCount,
    allyAdCount,
    allyTankCount,
    allyDamageWarning,
    allyAntiHealNames: team.allyAntiHealNames,
    allyAntiShieldNames: team.allyAntiShieldNames,
    allyHasStrongEnchanter: team.allyHasStrongEnchanter,
    allyHasNoEngage: team.allyHasNoEngage,
    allyFedCarryName: team.allyFedCarry?.name ?? null,
    killerWarning: team.killerWarning,
    armorFocus: team.resistanceFocus.armor,
    mrFocus: team.resistanceFocus.mr,
    fedBossHeroId: fedBoss?.heroId ?? null,
    fedBossKills: fedBoss?.kills ?? 0
  }

  const styleInfo = {
    ...inferItemCommitment(bundle, state.currentItemIds),
    route,
    effectiveStyle: route.style,
    inferredFromItems: route.source === 'items'
  }
  const level = state.currentLevel ?? 3
  const gamePhase: GamePhase = level <= 6 ? 'early' : level <= 10 ? 'mid' : 'late'

  return {
    selfShortRange: tempo.selfShortRange,
    selfHpStackEligible: tempo.selfHpStackEligible,
    meleeBrawlLobby: tempo.meleeBrawlLobby,
    heavyPokeLobby: tempo.heavyPokeLobby,
    team,
    controlThreats,
    myHero,
    allies,
    otherAllies,
    enemies,
    pickedMetas,
    threatRadar,
    fedBoss,
    fedBossHero,
    ...styleInfo,
    isManalessHero: Boolean(myHero && MANALESS_HERO_IDS.has(myHero.id)),
    gamePhase,
    allyApCount,
    allyAdCount,
    allyTankCount,
    allyHasNoTank,
    enemyPokeThreat,
    enemyShieldThreat,
    enemyArmorStackers,
    enemyMrStackers,
    enemyCritThreats
  }
}
