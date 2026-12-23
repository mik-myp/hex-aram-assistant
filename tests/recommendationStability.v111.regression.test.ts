import { describe, expect, it } from 'vitest'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { defaultBuildStyle } from '../src/main/ai/buildProfiles'
import { augmentItemSynergy } from '../src/main/ai/augmentItemSynergy'
import { mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { cnOverlay } from './helpers/cnStatsFixtures'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('v1.1.1 cross-hero recommendation stability regressions', () => {
  it('keeps Yasuo and Yone in AD_CRIT after buying Rite of Ruin (123430) and never recommends AP mask directives', () => {
    const base = readSeedBundle()
    const overlay = cnOverlay(base.meta.patch)
    overlay.styleAugmentItems = {
      AP: {
        '1048': [['6653', 120, 72]],
        '1018': [['6653', 80, 48]],
        '1036': [['6653', 90, 54]]
      }
    }
    const bundle = mergeCnOverlayIntoBundle(base, overlay)

    for (const heroId of ['157', '777']) {
      for (const currentItemIds of [
        ['123430'],
        ['123430', '3031'],
        ['123430', '3153', '6333'],
        ['994403']
      ]) {
        const state = makeGameState({
          myHeroId: heroId,
          allyHeroIds: [heroId, '22', '53', '1', '81'],
          enemyHeroIds: ['86', '54', '99', '51', '236'],
          currentItemIds,
          candidateAugmentIds: ['1058', '1048', '1036', '1018']
        })
        const advice = computeLocalTacticalAdvice(bundle, state, heroId)
        expect(advice.route.style, `${heroId}:${currentItemIds.join(',')}`).toBe('AD_CRIT')
        expect(
          advice.dynamicBuildPlan.some((step) => ['6653', '3135', '3146'].includes(step.itemId))
        ).toBe(false)
        for (const candidate of advice.situationalCandidates) {
          expect(candidate.actionDirective ?? '').not.toMatch(/兰德里|面具|巫妖之祸|死亡之帽/)
        }
      }
    }
  })

  it('keeps Xin Zhao in AD_ONHIT after buying Dusk and Dawn (2510)', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '5',
      currentItemIds: ['2510']
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '5')
    expect(advice.route.style).toBe('AD_ONHIT')
    expect(
      advice.dynamicBuildPlan.some((step) => ['6653', '3135', '3089'].includes(step.itemId))
    ).toBe(false)
  })

  it('corrects non-MIXED default styles contradicted by top-3 observed items across the roster', () => {
    const bundle = readSeedBundle()
    expect(defaultBuildStyle(bundle.heroes['517'], bundle)).toBe('AP')
    expect(defaultBuildStyle(bundle.heroes['96'], bundle)).toBe('AD_ONHIT')
    expect(defaultBuildStyle(bundle.heroes['72'], bundle)).toBe('TANK')
    expect(defaultBuildStyle(bundle.heroes['19'], bundle)).not.toBe('AP')
  })

  it('never suggests Liandry (6653) for TANK burn augments or off-pool Terminus (3302) for pure-AD carries', () => {
    const bundle = readSeedBundle()
    const tankBurn = augmentItemSynergy(
      bundle,
      makeGameState({ myHeroId: '54', pickedAugmentIds: ['1036'] }),
      'TANK'
    )
    expect(tankBurn.some((row) => row.itemId === '6653')).toBe(false)

    for (const heroId of ['157', '51', '15', '18', '2']) {
      const advice = computeLocalTacticalAdvice(
        bundle,
        makeGameState({
          myHeroId: heroId,
          enemyHeroIds: ['86', '54', '36', '51', '236'],
          currentItemIds: []
        }),
        heroId
      )
      expect(
        advice.dynamicBuildPlan.some((step) => step.itemId === '3302'),
        `${heroId} should not recommend off-pool Terminus (3302)`
      ).toBe(false)
    }
  })

  it('preserves relative augment win-rate delta when CN overlay shifts hero baseline', () => {
    const base = readSeedBundle()
    const overlay = cnOverlay(base.meta.patch)
    overlay.matchesCount = 300
    overlay.playerSamples = 3000
    // Yasuo CN hero WR lower than seed; Jinx CN hero WR higher than seed
    overlay.heroes = {
      '157': [300, 160],
      '222': [220, 125]
    }
    overlay.heroAugments = {
      '157': [['1058', 50, 26]],
      '222': []
    }
    const baseYasuo = buildHeroDetailGuide(base, '157')!
    const fused = mergeCnOverlayIntoBundle(base, overlay)
    const fusedYasuo = buildHeroDetailGuide(fused, '157')!

    // Unobserved augment 1018 (<15 CN games) must keep its true deltaWinRate without fake +2% inflation.
    const before1018 = baseYasuo.augments.find((row) => row.augmentId === '1018')!
    const after1018 = fusedYasuo.augments.find((row) => row.augmentId === '1018')!
    expect(Math.abs(after1018.deltaWinRate - before1018.deltaWinRate)).toBeLessThan(0.002)

    // Jinx unobserved augments must not be pushed into fake TRAP verdicts when hero WR rises.
    const baseJinx = buildHeroDetailGuide(base, '222')!
    const fusedJinx = buildHeroDetailGuide(fused, '222')!
    const sampleAug = baseJinx.augments.find(
      (row) => row.games >= 5000 && row.deltaWinRate > -0.005
    )!
    const fusedSampleAug = fusedJinx.augments.find((row) => row.augmentId === sampleAug.augmentId)!
    expect(Math.abs(fusedSampleAug.deltaWinRate - sampleAug.deltaWinRate)).toBeLessThan(0.002)
  })

  it('does not give squishy crit-assassin fighters tank/burn team bonuses on Yasuo', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '157',
      allyHeroIds: ['157', '22', '51', '99', '81'],
      enemyHeroIds: ['86', '54', '36', '12', '236'],
      candidateAugmentIds: ['1018', '1036', '1058']
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '157')
    const colossus = advice.situationalCandidates.find((row) => row.augmentId === '1018')
    const burn = advice.situationalCandidates.find((row) => row.augmentId === '1036')
    expect(colossus?.situationReasons.join(' ')).not.toContain('缺少坦克前排')
    expect(colossus?.funSignal?.label ?? '').not.toContain('短手肉搏·易叠血')
    expect(burn?.situationReasons.join(' ')).not.toContain('针对敌方')
  })
})
