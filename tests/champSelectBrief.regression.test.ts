import { describe, expect, it } from 'vitest'
import { buildChampSelectBrief } from '../src/main/ai/champSelectBrief'
import { ROUTE_LABELS } from '../src/main/ai/buildProfiles'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('champ-select quick brief', () => {
  it('builds distinct Ashe routes and only chase augments with positive, adequately sized samples', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'lcu-champ-select',
      myHeroId: '22',
      allyHeroIds: ['22', '12', '54', '16']
    })
    const guide = buildHeroDetailGuide(bundle, '22')
    const brief = buildChampSelectBrief(bundle, guide, analyzeMatchContext(bundle, state, '22'))!
    expect(brief.heroName).toBe('艾希')
    expect(brief.primaryStyleLabel).toBeTruthy()
    expect(brief.secondaryStyleLabel).toBeTruthy()
    expect(brief.primaryStyleLabel).not.toBe(brief.secondaryStyleLabel)
    for (const [rarity, picks] of Object.entries(brief.chaseAugments)) {
      const tierRows = (guide?.augments ?? []).filter(
        (row) =>
          bundle.augments[row.augmentId]?.rarity === rarity &&
          row.deltaWinRate > 0.005 &&
          row.verdict !== 'TRAP' &&
          !bundle.excludedAugmentIds?.includes(row.augmentId)
      )
      const cutoff = tierRows.some((row) => row.games >= 500) ? 500 : 200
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
      const state = makeGameState({
        connectionMode: 'lcu-champ-select',
        myHeroId: heroId,
        allyHeroIds: [heroId, '12', '54', '22']
      })
      return buildChampSelectBrief(
        bundle,
        buildHeroDetailGuide(bundle, heroId),
        analyzeMatchContext(bundle, state, heroId)
      )!
    }
    expect(briefFor('222')).toMatchObject({
      primaryStyleLabel: ROUTE_LABELS.AD_CRIT,
      secondaryStyleLabel: undefined
    })
    expect(briefFor('81')).toMatchObject({
      primaryStyleLabel: ROUTE_LABELS.AD_CASTER,
      secondaryStyleLabel: ROUTE_LABELS.AD_CRIT
    })
    expect(briefFor('16')).toMatchObject({
      primaryStyleLabel: ROUTE_LABELS.SUPPORT,
      secondaryStyleLabel: undefined
    })
  })

  it('formats all six observed modifiers only with a matching verified patch source', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ connectionMode: 'lcu-champ-select', myHeroId: '22' })
    const ctx = analyzeMatchContext(bundle, state, '22')
    bundle.heroModeModifiers = {
      '22': {
        damageDealt: 0.95,
        damageTaken: 1.05,
        healing: 0.9,
        shielding: 0.85,
        abilityHaste: -10,
        tenacity: 0.2
      }
    }
    const source = {
      source: 'https://example.test/observed-mode-modifiers',
      version: bundle.meta.patch,
      scope: 'ARAM balance modifiers',
      license: 'CC0-1.0'
    }
    const notice = () => buildChampSelectBrief(bundle, null, ctx)?.modeModifierNotice
    bundle.extensionSources = [source]
    expect(notice()).toBe('输出 -5% · 承伤 +5% · 治疗 -10% · 护盾 -15% · 急速 -10 · 韧性 +20%')
    bundle.extensionSources = [{ ...source, version: `${bundle.meta.patch}.1` }]
    expect(notice()).toContain('输出 -5%')
    bundle.extensionSources = [{ ...source, version: '0.0' }]
    expect(notice()).toBeUndefined()
    bundle.extensionSources = [{ ...source, scope: 'item statistics' }]
    expect(notice()).toBeUndefined()
    bundle.extensionSources = undefined
    expect(notice()).toBeUndefined()
  })

  it('omits defaults and avoids negative zero and fabricated absent modifiers', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ connectionMode: 'lcu-champ-select', myHeroId: '22' })
    const ctx = analyzeMatchContext(bundle, state, '22')
    bundle.extensionSources = [
      {
        source: 'https://example.test/observed-mode-modifiers',
        version: bundle.meta.patch,
        scope: 'mode modifier',
        license: 'CC0-1.0'
      }
    ]
    const notice = () => buildChampSelectBrief(bundle, null, ctx)?.modeModifierNotice
    bundle.heroModeModifiers = {
      '22': {
        damageDealt: 1,
        damageTaken: 1,
        healing: 1,
        shielding: 1,
        abilityHaste: 0,
        tenacity: 0
      }
    }
    expect(notice()).toBe('本版本无额外模式修正')
    bundle.heroModeModifiers['22'] = {
      damageDealt: 1,
      healing: 1.025,
      abilityHaste: 5,
      tenacity: -0.15
    }
    expect(notice()).toBe('治疗 +2.5% · 急速 +5 · 韧性 -15%')
    bundle.heroModeModifiers['22'] = { damageDealt: 0.9999999999999999, tenacity: 0 }
    expect(notice()).toBe('本版本无额外模式修正')
    bundle.heroModeModifiers['22'] = {}
    expect(notice()).toBeUndefined()
    bundle.heroModeModifiers['22'] = { damageDealt: Number.NaN, tenacity: Number.POSITIVE_INFINITY }
    expect(notice()).toBeUndefined()
    delete bundle.heroModeModifiers['22']
    expect(notice()).toBeUndefined()
    bundle.heroModeModifiers = undefined
    expect(notice()).toBeUndefined()
  })
})
