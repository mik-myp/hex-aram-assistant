import { describe, expect, it } from 'vitest'
import { buildSeedMechanics } from '../src/shared/seedMechanics'
import {
  canRecommendItem,
  itemConstraint,
  ownsItemOrEvolution
} from '../src/main/ai/itemConstraints'
import { augmentEffect } from '../src/main/ai/augmentItemRules'
import { itemToAugmentSynergy } from '../src/main/ai/itemToAugmentSynergy'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import type { SeedBundle } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

// Patch 16.24 acceptance data, independent of the implementation's shared constants.
const groups: Record<string, readonly string[]> = {
  sheen: ['3057', '2510', '3078', '3100', '3508', '6662'],
  hydra: ['3077', '3074', '3748', '6631', '6698'],
  lifeline: ['3155', '3156', '3053', '6673', '3003', '3040', '2525'],
  tear: ['3070', '3003', '3040', '3004', '3042', '3119', '3121', '2526', '2530'],
  immolate: ['6660', '3068', '6664', '223069'],
  lastwhisper: ['3035', '3036', '3033', '6694', '3302', '3071', '447118'],
  voidpen: ['4630', '3135', '3137', '8010', '3302'],
  quicksilver: ['3140', '3139'],
  guardian: ['2051', '3112', '3177', '3184'],
  stasis: ['2420', '3157', '228002']
}

function expectLegalPlan(bundle: SeedBundle, heroId: string, owned: string[] = []): void {
  const state = makeGameState({ myHeroId: heroId, currentItemIds: owned })
  const plan = computeLocalTacticalAdvice(bundle, state, heroId).dynamicBuildPlan.map(
    (row) => row.itemId
  )
  expect(plan.length, heroId).toBeGreaterThan(0)
  for (const [group, ids] of Object.entries(groups)) {
    expect(
      plan.filter((id) => ids.includes(id)),
      `${heroId}/${owned.join(',')}/${group}`
    ).toHaveLength(plan.some((id) => ids.includes(id)) ? 1 : 0)
  }
  if (owned.includes('2510')) expect(plan).not.toContain('3078')
  if (owned.includes('3078')) expect(plan).not.toContain('2510')
}

