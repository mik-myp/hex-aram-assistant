import type { BenchSuggestion, HeroMeta, SeedBundle, UserPreferences } from '@shared/types'
import { defaultBuildStyle, ROUTE_LABELS } from '../ai/buildProfiles'
import {
  analyzeAllyTeamGaps,
  evaluateBenchHeroGapFit,
  heroTeamCapability,
  type AllyTeamGapReport
} from '../ai/allyTeamGapAnalyzer'

const TIER_ORDER: Record<HeroMeta['tier'], number> = {
  T0: 0,
  T1: 1,
  T2: 2,
  T3: 3,
  T4: 4
}

function buildBenchSwapImpact(params: {
  bundle: SeedBundle
  candidate: HeroMeta
  myHero: HeroMeta | null
  otherAllies: readonly HeroMeta[]
  beforeReport: AllyTeamGapReport
  delta: number
  isFavorite: boolean
  isMayhemBonusHero: boolean
}): { gains: string[]; losses: string[] } | undefined {
  const {
    bundle,
    candidate,
    myHero,
    otherAllies,
    beforeReport,
    delta,
    isFavorite,
    isMayhemBonusHero
  } = params
  const gains: string[] = []
  const losses: string[] = []
  const afterTeamIds = [...otherAllies.map((ally) => ally.id), candidate.id]
  const afterReport = analyzeAllyTeamGaps(bundle, afterTeamIds)

  if (beforeReport.needFrontline && !afterReport.needFrontline) gains.push('补足团队前排')
  else if (beforeReport.needEngage && !afterReport.needEngage) gains.push('补足先手开团')
  if (beforeReport.needAd && !afterReport.needAd) gains.push('补足物理输出')
  if (beforeReport.needAp && !afterReport.needAp) gains.push('补足法术输出')
  if (beforeReport.needWaveclearOrRange && !afterReport.needWaveclearOrRange) {
    gains.push('补足手长清线')
  }
  if (beforeReport.needSustained && !afterReport.needSustained && gains.length < 3) {
    gains.push('补足持续输出')
  }
  if (beforeReport.needProtection && !afterReport.needProtection && gains.length < 3) {
    gains.push('补足团队保护')
  }

  if (myHero) {
    if (delta >= 0.015) gains.push(`胜率 +${(delta * 100).toFixed(1)}pp`)
    if (TIER_ORDER[candidate.tier] < TIER_ORDER[myHero.tier] && gains.length < 3) {
      gains.push(`梯队 ${myHero.tier}→${candidate.tier}`)
    }
  }
  if (isFavorite && gains.length < 3) gains.push('本命英雄')
  else if (isMayhemBonusHero && gains.length < 2) gains.push('海斗版本红利')

  if (myHero) {
    const outCap = heroTeamCapability(bundle, myHero)
    const inCap = heroTeamCapability(bundle, candidate)
    const otherCaps = otherAllies.map((ally) => heroTeamCapability(bundle, ally))
    const otherHasTank = otherCaps.some((cap) => cap.isTank)
    const otherHasAd = otherCaps.some((cap) => cap.isAd)
    const otherHasAp = otherCaps.some((cap) => cap.isAp)

    if (
      (!beforeReport.needFrontline && afterReport.needFrontline) ||
      (outCap.isTank && !inCap.isTank && !otherHasTank && otherAllies.length >= 1)
    ) {
      losses.push('失去队内唯一前排')
    } else if (!beforeReport.needEngage && afterReport.needEngage) {
      losses.push('失去团队先手开团')
    }
    if (
      (!beforeReport.needAd && afterReport.needAd) ||
      (outCap.isAd && !inCap.isAd && !otherHasAd && otherAllies.length >= 2)
    ) {
      losses.push('失去队内唯一物理输出')
    }
    if (
      (!beforeReport.needAp && afterReport.needAp) ||
      (outCap.isAp && !inCap.isAp && !otherHasAp && otherAllies.length >= 2)
    ) {
      losses.push('失去队内唯一法术输出')
    }
    if (!beforeReport.needWaveclearOrRange && afterReport.needWaveclearOrRange) {
      losses.push('失去唯一手长清线')
    }
    if (delta <= -0.015) losses.push(`胜率 ${(delta * 100).toFixed(1)}pp`)
    if (myHero.tier === 'T0' && candidate.tier !== 'T0' && losses.length < 3) {
      losses.push(`放弃 T0 ${myHero.name}`)
    }
  }

  const trimmedGains = gains.slice(0, 3)
  const trimmedLosses = losses.slice(0, 3)
  if (trimmedGains.length === 0 && trimmedLosses.length === 0) return undefined
  return { gains: trimmedGains, losses: trimmedLosses }
}

