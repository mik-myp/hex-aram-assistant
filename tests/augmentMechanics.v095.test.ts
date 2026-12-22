import { describe, expect, it } from 'vitest'
import {
  AUGMENT_MECHANICS,
  AUGMENT_MECHANIC_ANCHORS,
  NEUTRAL_MECHANIC_AUGMENT_NAMES,
  NEUTRAL_MECHANIC_AUGMENT_REASONS,
  buildAugmentMechanicsIndex,
  deriveAugmentMechanics,
  measureMechanicsCoverage
} from '../src/main/ai/augmentMechanicsIndex'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import type { AugmentMechanic } from '../src/main/ai/augmentMechanicsIndex'

describe('v0.9.5 audited mechanics coverage', () => {
  it('matches every anchor and explicit neutral name exactly against the real seed', () => {
    const bundle = readSeedBundle(),
      names = new Set(Object.values(bundle.augments).map((augment) => augment.name))
    for (const name of Object.values(AUGMENT_MECHANIC_ANCHORS).flat())
      expect(names.has(name), name).toBe(true)
    expect(AUGMENT_MECHANIC_ANCHORS.critAttack).toContain('杀戮时间到了')
    expect(AUGMENT_MECHANIC_ANCHORS.critAttack).not.toContain('杀戮时间')
    for (const name of NEUTRAL_MECHANIC_AUGMENT_NAMES) {
      expect(names.has(name), name).toBe(true)
      expect(NEUTRAL_MECHANIC_AUGMENT_REASONS[name].length).toBeGreaterThan(4)
    }
  })
  it('maintains old coverage fields and exceeds 95% actionable coverage without inventing neutral vectors', () => {
    const bundle = readSeedBundle(),
      index = buildAugmentMechanicsIndex(bundle.augments)
    const coverage = measureMechanicsCoverage(index)
    expect(coverage.total).toBe(Object.keys(bundle.augments).length)
    expect(coverage.neutral).toBe(NEUTRAL_MECHANIC_AUGMENT_NAMES.size)
    expect(coverage.actionableTotal).toBe(coverage.total - coverage.neutral)
    expect(coverage.indexed).toBe(coverage.total - coverage.unindexedIds.length)
    expect(coverage.ratio).toBe(coverage.indexed / coverage.total)
    expect(coverage.minimum).toBe(Math.ceil(coverage.total * 0.78))
    expect(coverage.actionableRatio).toBeGreaterThanOrEqual(0.95)
    for (const [id, augment] of Object.entries(bundle.augments))
      if (NEUTRAL_MECHANIC_AUGMENT_NAMES.has(augment.name)) {
        expect(
          Object.values(index[id]).every((value) => value === 0),
          augment.name
        ).toBe(true)
        expect(coverage.unindexedActionableIds).not.toContain(id)
        expect(
          Object.values(
            deriveAugmentMechanics({
              ...augment,
              desc: '普攻、技能暴击、护甲、治疗',
              tags: ['tank', 'crit', 'haste']
            })
          ).every((value) => value === 0)
        ).toBe(true)
      }
    expect(measureMechanicsCoverage(buildAugmentMechanicsIndex({}))).toMatchObject({
      total: 0,
      neutral: 0,
      actionableTotal: 0,
      actionableRatio: 0,
      unindexedActionableIds: []
    })
    const neutral = bundle.augments['1243']
    expect(
      measureMechanicsCoverage(buildAugmentMechanicsIndex({ [neutral.id]: neutral }))
    ).toMatchObject({ indexed: 0, neutral: 1, actionableTotal: 0, actionableRatio: 0 })
  })
  it('covers every required combat/stat card using its declared mechanism rather than an economic tag', () => {
    const index = buildAugmentMechanicsIndex(readSeedBundle().augments)
    const expected: Record<string, AugmentMechanic[]> = {
      '1007': ['adScale'],
      '1097': ['apScale'],
      '3094': ['apScale'],
      '1390': ['apScale'],
      '1038': ['lethalityBurst'],
      '1079': ['onHitAttackSpeed', 'vampSustain'],
      '1149': ['healthScale', 'resistScale'],
      '1204': ['abilityHaste'],
      '1211': ['critAttack'],
      '1319': ['burnDot', 'healthScale', 'resistScale'],
      '1320': ['critAttack', 'lethalityBurst'],
      '1361': ['statConversion', 'healthScale'],
      '1416': ['onHitAttackSpeed'],
      '1072': ['abilityHaste'],
      '2054': ['abilityHaste'],
      '2111': ['sheenWeave'],
      '2129': ['abilityHaste'],
      '2009': ['onHitAttackSpeed', 'critAttack'],
      '2127': ['itemHaste'],
      '2139': ['healthScale', 'resistScale'],
      '2140': ['vampSustain'],
      '2141': ['healthScale', 'vampSustain'],
      '2143': ['healthScale', 'vampSustain']
    }
    for (const [id, dimensions] of Object.entries(expected))
      for (const dimension of dimensions) {
        expect(index[id][dimension], `${id}:${dimension}`).toBe(1)
      }
    expect(index['2127'].abilityHaste).toBe(0)
    expect(AUGMENT_MECHANICS).toHaveLength(16)
  })
})

