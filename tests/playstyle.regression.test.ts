import { describe, expect, it } from 'vitest'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { mapRawRecommendationTables } from '../src/main/data/recommendationTables'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { selectBoundFirstItem } from '../src/main/data/boundItemSelection'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('augment-first playstyle recommendations', () => {
  it('recognizes Ashe ability/ultimate play before items without assuming that haste means AP', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ myHeroId: '22', pickedAugmentIds: ['2087', '3055'] })
    const advice = computeLocalTacticalAdvice(bundle, state, '22')
    expect(advice.route.style).toBe('AD_CASTER')
    expect(advice.route.tempo).toBe('ultimate')
    expect(advice.route.source).toBe('augments')
    expect(advice.recommendedShoe?.itemId).toBe('3158')
    expect(advice.anvilFocus?.primary).toContain('技能急速')
    expect(advice.dynamicBuildPlan.some((s) => ['3124', '3031'].includes(s.itemId))).toBe(false)
  })

  it.each(['12', '54', '32'])(
    'can discover an AP route for hero %s before the first item',
    (heroId) => {
      const bundle = readSeedBundle()
      const state = makeGameState({ myHeroId: heroId, pickedAugmentIds: ['1205', '1030'] })
      const advice = computeLocalTacticalAdvice(bundle, state, heroId)
      expect(advice.route.style).toBe('AP')
      expect(advice.route.source).toBe('transformation')
      expect(advice.dynamicBuildPlan.some((s) => s.itemId === '3084')).toBe(false)
      expect(advice.anvilFocus?.primary).toContain('法术强度')
    }
  )

  it('keeps generic haste neutral but lets a confirmed conversion change future items after tank investment', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ myHeroId: '12', pickedAugmentIds: ['2087'] })
    expect(analyzeMatchContext(bundle, state, '12').effectiveStyle).toBe('TANK')
    const advice = computeLocalTacticalAdvice(
      bundle,
      {
        ...state,
        pickedAugmentIds: ['1205', '1030'],
        currentItemIds: ['3084', '2502']
      },
      '12'
    )
    expect(advice.route.style).toBe('AP')
    expect(advice.dynamicBuildPlan.filter((step) => step.owned).map((step) => step.itemId)).toEqual(
      ['3084', '2502']
    )
    expect(advice.route.warning).toContain('转型')
  })

  it('does not promote an ultimate route when Back to Basics seals R', () => {
    const bundle = readSeedBundle()
    const advice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        myHeroId: '22',
        pickedAugmentIds: ['1004', '1030'],
        candidateAugmentIds: ['3055']
      }),
      '22'
    )
    expect(advice.route.tempo).not.toBe('ultimate')
    expect(advice.route.warning).toContain('封禁 R')
    expect(advice.situationalCandidates[0].hasConflict).toBe(true)
    expect(advice.situationalCandidates[0].routePreview?.itemIds).toEqual([])
  })

  it('uses the manually locked route for items, shoes, planning context and anvils', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '12',
      selectedArchetypeId: '12-route-ap',
      allyHeroIds: ['12', '22', '110', '81']
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '12')
    expect(advice.route.style).toBe('AP')
    expect(analyzeMatchContext(bundle, state, '12').effectiveStyle).toBe('AP')
    expect(advice.recommendedShoe?.itemId).toBe('3020')
    expect(advice.anvilFocus?.primary).toContain('法术强度')
    expect(advice.dynamicBuildPlan[0]?.itemId).not.toBe('3084')
    expect(advice.threatRadar.allyTankCount).toBe(0)
    expect(advice.threatRadar.allyApCount).toBe(1)
    const withOtherBoots = computeLocalTacticalAdvice(
      bundle,
      { ...state, currentItemIds: ['3006'] },
      '12'
    )
    expect(withOtherBoots.recommendedShoe?.owned).toBe(false)
    expect(withOtherBoots.recommendedShoe?.reason).toContain('替换前评估成本')
  })

  it('blocks purchases for an open or unconfirmed offer and provides conditional previews only', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '12',
      isDead: true,
      currentGold: 10000,
      candidateAugmentIds: ['1205', '1030']
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '12')
    expect(advice.shopping.status).toBe('blocked')
    expect(advice.immediateNextItem).toBeNull()
    expect(advice.dynamicBuildPlan.every((s) => !s.affordableNow)).toBe(true)
    expect(
      advice.situationalCandidates.find((c) => c.augmentId === '1205')?.routePreview?.title
    ).toContain('AP')
    expect(state.pickedAugmentIds).toEqual([])
  })

  it('provides conservative item advice without requiring manual choice recording', () => {
    const bundle = readSeedBundle()
    const advice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '22',
        isDead: true
      }),
      '22'
    )
    expect(advice.shopping.status).toBe('ready')
    expect(advice.immediateNextItem).not.toBeNull()
    expect(advice.shopping.reason).toContain('尚无可靠')
  })

  it('keeps combat advice as a future plan and does not lock a route from cheap components alone', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '12',
      pickedAugmentIds: ['1205'],
      currentItemIds: ['1028'],
      currentGold: 10000,
      isDead: false,
      augmentSelection: { phase: 'confirmed', milestone: 3, offerId: 'confirmed', candidateIds: [] }
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '12')
    expect(advice.route.source).toBe('transformation')
    expect(advice.shopping.status).toBe('planning')
    expect(advice.immediateNextItem).toBeNull()
    expect(advice.dynamicBuildPlan.every((s) => !s.affordableNow)).toBe(true)
    expect(
      computeLocalTacticalAdvice(bundle, { ...state, isDead: true }, '12').immediateNextItem
    ).not.toBeNull()
  })

  it('keeps candidate scores independent of a locked route while updating conditional item previews', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '12',
      candidateAugmentIds: ['1030'],
      selectedArchetypeId: '12-route-ap'
    })
    const ap = computeLocalTacticalAdvice(bundle, state, '12').situationalCandidates[0]
    const tank = computeLocalTacticalAdvice(
      bundle,
      { ...state, selectedArchetypeId: '12-route-tank' },
      '12'
    ).situationalCandidates[0]
    expect(ap.ruleAdjustment).toBe(tank.ruleAdjustment)
    expect(ap.rankingScore).toBe(tank.rankingScore)
    expect(ap.isRecommendedPick).toBe(tank.isRecommendedPick)
    expect(ap.routePreview?.title).toContain('AP')
    expect(tank.routePreview?.style).toBe('TANK')
    expect(tank.routePreview?.itemIds).not.toEqual(ap.routePreview?.itemIds)
  })

  it('preserves conditional item styles and sample metadata through import and guide construction', () => {
    const bundle = readSeedBundle()
    Object.assign(
      bundle,
      mapRawRecommendationTables(
        {},
        {
          '22': {
            '3081': {
              items: [
                {
                  item: '4628',
                  name: '视界专注',
                  games: 200,
                  wins: 120,
                  style: 'AP',
                  style_holders: 800,
                  low_sample: true
                },
                {
                  item: '3153',
                  name: '破败',
                  games: 300,
                  wins: 180,
                  style: 'AD',
                  style_holders: 900,
                  low_sample: false
                }
              ]
            }
          }
        },
        {},
        bundle.items
      )
    )
    const rows = buildHeroDetailGuide(bundle, '22')?.augmentPivotBuilds.find(
      (p) => p.augmentId === '3081'
    )?.items
    expect(rows?.[0]).toMatchObject({ style: 'AP', styleHolders: 800, lowSample: true })
    expect(selectBoundFirstItem(rows, 'AP', bundle)?.itemId).not.toBe('4628')
    const advice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({ myHeroId: '22', pickedAugmentIds: ['3081'] }),
      '22'
    )
    expect(
      advice.dynamicBuildPlan
        .filter((step) => step.itemId === '4628')
        .every((step) => !step.reason.includes('首件参考'))
    ).toBe(true)
  })
})