const MAYHEM_DIVIDEND_HERO_IDS = new Set([
  '10', // Kayle
  '157', // Yasuo
  '4', // TwistedFate
  '114', // Fiora
  '200', // Belveth
  '5', // XinZhao
  '223', // TahmKench
  '887', // Gwen
  '526', // Rell
  '67', // Vayne
  '24', // Jax
  '11' // MasterYi
])

export function computeBenchSuggestions(
  bundle: SeedBundle,
  myHeroId: string | null,
  allyHeroIds: string[],
  benchHeroIds: string[],
  prefs?: UserPreferences
): BenchSuggestion[] {
  if (benchHeroIds.length === 0) return []
  const myHero = myHeroId ? bundle.heroes[myHeroId] : null
  const myWr = myHero ? myHero.smoothedWinRate : 0.5
  const favSet = new Set(prefs?.favoriteHeroIds || [])

  // Exclude the player's current champion so comp balance evaluates the ACTUAL post-swap 5-man team!
  let removedSelf = false
  const otherAllies = allyHeroIds
    .filter((id) => {
      if (!removedSelf && myHeroId && id === myHeroId) {
        removedSelf = true
        return false
      }
      return true
    })
    .map((id) => bundle.heroes[id])
    .filter((h): h is HeroMeta => Boolean(h))

  const teamReport = analyzeAllyTeamGaps(bundle, allyHeroIds)

  return benchHeroIds
    .map((id, benchIndex) => {
      const h = bundle.heroes[id]
      if (!h) return null
      const delta = h.smoothedWinRate - myWr
      const isFavorite = favSet.has(id)
      const isMayhemBonusHero =
        MAYHEM_DIVIDEND_HERO_IDS.has(id) || (h.tier === 'T0' && h.smoothedWinRate >= 0.545)

      const reasons: string[] = []
      let shortTag = `${h.tier}`
      if (isFavorite) {
        reasons.push('★ 本命收藏')
        shortTag = '★ 本命必拿'
      }
      if (isMayhemBonusHero) {
        reasons.push('海斗版本红利')
        if (!isFavorite) shortTag = '👑 海斗战神'
      } else if (h.tier === 'T0' || h.tier === 'T1') {
        reasons.push(`版本 ${h.tier}`)
        if (!isFavorite) shortTag = `${h.tier} 强势`
      }

      const gapFit = evaluateBenchHeroGapFit(bundle, h, teamReport, otherAllies, myHero)
      reasons.push(...gapFit.reasons)
      const compBonus = gapFit.compBonus
      if (!isFavorite && !isMayhemBonusHero && gapFit.matchedGap) {
        shortTag =
          gapFit.matchedGap === 'frontline'
            ? '补前排'
            : gapFit.matchedGap === 'engage'
              ? '补开团'
              : gapFit.matchedGap === 'ad'
                ? '补关键AD'
                : gapFit.matchedGap === 'ap'
                  ? '补关键AP'
                  : '补手长清线'
      }

      if (reasons.length === 0) {
        reasons.push(`胜率 ${(h.smoothedWinRate * 100).toFixed(1)}%`)
      }

      const score = h.smoothedWinRate + (isFavorite ? 0.045 : 0) + compBonus
      const primaryStyle = defaultBuildStyle(h, bundle)
      const swapImpact = buildBenchSwapImpact({
        bundle,
        candidate: h,
        myHero,
        otherAllies,
        beforeReport: teamReport,
        delta,
        isFavorite,
        isMayhemBonusHero
      })

      return {
        heroId: id,
        benchIndex,
        tier: h.tier,
        winRate: h.smoothedWinRate,
        deltaVsCurrent: Number(delta.toFixed(4)),
        isFavorite,
        isMayhemBonusHero,
        score: Number(score.toFixed(4)),
        shortTag,
        reason: reasons.join(' · '),
        ...(gapFit.matchedGap ? { matchedGap: gapFit.matchedGap } : {}),
        primaryStyleLabel: ROUTE_LABELS[primaryStyle],
        ...(swapImpact ? { swapImpact } : {})
      }
    })
    .filter((x): x is Exclude<typeof x, null> => x !== null)
}
