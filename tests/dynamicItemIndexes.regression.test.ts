import { describe, expect, it } from 'vitest'
import {
  AUGMENT_MECHANICS,
  AUGMENT_MECHANIC_ANCHORS,
  buildAugmentMechanicsIndex,
  measureMechanicsCoverage
} from '../src/main/ai/augmentMechanicsIndex'
import { AUGMENT_ITEM_FAMILIES } from '../src/main/ai/augmentItemSynergy'
import {
  ITEM_FEATURES,
  buildItemFeatureIndex,
  deriveItemFeatures
} from '../src/main/ai/itemFeatureIndex'
import type { AugmentMechanic } from '../src/main/ai/augmentMechanicsIndex'
import { readSeedBundle } from './helpers/regressionFixtures'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { canRecommendItem, itemConstraint } from '../src/main/ai/itemConstraints'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { itemFitsStyle } from '../src/main/data/boundItemSelection'
import { makeGameState } from './helpers/regressionFixtures'

describe('automatic item feature indexing', () => {
  it('indexes all bundled items from tags, descriptions, and measured constraints', () => {
    const bundle = readSeedBundle()
    const index = buildItemFeatureIndex(bundle)
    expect(Object.keys(index)).toHaveLength(Object.keys(bundle.items).length)
    expect(Object.keys(index['3089'])).toEqual([...ITEM_FEATURES])
    expect(index['3089'].ap).toBeGreaterThanOrEqual(0.85)
    expect(index['3089'].multiplierCap).toBeGreaterThanOrEqual(0.9)
    expect(index['3153'].ad).toBeGreaterThanOrEqual(0.85)
    expect(index['3153']).toMatchObject({ attackSpeed: 0.85, lifesteal: 0.85, maxHpDamage: 0.85 })
    expect(index['3153'].onHit).toBeGreaterThanOrEqual(0.85)
    expect(index['3075'].health).toBeGreaterThanOrEqual(0.85)
    expect(index['3075'].armor).toBeGreaterThanOrEqual(0.85)
    expect(index['3075'].antiHeal).toBeGreaterThanOrEqual(0.85)
    expect(index['3003'].ap).toBeGreaterThanOrEqual(0.85)
    expect(index['3003']).toMatchObject({ mana: 0.85, haste: 0.85 })
    expect(index['6653'].ap).toBeGreaterThanOrEqual(0.85)
    expect(index['6653']).toMatchObject({ burn: 0.85, maxHpDamage: 0.85 })
    expect(index['6653'].health).toBeGreaterThanOrEqual(0.85)
    expect(index['3157'].ap).toBeGreaterThanOrEqual(0.85)
    expect(index['3157']).toMatchObject({ activeOrProcCd: 0.55 })
    expect(index['3157'].armor).toBeGreaterThanOrEqual(0.85)
  })

  it('detects new item text and constraint signals without an ID-specific table', () => {
    const item = {
      id: 'future-item',
      name: '新装备',
      iconUrl: '',
      category: 'other',
      types: ['Damage', 'AttackSpeed'],
      totalGold: 2800,
      brief: '',
      fullDesc: '获得最大生命值。附带30%护甲穿透并穿透、摧毁护盾，造成最大生命值伤害。'
    }
    const vector = deriveItemFeatures(item, { purchasable: true, hp: 300, hasAntiHeal: true })
    expect(vector).toMatchObject({
      ad: 0.55,
      attackSpeed: 0.55,
      health: 1,
      armorPenPct: 0.85,
      antiShield: 0.85,
      maxHpDamage: 0.85,
      antiHeal: 1,
      standaloneStarter: 0.65
    })
  })

  it('reuses an index for an unchanged bundle and invalidates replaced source tables', () => {
    const bundle = readSeedBundle()
    const first = buildItemFeatureIndex(bundle)
    expect(buildItemFeatureIndex(bundle)).toBe(first)
    bundle.itemConstraints = { ...bundle.itemConstraints, '3089': { purchasable: true, ap: 200 } }
    expect(buildItemFeatureIndex(bundle)).not.toBe(first)
    expect(buildItemFeatureIndex(bundle)['3089'].ap).toBe(1)
  })
})

