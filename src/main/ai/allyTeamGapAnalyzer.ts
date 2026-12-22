import type { AllyTeamGapKind, HeroMeta, SeedBundle } from '@shared/types'
import type { AllyPlayerLiveInfo, LiveTeamPlayer } from '@shared/teamTypes'
import { playerCombatProfile } from './teamCompAnalyzer'

export type { AllyTeamGapKind } from '@shared/types'

export interface HeroTeamCapability {
  heroId: string
  style: ReturnType<typeof playerCombatProfile>['style']
  isTank: boolean
  isFrontline: boolean
  isEngageFrontline: boolean
  isAd: boolean
  isAp: boolean
  isWaveclearOrRange: boolean
}

export interface AllyTeamGapReport {
  allyCount: number
  capabilities: HeroTeamCapability[]
  needFrontline: boolean
  needEngage: boolean
  needAd: boolean
  needAp: boolean
  needWaveclearOrRange: boolean
  priority: AllyTeamGapKind[]
  primaryGap?: AllyTeamGapKind
}

export interface BenchHeroGapEvaluation {
  matchedGap?: AllyTeamGapKind
  breaksSoleFrontline: boolean
  compBonus: number
  reasons: string[]
}

const GAP_PRIORITY: AllyTeamGapKind[] = ['frontline', 'engage', 'ad', 'ap', 'waveclear-range']

function playerForHero(
  players: readonly LiveTeamPlayer[],
  heroId: string,
  used: Set<number>
): LiveTeamPlayer | undefined {
  const index = players.findIndex(
    (player, candidateIndex) => !used.has(candidateIndex) && player.heroId === heroId
  )
  if (index < 0) return undefined
  used.add(index)
  return players[index]
}

export function heroTeamCapability(
  bundle: SeedBundle,
  hero: HeroMeta,
  player?: LiveTeamPlayer
): HeroTeamCapability {
  const profile = playerCombatProfile(bundle, hero, player)
  const hasHardCc = bundle.heroCombatProfiles?.[hero.id]?.hasHardCc === true
  const isTank = profile.style === 'TANK'
  const isFrontline = isTank || (hero.roles.includes('fighter') && (profile.hasEngage || hasHardCc))
  return {
    heroId: hero.id,
    style: profile.style,
    isTank,
    isFrontline,
    isEngageFrontline: isFrontline && (profile.hasEngage || hasHardCc),
    isAd: profile.style === 'AD',
    isAp: profile.style === 'AP',
    isWaveclearOrRange:
      profile.attackRange >= 500 &&
      (profile.isPoke ||
        hero.roles.includes('marksman') ||
        (hero.roles.includes('mage') && profile.style !== 'SUPPORT'))
  }
}

export function analyzeAllyTeamGaps(
  bundle: SeedBundle,
  allyHeroIds: readonly string[],
  options: { excludeHeroId?: string | null; allyPlayers?: readonly AllyPlayerLiveInfo[] } = {}
): AllyTeamGapReport {
  let skippedSelf = false
  const ids = allyHeroIds.filter((heroId) => {
    if (!skippedSelf && options.excludeHeroId && heroId === options.excludeHeroId) {
      skippedSelf = true
      return false
    }
    return true
  })
  const used = new Set<number>()
  const capabilities = ids.flatMap((heroId) => {
    const hero = bundle.heroes[heroId]
    if (!hero) return []
    const player = options.allyPlayers
      ? playerForHero(options.allyPlayers, heroId, used)
      : undefined
    return [heroTeamCapability(bundle, hero, player)]
  })
  const allyCount = capabilities.length
  const tankCount = capabilities.filter((capability) => capability.isTank).length
  const engageCount = capabilities.filter((capability) => capability.isEngageFrontline).length
  const adCount = capabilities.filter((capability) => capability.isAd).length
  const apCount = capabilities.filter((capability) => capability.isAp).length
  const waveclearOrRangeCount = capabilities.filter(
    (capability) => capability.isWaveclearOrRange
  ).length
  const needFrontline = allyCount >= 2 && tankCount === 0
  const needEngage = allyCount >= 2 && tankCount > 0 && engageCount === 0
  const needAd = allyCount >= 2 && (apCount >= 4 || (apCount >= 3 && adCount === 0))
  const needAp = allyCount >= 2 && (adCount >= 4 || (adCount >= 3 && apCount === 0))
  const needWaveclearOrRange = allyCount >= 4 && waveclearOrRangeCount === 0
  const priority = GAP_PRIORITY.filter((gap) =>
    gap === 'frontline'
      ? needFrontline
      : gap === 'engage'
        ? needEngage
        : gap === 'ad'
          ? needAd
          : gap === 'ap'
            ? needAp
            : needWaveclearOrRange
  )
  return {
    allyCount,
    capabilities,
    needFrontline,
    needEngage,
    needAd,
    needAp,
    needWaveclearOrRange,
    priority,
    primaryGap: priority[0]
  }
}

export function heroMatchesTeamGap(
  bundle: SeedBundle,
  hero: HeroMeta,
  gap: AllyTeamGapKind,
  player?: LiveTeamPlayer
): boolean {
  const capability = heroTeamCapability(bundle, hero, player)
  if (gap === 'frontline') return capability.isFrontline
  if (gap === 'engage') return capability.isEngageFrontline
  if (gap === 'ad') return capability.isAd
  if (gap === 'ap') return capability.isAp
  return capability.isWaveclearOrRange
}

export function evaluateBenchHeroGapFit(
  bundle: SeedBundle,
  hero: HeroMeta,
  report: AllyTeamGapReport,
  otherAllies: readonly HeroMeta[],
  myHero?: HeroMeta | null
): BenchHeroGapEvaluation {
  const reasons: string[] = []
  let compBonus = 0
  const matchedGap = report.priority.find((gap) => heroMatchesTeamGap(bundle, hero, gap))
  const otherHasTank = otherAllies.some((ally) => heroTeamCapability(bundle, ally).isTank)
  const breaksSoleFrontline = Boolean(
    myHero &&
    heroTeamCapability(bundle, myHero).isTank &&
    !otherHasTank &&
    otherAllies.length >= 3 &&
    !heroTeamCapability(bundle, hero).isTank
  )
  if (matchedGap) {
    const reason =
      matchedGap === 'frontline'
        ? '换后补前排'
        : matchedGap === 'engage'
          ? '换后补开团'
          : matchedGap === 'ad'
            ? '缺AD补物理'
            : matchedGap === 'ap'
              ? '菜刀补法伤'
              : '补手长清线'
    reasons.push(reason)
    compBonus +=
      matchedGap === 'frontline' || matchedGap === 'engage'
        ? 0.022
        : matchedGap === 'waveclear-range'
          ? 0.012
          : 0.02
  }
  if (breaksSoleFrontline) {
    reasons.push('换后无前排')
    compBonus -= 0.014
  } else if (
    !matchedGap &&
    !otherHasTank &&
    heroTeamCapability(bundle, hero).isTank &&
    otherAllies.length >= 3
  ) {
    reasons.push('换后补前排')
    compBonus += 0.022
  }
  return { matchedGap, breaksSoleFrontline, compBonus, reasons }
}