describe('Batch 6A deterministic equipment exclusivity', () => {
  it.each([[[]], [['2510']], [['3078']]])(
    'keeps the real Volibear plan legal with owned items %j',
    (owned) => {
      expectLegalPlan(readSeedBundle(), '106', owned)
    }
  )

  it('keeps all 173 real default plans free of mutually exclusive items', () => {
    const bundle = readSeedBundle()
    expect(Object.keys(bundle.heroes)).toHaveLength(173)
    for (const heroId of Object.keys(bundle.heroes)) expectLegalPlan(bundle, heroId)
  })

  it('materializes all ten groups consistently in seeds, legacy bundles and stale caches', () => {
    const bundle = readSeedBundle()
    for (const id of Object.values(groups).flat())
      bundle.items[id] ??= { ...bundle.items['3036'], id }
    const generated = buildSeedMechanics(bundle, {}, {}).itemConstraints!
    for (const [group, ids] of Object.entries(groups)) {
      for (const id of ids) {
        expect(generated[id].exclusiveGroups, `${id}/generated`).toContain(group)
        expect(
          itemConstraint({ ...bundle, itemConstraints: undefined }, id).exclusiveGroups,
          `${id}/legacy`
        ).toContain(group)
        expect(
          itemConstraint(
            {
              ...bundle,
              itemConstraints: {
                [id]: { purchasable: true, exclusiveGroups: ['custom-cache-group'] }
              }
            },
            id
          ).exclusiveGroups,
          `${id}/cache`
        ).toEqual(expect.arrayContaining([group, 'custom-cache-group']))
      }
      for (const first of ids)
        for (const second of ids) {
          if (first !== second)
            expect(
              canRecommendItem(bundle, makeGameState(), first, [second]),
              `${group}/${first}/${second}`
            ).toBe(false)
        }
    }
  })

  it('refreshes the bundled constraints and Sheen upgrade without changing the augment catalog', () => {
    const bundle = readSeedBundle()
    const augmentCatalogBefore = structuredClone(bundle.augments)
    for (const [group, ids] of Object.entries(groups))
      for (const id of ids) {
        if (bundle.items[id])
          expect(bundle.itemConstraints?.[id].exclusiveGroups, id).toContain(group)
      }
    expect(bundle.itemConstraints?.['2526'].evolvesInto).toContain('2530')
    const upgrade = Object.values(bundle.augments).find((row) => row.name === '升级：耀光')!
    expect(bundle.augmentEffects?.[upgrade.id].anyOfItems).toEqual([
      '2510',
      '3078',
      '3100',
      '3508',
      '6662'
    ])
    expect(augmentEffect({ ...bundle, augmentEffects: undefined }, upgrade.id).anyOfItems).toEqual([
      '2510',
      '3078',
      '3100',
      '3508',
      '6662'
    ])
    const generated = buildSeedMechanics(bundle, {}, {})
    expect(generated.augmentEffects?.[upgrade.id].anyOfItems).toEqual([
      '2510',
      '3078',
      '3100',
      '3508',
      '6662'
    ])
    expect(bundle.augments).toEqual(augmentCatalogBefore)
  })

  it.each([
    ['3057', ['2510', '3078', '3100', '3508'], []],
    ['3035', ['3036', '3033'], ['3071', '3302']],
    ['3155', ['3156'], ['3053', '2525', '6673']],
    ['3070', ['3003', '2526'], []],
    ['3077', ['3074', '3748', '6631', '6698'], []],
    ['6660', ['3068', '6664'], []],
    ['3140', ['3139'], []],
    ['2420', ['3157'], []]
  ] as const)('allows only genuine recipe upgrades of owned %s', (component, upgrades, blocked) => {
    const bundle = readSeedBundle()
    const state = makeGameState({ myHeroId: '22', currentItemIds: [component] })
    for (const id of upgrades)
      expect(canRecommendItem(bundle, state, id), `${component}->${id}`).toBe(true)
    for (const id of blocked) {
      expect(canRecommendItem(bundle, state, id), `${component} !-> ${id}`).toBe(false)
    }
    for (const id of upgrades)
      expect(
        canRecommendItem(bundle, makeGameState(), id, [component]),
        `planned ${component}/${id}`
      ).toBe(false)
  })

  it('follows nested recipes and evolved recipe bases without looping or inferring ownership from components', () => {
    const bundle = readSeedBundle()
    bundle.itemConstraints!['3040'] = { purchasable: true, acquisition: 'shop' }
    expect(canRecommendItem(bundle, makeGameState({ currentItemIds: ['3070'] }), '3040')).toBe(true)
    expect(ownsItemOrEvolution(bundle, ['3070'], '3003')).toBe(false)
    bundle.itemRecipes!['2510'] = { from: ['intermediate'], totalGold: 3100, baseGold: 1 }
    bundle.itemRecipes!.intermediate = { from: ['2510', '3057'], totalGold: 1200, baseGold: 1 }
    expect(canRecommendItem(bundle, makeGameState({ currentItemIds: ['3057'] }), '2510')).toBe(true)
    expect(canRecommendItem(bundle, makeGameState({ currentItemIds: ['3508'] }), '2510')).toBe(
      false
    )
  })

  it('merges deterministic evolutions with old cache values and blocks alternative tear lines after evolution', () => {
    const bundle = readSeedBundle()
    bundle.itemConstraints!['2526'].evolvesInto = ['legacy-evolution', '2530']
    expect(itemConstraint(bundle, '2526').evolvesInto).toEqual(['legacy-evolution', '2530'])
    bundle.itemConstraints!['2526'].evolvesInto = []
    expect(itemConstraint(bundle, '2526').evolvesInto).toEqual(['2530'])
    expect(ownsItemOrEvolution(bundle, ['2530'], '2526')).toBe(true)
    for (const owned of ['2526', '2530'])
      for (const other of ['3003', '3004', '3119']) {
        expect(
          canRecommendItem(bundle, makeGameState({ currentItemIds: [owned] }), other),
          `${owned}/${other}`
        ).toBe(false)
      }
  })

  it.each(['终极九头蛇', '超级九头蛇'])(
    'relaxes only hydra for %s, including Stridebreaker',
    (name) => {
      const bundle = readSeedBundle()
      const augment = Object.values(bundle.augments).find((row) => row.name === name) ?? {
        ...bundle.augments['2141'],
        id: 'hydra',
        name
      }
      bundle.augments[augment.id] = augment
      for (const effects of [bundle.augmentEffects, undefined]) {
        const variant = { ...bundle, augmentEffects: effects }
        const state = makeGameState({ pickedAugmentIds: [augment.id] })
        expect(canRecommendItem(variant, state, '6631', ['3074', '3748'])).toBe(true)
        for (const [id, planned] of [
          ['2510', '3078'],
          ['3156', '2525'],
          ['3004', '2526']
        ]) {
          expect(canRecommendItem(variant, state, id, [planned])).toBe(false)
        }
      }
    }
  )

  it.each(['2526', '2530'])(
    'rejects %s for manaless heroes even with missing Mana tags and stale shop metadata',
    (id) => {
      const bundle = readSeedBundle()
      bundle.items[id].types = []
      bundle.itemConstraints![id] = { purchasable: true, acquisition: 'shop' }
      expect(canRecommendItem(bundle, makeGameState({ myHeroId: '8' }), id)).toBe(false)
    }
  )

  it.each(['2526', '2530'])('recognizes %s as owned mana equipment for augment synergy', (id) => {
    const bundle = readSeedBundle()
    const augment = Object.values(bundle.augments).find((row) => row.name === '溢流')!
    expect(
      itemToAugmentSynergy(bundle, makeGameState({ currentItemIds: [id] }), augment)?.itemIds
    ).toContain(id)
  })
})