describe('dynamic item scoring regression fixes', () => {
  it('lets a non-family indexed augment mechanism change the baseline first item', () => {
    const bundle = readSeedBundle()
    const baselineId = 'baseline-test-item'
    const mechanicItemId = 'mechanic-test-item'
    const mechanicAugmentId = 'mechanic-test-augment'
    const baselineItem = {
      ...bundle.items['3031'],
      id: baselineId,
      name: '基础装备',
      types: ['Damage'],
      brief: '',
      fullDesc: '提升攻击力。',
      totalGold: 3600
    }
    const mechanicItem = {
      ...bundle.items['3036'],
      id: mechanicItemId,
      name: '机制协同装备',
      types: ['Damage', 'SpellDamage', 'CriticalStrike'],
      brief: '',
      fullDesc: '持续灼烧伤害',
      totalGold: 3600
    }
    bundle.items = { ...bundle.items, [baselineId]: baselineItem, [mechanicItemId]: mechanicItem }
    bundle.itemConstraints = {
      ...bundle.itemConstraints,
      [baselineId]: { purchasable: true, acquisition: 'shop' },
      [mechanicItemId]: { purchasable: true, acquisition: 'shop', ap: 100, ad: 100, hasCrit: true }
    }
    bundle.heroItems['22'] = [
      [baselineId, 100, 50],
      [mechanicItemId, 100, 50]
    ]
    const augment = {
      ...bundle.augments['1001'],
      id: mechanicAugmentId,
      name: '沃格勒特的巫师帽',
      desc: '技能可以造成暴击并造成持续灼烧伤害'
    }
    expect(AUGMENT_ITEM_FAMILIES.every((family) => !family.names.includes(augment.name))).toBe(true)
    bundle.augments = { ...bundle.augments, [mechanicAugmentId]: augment }
    const mechanicIndex = buildAugmentMechanicsIndex({ [augment.id]: augment })
    expect(mechanicIndex[augment.id].statConversion).toBe(1)
    const scoreFirst = (pickedAugmentIds: string[]) => {
      const state = makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '22',
        pickedAugmentIds
      })
      const context = analyzeMatchContext(bundle, state, '22')
      context.route = { ...context.route, source: 'hero-default', itemIds: [] }
      context.effectiveStyle = 'AD_CRIT'
      context.threatRadar.enemyTankCount = 1 // Neutral matchup: isolate mechanism utility from anti-squishy crit bonuses.
      return scoreDynamicItemPool({
        bundle,
        state,
        context,
        style: 'AD_CRIT',
        candidateIds: [baselineId, mechanicItemId],
        baselineIds: [baselineId, mechanicItemId],
        take: 2
      })
    }
    expect(itemFitsStyle(bundle, baselineId, 'AD_CRIT', true)).toBe(true)
    expect(itemFitsStyle(bundle, mechanicItemId, 'AD_CRIT', true)).toBe(true)
    expect(scoreFirst([])[0]?.itemId).toBe(baselineId)
    expect(scoreFirst([augment.id])[0]?.itemId).toBe(mechanicItemId)
    expect(
      scoreFirst([augment.id]).find((row) => row.itemId === mechanicItemId)?.weights.augment
    ).toBeGreaterThan(0)
  })

  it('forces quest/prismatic items out even when stored seed constraints claim they are purchasable', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ myHeroId: '517' })
    for (const id of ['994403', '223069']) {
      bundle.itemConstraints![id] = {
        ...bundle.itemConstraints?.[id],
        purchasable: true,
        acquisition: 'shop'
      }
      expect(itemConstraint(bundle, id)).toMatchObject({ purchasable: false, acquisition: 'quest' })
      expect(canRecommendItem(bundle, state, id)).toBe(false)
    }
  })

  it('adds magic penetration for AP-heavy allies and armor penetration for AD-heavy allies', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '101',
      currentItemIds: ['3075', '3143']
    })
    const context = analyzeMatchContext(bundle, state, '101')
    const score = (
      itemId: string,
      style: 'AP' | 'AD_CRIT',
      allyApCount: number,
      allyAdCount: number
    ) => {
      const tuned = { ...context, effectiveStyle: style, allyApCount, allyAdCount }
      return (
        scoreDynamicItemPool({
          bundle,
          state,
          context: tuned,
          style,
          candidateIds: [itemId],
          take: 1
        })[0]?.weights.ally ?? 0
      )
    }
    expect(score('3135', 'AP', 4, 0)).toBeGreaterThan(score('3135', 'AP', 3, 0))
    expect(score('3036', 'AD_CRIT', 0, 4)).toBeGreaterThan(score('3036', 'AD_CRIT', 0, 3))
  })

  it('filters style-incompatible candidates before slot selection so five legal items fill', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '101',
      currentItemIds: ['3075', '3143']
    })
    const context = analyzeMatchContext(bundle, state, '101')
    context.effectiveStyle = 'AP'
    context.threatRadar.enemyApRatio = 1
    context.threatRadar.enemyAdRatio = 0
    const candidates = ['3065', '2504', '3089', '6653', '3135', '3157', '3102']
    const results = scoreDynamicItemPool({
      bundle,
      state,
      context,
      style: 'AP',
      candidateIds: candidates,
      take: 5
    })
    expect(results).toHaveLength(5)
    expect(results.every((row) => itemFitsStyle(bundle, row.itemId, 'AP', true))).toBe(true)
  })
})