describe('v0.9.5 restrained item mechanic scores', () => {
  function score(
    pickedAugmentIds: string[],
    itemId: string,
    preferred = false,
    empiricalFor?: string
  ) {
    const bundle = readSeedBundle()
    bundle.heroAugmentItems = {}
    if (empiricalFor)
      bundle.heroAugmentItems['22'] = {
        [empiricalFor]: [[itemId, bundle.items[itemId].name, 500, 500]]
      }
    const state = makeGameState({
      myHeroId: '22',
      pickedAugmentIds,
      currentItemIds: ['3075', '3143']
    })
    const context = analyzeMatchContext(bundle, state, '22')
    return scoreDynamicItemPool({
      bundle,
      state,
      context,
      style: 'AP',
      candidateIds: [itemId],
      priorityIds: [itemId],
      preferredIds: preferred ? [itemId] : [],
      take: 1
    })[0]
  }
  it('favors AP, on-hit/sustain, burn-tank and execute/crit equipment for their actual cards', () => {
    for (const [augment, good, unrelated] of [
      ['1390', '3089', '3031'],
      ['1079', '3153', '3089'],
      ['1319', '3068', '3031'],
      ['1320', '3031', '3089']
    ]) {
      expect(score([augment], good).weights.augment, augment).toBeGreaterThan(
        score([augment], unrelated).weights.augment
      )
    }
    expect(score(['1390'], '3089').weights.augment).toBeGreaterThan(0)
    expect(score(['1390'], '3089').weights.augment).toBeLessThan(10)
    expect(score(['1007'], '3031').weights.augment).toBeLessThan(10)
    expect(score(['1390'], '3089').weights.augment).toBeLessThan(
      score(['1048'], '3031', true).weights.augment
    )
  })
  it('gives every neutral card zero heuristic preference without preferred or empirical inputs', () => {
    const augments = readSeedBundle().augments
    for (const augment of Object.values(augments).filter((row) =>
      NEUTRAL_MECHANIC_AUGMENT_NAMES.has(row.name)
    )) {
      expect(score([augment.id], '3031').weights.augment, augment.name).toBe(0)
    }
    expect(score([], '3031').weights.augment).toBe(0)
  })
  it('preserves explicit preferences and independent empirical evidence for zero-vector cards', () => {
    const augments = readSeedBundle().augments
    for (const augment of Object.values(augments).filter((row) =>
      NEUTRAL_MECHANIC_AUGMENT_NAMES.has(row.name)
    )) {
      expect(score([augment.id], '3031', true).weights.augment, augment.name).toBe(12)
    }
    expect(score([], '3031', true).weights.augment).toBe(12)
    expect(score(['1390', '3081'], '3031', false, '3081').weights.augment).toBeGreaterThan(0)
    // Missing textual mechanics do not suppress independently observed actionable item evidence.
    expect(score(['2136'], '3031', false, '2136').weights.augment).toBeGreaterThan(0)
  })
  it('uses real-seed 3081 item observations while an unobserved 1243 stays neutral', () => {
    const bundle = readSeedBundle(),
      heroId = '1',
      itemId = '4646'
    const observed = bundle.heroAugmentItems[heroId]['3081'].find((row) => row[0] === itemId)!
    expect(bundle.augments['3081'].name).toBe('命运之武器')
    expect(observed[2]).toBeGreaterThanOrEqual(100)
    expect(observed[3] / observed[2]).toBeGreaterThan(bundle.heroes[heroId].smoothedWinRate)
    expect(bundle.heroAugmentItems[heroId]['1243']).toBeUndefined()
    const weight = (augmentId: string) => {
      const state = makeGameState({
        myHeroId: heroId,
        pickedAugmentIds: [augmentId],
        currentItemIds: ['3075', '3143']
      })
      const context = analyzeMatchContext(bundle, state, heroId)
      return scoreDynamicItemPool({
        bundle,
        state,
        context,
        style: 'AP',
        candidateIds: [itemId],
        take: 1
      })[0].weights.augment
    }
    expect(weight('3081')).toBeGreaterThan(0)
    expect(weight('1243')).toBe(0)
  })
  it('caps stacked AP/AD and mechanic effects at 38 and never displaces an explicitly bound core item', () => {
    const ids = Object.keys(readSeedBundle().augments)
    expect(score(ids, '3089', true).weights.augment).toBe(38)
    const bundle = readSeedBundle(),
      state = makeGameState({
        myHeroId: '22',
        pickedAugmentIds: ['1390'],
        currentItemIds: ['3075', '3143']
      }),
      context = analyzeMatchContext(bundle, state, '22')
    const result = scoreDynamicItemPool({
      bundle,
      state,
      context,
      style: 'AP',
      candidateIds: ['3089', '3031'],
      requiredIds: ['3031'],
      take: 2
    })
    expect(result[0].itemId).toBe('3031')
    expect(result.every((row) => row.weights.augment >= 0 && row.weights.augment <= 38)).toBe(true)
  })
})
