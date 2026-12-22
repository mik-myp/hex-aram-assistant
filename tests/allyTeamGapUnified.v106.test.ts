import { describe, expect, it } from 'vitest'
import {
  analyzeAllyTeamGaps,
  heroTeamCapability,
  heroMatchesTeamGap,
  evaluateBenchHeroGapFit
} from '../src/main/ai/allyTeamGapAnalyzer'
import { adviseTeamSwap } from '../src/main/ai/teamSwapAdvisor'
import { computeBenchSuggestions } from '../src/main/data/benchScoring'
import { buildChampSelectBrief } from '../src/main/ai/champSelectBrief'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import type { AllyTeamGapKind } from '../src/shared/types'

const seed = readSeedBundle()
const bundle = {
  ...seed,
  heroCombatProfiles: {
    ...seed.heroCombatProfiles,
    '36': { ...seed.heroCombatProfiles!['36'], hasHardCc: false }
  },
  heroes: Object.fromEntries(
    Object.entries(seed.heroes).map(([id, hero]) => [
      id,
      { ...hero, games: 1000, tier: 'T2' as const, smoothedWinRate: id === '32' ? 0.53 : 0.5 }
    ])
  )
}
const scenarios: [AllyTeamGapKind, string[], string[]][] = [
  ['frontline', ['22', '99', '81', '63', '67'], ['32', '111']],
  ['engage', ['36', '22', '99'], ['32', '111']],
  ['ad', ['12', '99', '63', '45', '16'], ['22', '51']],
  ['ap', ['12', '22', '51', '67'], ['63', '101']],
  ['waveclear-range', ['12', '32', '54', '24', '86'], ['22', '99']]
]

describe('v1.0.6 unified ally gap source', () => {
  it.each(scenarios)(
    'keeps bench badges and callout candidates identical for %s',
    (gap, allies, bench) => {
      const report = analyzeAllyTeamGaps(bundle, allies)
      expect(report.primaryGap).toBe(gap)
      const callout = adviseTeamSwap(bundle, { allyHeroIds: allies, benchHeroIds: bench })!
      const suggestions = computeBenchSuggestions(bundle, allies[0], allies, bench)
      expect(
        suggestions
          .filter((row) => row.matchedGap === gap)
          .map((row) => row.heroId)
          .sort()
      ).toEqual([...callout.candidateHeroIds].sort())
      for (const suggestion of suggestions) {
        expect(heroMatchesTeamGap(bundle, bundle.heroes[suggestion.heroId], gap)).toBe(true)
        expect(suggestion.shortTag).toMatch(/补/)
      }
      const state = makeGameState({
        connectionMode: 'lcu-champ-select',
        myHeroId: allies[0],
        allyHeroIds: allies,
        benchHeroIds: bench
      })
      const brief = buildChampSelectBrief(
        bundle,
        null,
        analyzeMatchContext(bundle, state, allies[0]),
        state
      )!
      expect(brief.teamCallout).toEqual(callout)
      expect(brief.compSummary.warning).toBeUndefined()
    }
  )

  it('distinguishes Mundo health from engage and excludes tanks/supports from AP damage', () => {
    expect(heroTeamCapability(bundle, bundle.heroes['36'])).toMatchObject({
      isTank: true,
      isEngageFrontline: false
    })
    expect(heroTeamCapability(bundle, bundle.heroes['32'])).toMatchObject({
      isTank: true,
      isAp: false,
      isEngageFrontline: true
    })
    expect(heroTeamCapability(bundle, bundle.heroes['16'])).toMatchObject({
      isAp: false,
      style: 'SUPPORT'
    })
    expect(analyzeAllyTeamGaps(bundle, ['32', '16', '99', '63']).needAd).toBe(false)
    expect(analyzeAllyTeamGaps(bundle, ['32', '16', '22', '51', '67']).needAp).toBe(true)
  })

  it('preserves sole-frontline swap integrity and tank replacement reasons', () => {
    const allies = ['32', '22', '51', '99', '63']
    const report = analyzeAllyTeamGaps(bundle, allies)
    const otherAllies = allies.slice(1).map((id) => bundle.heroes[id])
    expect(
      evaluateBenchHeroGapFit(bundle, bundle.heroes['81'], report, otherAllies, bundle.heroes['32'])
    ).toMatchObject({ breaksSoleFrontline: true, compBonus: -0.014, reasons: ['换后无前排'] })
    expect(
      evaluateBenchHeroGapFit(
        bundle,
        bundle.heroes['111'],
        report,
        otherAllies,
        bundle.heroes['32']
      ).reasons
    ).toContain('换后补前排')
  })

  it('requires four allies and genuinely ranged clearing for the fifth gap', () => {
    expect(analyzeAllyTeamGaps(bundle, ['12', '32', '54']).needWaveclearOrRange).toBe(false)
    expect(heroTeamCapability(bundle, bundle.heroes['32']).isWaveclearOrRange).toBe(false)
    expect(
      adviseTeamSwap(bundle, { allyHeroIds: scenarios[4][1], benchHeroIds: [] })?.headline
    ).toBe('全队偏短手缺清线，替补席暂无样本达标长手，注意果断开团')
  })
})