describe('16-dimensional augment mechanic index', () => {
  it('indexes at least 78% of the shipped augment catalog with measured coverage', () => {
    const bundle = readSeedBundle()
    const index = buildAugmentMechanicsIndex(bundle.augments)
    const coverage = measureMechanicsCoverage(index)
    expect(Object.keys(index)).toHaveLength(Object.keys(bundle.augments).length)
    expect(coverage.indexed).toBeGreaterThanOrEqual(coverage.minimum)
    expect(coverage.ratio).toBeGreaterThanOrEqual(0.78)
    expect(coverage.total).toBe(Object.keys(bundle.augments).length)
    for (const vector of Object.values(index))
      expect(Object.keys(vector)).toEqual([...AUGMENT_MECHANICS])
  })

  it('keeps every existing item-synergy family name as a high-confidence anchor', () => {
    const bundle = readSeedBundle()
    const familyDimensions: readonly (readonly AugmentMechanic[])[] = [
      ['itemHaste'],
      ['spellCrit'],
      ['critAttack'],
      ['burnDot'],
      ['manaScale'],
      ['abilityHaste'],
      ['healthScale', 'healShield', 'vampSustain'],
      ['onHitAttackSpeed'],
      ['sheenWeave'],
      ['statConversion'],
      ['abilityHaste', 'statConversion'],
      ['critAttack', 'statConversion']
    ]
    for (const [familyIndex, family] of AUGMENT_ITEM_FAMILIES.entries()) {
      const dimensions = familyDimensions[familyIndex]
      if (!dimensions) throw new Error(`missing dimension for family ${familyIndex}`)
      for (const name of family.names) {
        const augment = Object.values(bundle.augments).find((row) => row.name === name) ?? {
          ...bundle.augments['1001'],
          id: `anchor-${familyIndex}`,
          name
        }
        const vector = buildAugmentMechanicsIndex({ [augment.id]: augment })[augment.id]
        const normalized = name.replace(/[\s！!：:、，,。]/g, '')
        expect(
          AUGMENT_MECHANICS.some((key) =>
            AUGMENT_MECHANIC_ANCHORS[key].some(
              (anchor) => anchor.replace(/[\s！!：:、，,。]/g, '') === normalized
            )
          ),
          name
        ).toBe(true)
        expect(
          dimensions.some((dimension) => vector[dimension] === 1),
          name
        ).toBe(true)
      }
    }
  })

  it('extracts multiple independent signals and leaves unrelated cards unforced', () => {
    const bundle = readSeedBundle()
    const index = buildAugmentMechanicsIndex(bundle.augments)
    expect(index['1002']).toMatchObject({ itemHaste: 1, abilityHaste: 0.5 })
    expect(index['1048']).toMatchObject({ spellCrit: 1, critAttack: 0.5 })
    expect(index['1045']).toMatchObject({ burnDot: 1, abilityHaste: 0.8 })
    expect(index['1056'].manaScale).toBeGreaterThanOrEqual(0.8)
    expect(index['1038'].lethalityBurst).toBe(1)
  })
})
