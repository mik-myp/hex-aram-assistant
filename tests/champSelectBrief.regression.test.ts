import { describe, expect, it } from 'vitest'
import { buildChampSelectBrief } from '../src/main/ai/champSelectBrief'
import { ROUTE_LABELS } from '../src/main/ai/buildProfiles'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('champ-select quick brief', () => {
  it('builds distinct Ashe routes and only chase augments with positive, adequately sized samples', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ connectionMode: 'lcu-champ-select', myHeroId: '22', allyHeroIds: ['22', '12', '54', '16'] })
    const guide = buildHeroDetailGuide(bundle, '22')
    const brief = buildChampSelectBrief(bundle, guide, analyzeMatchContext(bundle, state, '22'))!
    expect(brief.heroName).toBe('艾希')
    expect(brief.primaryStyleLabel).toBeTruthy()
    expect(brief.secondaryStyleLabel).toBeTruthy()
    expect(brief.primaryStyleLabel).not.toBe(brief.secondaryStyleLabel)
    for (const [rarity, picks] of Object.entries(brief.chaseAugments)) {
      const tierRows = (guide?.augments ?? []).filter(row => bundle.augments[row.augmentId]?.rarity === rarity &&
        row.deltaWinRate > 0.005 && row.verdict !== 'TRAP' && !bundle.excludedAugmentIds?.includes(row.augmentId))
      const cutoff = tierRows.some(row => row.games >= 500) ? 500 : 200
      expect(picks.length).toBeLessThanOrEqual(2)
      for (const pick of picks) {
        expect(bundle.excludedAugmentIds ?? []).not.toContain(pick.augmentId)
        expect(pick.deltaWinRate).toBeGreaterThan(0.005)
        expect(pick.games).toBeGreaterThanOrEqual(cutoff)
      }
    }
    expect(brief.skillOrder).toMatch(/^[QWE] > [QWE] > [QWE]$/)
    expect(brief.skillOrderNotice).toBe('通用模式兜底')
  })

  it('ignores derived high-sample paths and normalizes support paths for Jinx, Ezreal and Soraka', () => {
    const bundle = readSeedBundle()
    const briefFor = (heroId: string) => {
      const state = makeGameState({ connectionMode: 'lcu-champ-select', myHeroId: heroId, allyHeroIds: [heroId, '12', '54', '22'] })
      return buildChampSelectBrief(bundle, buildHeroDetailGuide(bundle, heroId), analyzeMatchContext(bundle, state, heroId))!
    }
    expect(briefFor('222')).toMatchObject({ primaryStyleLabel: ROUTE_LABELS.AD_CRIT, secondaryStyleLabel: undefined })
    expect(briefFor('81')).toMatchObject({ primaryStyleLabel: ROUTE_LABELS.AD_CASTER, secondaryStyleLabel: ROUTE_LABELS.AD_CRIT })
    expect(briefFor('16')).toMatchObject({ primaryStyleLabel: ROUTE_LABELS.SUPPORT, secondaryStyleLabel: undefined })
  })
})
