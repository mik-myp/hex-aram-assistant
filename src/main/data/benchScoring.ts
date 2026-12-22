import type { BenchSuggestion, HeroMeta, SeedBundle, UserPreferences } from '@shared/types'
import { defaultBuildStyle, ROUTE_LABELS } from '../ai/buildProfiles'
import { analyzeAllyTeamGaps, evaluateBenchHeroGapFit } from '../ai/allyTeamGapAnalyzer'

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
        primaryStyleLabel: ROUTE_LABELS[primaryStyle]
      }
    })
    .filter((x): x is Exclude<typeof x, null> => x !== null)
}
