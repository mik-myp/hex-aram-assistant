import { describe, expect, it } from 'vitest'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { inferBuildRoute } from '../src/main/ai/playstyleEngine'
import { buildLegalItemPool } from '../src/main/ai/heroItemPool'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { updateItemAcquisitionOrder } from '../src/main/game/itemAcquisitionTracker'
import { buildRouteOptions } from '../src/main/ai/buildRouteOptions'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('v1.0.1 mid-match pivots and remaining slots', () => {
  it('lets the newest explicit transformation beat two old AD items, retaining every occupied slot', () => {
    const b = readSeedBundle(),
      s = makeGameState({
        myHeroId: '22',
        currentItemIds: ['3031', '3085'],
        pickedAugmentIds: ['1206', '1205'],
        currentLevel: 14
      })
    const advice = computeLocalTacticalAdvice(b, s, '22')
    expect(advice.route).toMatchObject({ style: 'AP', source: 'transformation' })
    expect(advice.route.warning).toContain('保留已有成装')
    expect(advice.dynamicBuildPlan.filter((row) => row.owned).map((row) => row.itemId)).toEqual(
      s.currentItemIds
    )
    expect(advice.dynamicBuildPlan.filter((row) => !row.owned)).toHaveLength(3)
    expect(
      computeLocalTacticalAdvice(
        b,
        { ...s, currentItemIds: ['3031', '3085', '3089', '3157', '6653'] },
        '22'
      ).dynamicBuildPlan.filter((row) => !row.owned)
    ).toHaveLength(0)
    expect(
      inferBuildRoute(b, { ...s, selectedArchetypeId: '22-route-ad-onhit' }, b.heroes['22']).source
    ).toBe('manual')
  })
  it('suggests a recent AP purchase or two AP components without automatic inventory-slot switching', () => {
    const b = readSeedBundle(),
      s = makeGameState({
        myHeroId: '22',
        currentItemIds: ['3031', '3085', '3089'],
        itemAcquisitionOrder: ['3089']
      })
    const route = inferBuildRoute(b, s, b.heroes['22'])
    expect(route.pivotSuggestion).toMatchObject({ targetStyle: 'AP', routeId: '22-route-ap' })
    expect(
      inferBuildRoute(b, { ...s, itemAcquisitionOrder: undefined }, b.heroes['22']).pivotSuggestion
    ).toBeUndefined()
    expect(
      inferBuildRoute(
        b,
        {
          ...s,
          currentItemIds: ['3031', '3085', '1058', '1026'],
          itemAcquisitionOrder: ['1058', '1026']
        },
        b.heroes['22']
      ).pivotSuggestion?.targetStyle
    ).toBe('AP')
    const core = Object.values(b.augments).find((a) => a.name === '巫师式思考')!
    expect(
      inferBuildRoute(
        b,
        { ...s, itemAcquisitionOrder: [], pickedAugmentIds: [core.id] },
        b.heroes['22']
      ).pivotSuggestion?.targetStyle
    ).toBe('AP')
  })
  it('tracks real acquisitions, ignores rearrangement, and resets chronology at a new match', () => {
    expect(updateItemAcquisitionOrder(undefined, [], ['3031'])).toEqual([])
    const observed = updateItemAcquisitionOrder([], ['3031'], ['3089', '3031'])
    expect(observed).toEqual(['3089'])
    expect(updateItemAcquisitionOrder(observed, ['3089', '3031'], ['3031', '3089'])).toEqual(
      observed
    )
    expect(updateItemAcquisitionOrder(observed, ['3031', '3089'], ['3031'])).toEqual([])
    expect(updateItemAcquisitionOrder(['1058'], ['1058'], ['1058', '1058'])).toEqual([
      '1058',
      '1058'
    ])
    expect(updateItemAcquisitionOrder(['1058', '1058'], ['1058', '1058'], ['1058'])).toEqual([
      '1058'
    ])
  })
  it('counts duplicate owned items separately and offers a voluntary real Duality route', () => {
    const b = readSeedBundle(),
      dual = Object.values(b.augments).find((row) => row.name === '物法皆修')!
    const s = makeGameState({
      myHeroId: '22',
      currentItemIds: ['3031', '3031'],
      pickedAugmentIds: [dual.id]
    })
    const advice = computeLocalTacticalAdvice(b, s, '22')
    expect(advice.dynamicBuildPlan.filter((row) => row.owned).map((row) => row.itemId)).toEqual([
      '3031',
      '3031'
    ])
    expect(advice.dynamicBuildPlan.filter((row) => !row.owned)).toHaveLength(3)
    expect(advice.route.pivotSuggestion).toMatchObject({
      targetStyle: 'AP',
      reason: expect.stringContaining('物法皆修')
    })
    expect(advice.route.style).toBe('AD_CRIT')
    b.heroBuildPaths!['22'] = [
      {
        id: 'disabled',
        style: 'TANK',
        label: 'disabled',
        games: 1000,
        wins: 500,
        coreItems: ['3084'],
        boots: [],
        laterItems: []
      }
    ]
    b.itemConstraints!['3084'].purchasable = false
    expect(buildRouteOptions(b, b.heroes['22'])).toEqual([])
  })
  it('does not convert a crit ADC for generic haste and only lists real build directions', () => {
    const b = readSeedBundle(),
      haste = Object.values(b.augments).find(
        (a) => a.tags.includes('haste') && !/终极|珠光|巫师|邪恶/.test(a.name)
      )!
    const s = makeGameState({ myHeroId: '51', pickedAugmentIds: [haste.id] })
    const advice = computeLocalTacticalAdvice(b, s, '51')
    expect(advice.route.style).not.toBe('AD_CASTER')
    expect(
      advice.availableArchetypes?.every(
        (row) =>
          row.id.includes('-route-') ||
          b.heroBuildPaths!['51'].some(
            (path) => path.id === row.id && !path.id.endsWith('-derived')
          )
      )
    ).toBe(true)
    const purchased = computeLocalTacticalAdvice(
      b,
      { ...s, currentItemIds: ['3031'], allyHeroIds: ['51', '22', '81', '145', '10'] },
      '51'
    )
    expect(purchased.route.source).toBe('items')
  })
  it('admits high-confidence bruiser and hybrid observations through pool and scoring legality', () => {
    const b = readSeedBundle()
    for (const [hero, style, ids] of [
      ['122', 'AD_CRIT', ['3053', '3065']],
      ['145', 'AD_ONHIT', ['3115', '3157']]
    ] as const) {
      b.heroItems[hero] = ids.map((id) => [id, 300, 165])
      const s = makeGameState({ myHeroId: hero, currentItemIds: ['3031'] }),
        ctx = analyzeMatchContext(b, s, hero)
      const pool = buildLegalItemPool(b, s, style)
      for (const id of ids) {
        expect(pool).toContain(id)
        expect(
          scoreDynamicItemPool({
            bundle: b,
            state: s,
            context: ctx,
            style,
            candidateIds: [id],
            take: 1
          })[0]?.itemId
        ).toBe(id)
      }
    }
  })
  it('ranks manual and preferred items by visible utility; only task equipment has hard priority', () => {
    const b = readSeedBundle(),
      s = makeGameState({ myHeroId: '22', currentItemIds: ['3031'] })
    const ctx = analyzeMatchContext(b, s, '22')
    const rows = scoreDynamicItemPool({
      bundle: b,
      state: s,
      context: {
        ...ctx,
        route: { ...ctx.route, source: 'manual', itemIds: ['3084'] },
        threatRadar: { ...ctx.threatRadar, enemyTankCount: 3 }
      },
      style: 'AD_ONHIT',
      candidateIds: ['3153', '3084', '3085'],
      preferredIds: ['3084'],
      contextualIds: ['3084'],
      take: 3
    })
    expect(rows.map((row) => row.score)).toEqual(
      [...rows.map((row) => row.score)].sort((a, b) => b - a)
    )
    const task = scoreDynamicItemPool({
      bundle: b,
      state: s,
      context: ctx,
      style: 'AD_ONHIT',
      candidateIds: ['3153', '3084'],
      requiredIds: ['3084'],
      take: 1
    })
    expect(task[0].itemId).toBe('3084')
  })
})
