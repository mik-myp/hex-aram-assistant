import { describe, expect, it } from 'vitest'
import type { EffectiveBuildStyle } from '../src/shared/types'
import { AUGMENT_ITEM_FAMILIES, augmentItemSynergy } from '../src/main/ai/augmentItemSynergy'
import { canRecommendItem } from '../src/main/ai/itemConstraints'
import { defaultBuildStyle } from '../src/main/ai/buildProfiles'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { planDynamicItems } from '../src/main/ai/dynamicItemPlanner'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const scenarios: Array<[string, string, EffectiveBuildStyle, string[]]> = [
  ['尖端发明家', '12', 'TANK', ['3084', '6664', '2502']],
  ['珠光护手', '99', 'AP', ['4645', '4646', '3135']],
  ['炼狱导管', '63', 'AP', ['6653', '2503', '3116']],
  ['溢流', '99', 'AP', ['3003', '6657', '2503']],
  ['钢化你心', '12', 'TANK', ['3084', '3083', '2501', '3748']],
  ['双刀流', '22', 'AD_ONHIT', ['3153', '6672', '3124', '3302', '3091', '3085']],
  ['秘术冲拳', '99', 'AP', ['3100']],
  ['物理转魔法', '99', 'AP', ['4645', '3089', '3100']]
]
const augmentId = '990001'
function withAugment(name: string) {
  const bundle = readSeedBundle()
  bundle.augments[augmentId] = { ...bundle.augments['1205'], id: augmentId, name }
  return bundle
}
describe('single-augment equipment mechanism matrix', () => {
  it.each(scenarios)('activates %s with just one picked card', (name, heroId, style, ids) => {
    const bundle = withAugment(name)
    const state = makeGameState({ myHeroId: heroId, pickedAugmentIds: [augmentId] })
    const result = augmentItemSynergy(bundle, state, style)
    expect(result.length).toBeGreaterThan(0)
    expect(result.length).toBeLessThanOrEqual(2)
    expect(result.every((row) => ids.includes(row.itemId) && row.reason.includes(name))).toBe(true)
  })
  it('uses Bayesian conditional evidence from high samples and a smaller low-sample signal', () => {
    const bundle = withAugment('珠光护手')
    bundle.heroAugmentItems['99'] = { [augmentId]: [['4646', '风暴狂涌', 1000, 900]] }
    const state = makeGameState({ myHeroId: '99', pickedAugmentIds: [augmentId] })
    expect(augmentItemSynergy(bundle, state, 'AP')[0]).toMatchObject({
      itemId: '4646',
      reason: expect.stringContaining('1000场')
    })
    bundle.heroAugmentItems['99'][augmentId][0][4] = { lowSample: true }
    bundle.heroAugmentItems['99'][augmentId][0][2] = 20
    bundle.heroAugmentItems['99'][augmentId][0][3] = 17
    const lowSample = augmentItemSynergy(bundle, state, 'AP').find((row) =>
      row.reason.includes('条件装备观测')
    )
    expect(lowSample?.reason).toContain('低样本')
    expect(lowSample?.itemId).toBe('4646')
  })
  it('never asks for mana equipment on a manaless hero or a second sheen item', () => {
    const bundle = withAugment('溢流')
    const state = makeGameState({ myHeroId: '8', pickedAugmentIds: [augmentId] })
    expect(augmentItemSynergy(bundle, state, 'AP')).toEqual([])
    for (const id of ['3003', '3004', '3110', '3119', '6657', '2503'])
      expect(canRecommendItem(bundle, state, id)).toBe(false)
    bundle.augments[augmentId].name = '秘术冲拳'
    state.myHeroId = '99'
    state.currentItemIds = ['3078']
    expect(augmentItemSynergy(bundle, state, 'AP')).toEqual([])
  })
  it('never recommends ranged-only gear after melee transformation', () => {
    const bundle = withAugment('亮出你的剑')
    const state = makeGameState({ myHeroId: '22', pickedAugmentIds: [augmentId] })
    expect(canRecommendItem(bundle, state, '3085')).toBe(false)
  })
  it('injects at most two high priority items before ordinary cores', () => {
    const bundle = withAugment('尖端发明家')
    const state = makeGameState({ myHeroId: '12', pickedAugmentIds: [augmentId] })
    const ctx = analyzeMatchContext(bundle, state, '12')
    const expected = augmentItemSynergy(bundle, state, ctx.route.style)
    const plan = planDynamicItems(
      bundle,
      state,
      buildHeroDetailGuide(bundle, '12'),
      ctx
    ).dynamicBuildPlan
    expect(plan.slice(0, expected.length).map((row) => row.itemId)).toEqual(
      expected.map((row) => row.itemId)
    )
    expect(plan.slice(0, expected.length).every((row) => row.sourceTag === '海克斯变阵')).toBe(true)
  })
  it('validates every generated mechanism item for every bundled hero', () => {
    const bundle = withAugment('')
    for (const hero of Object.values(bundle.heroes))
      for (const family of AUGMENT_ITEM_FAMILIES) {
        bundle.augments[augmentId].name = family.names[0]
        const state = makeGameState({ myHeroId: hero.id, pickedAugmentIds: [augmentId] })
        const result = augmentItemSynergy(bundle, state, defaultBuildStyle(hero))
        const planned: string[] = []
        for (const row of result) {
          expect(
            canRecommendItem(bundle, state, row.itemId, planned),
            `${hero.id}:${family.names[0]}:${row.itemId}`
          ).toBe(true)
          planned.push(row.itemId)
        }
        expect(new Set(planned).size).toBe(planned.length)
        expect(planned.length).toBeLessThanOrEqual(2)
      }
  })
})
