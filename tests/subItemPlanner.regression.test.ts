import { describe, expect, it } from 'vitest'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { planDynamicItems } from '../src/main/ai/dynamicItemPlanner'
import { computeEffectiveItemCost, planFountainSubItems } from '../src/main/ai/subItemPlanner'
import { shoppingAvailability } from '../src/shared/augmentSelection'
import type { SeedBundle } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

function addItem(bundle: SeedBundle, id: string, name: string, totalGold: number): void {
  bundle.items[id] = {
    id,
    name,
    iconUrl: '',
    category: 'other',
    types: [],
    totalGold,
    brief: '',
    fullDesc: ''
  }
}

function recipeBundle(onlyTarget?: string): SeedBundle {
  const bundle = readSeedBundle()
  const fixtureItems: Array<[string, string, number]> = [
    ['1058', '无用大棒', 1200],
    ['3089', '灭世者死亡之帽', 3500],
    ['1038', '暴风之剑', 1300],
    ['1037', '十字镐', 875],
    ['1018', '灵巧披风', 600],
    ['3031', '无尽之刃', 3400],
    ['1036', '长剑', 350],
    ['1028', '红水晶', 400],
    ['3044', '净蚀', 1100],
    ['3053', '斯特拉克的挑战护手', 900],
    ['3078', '三相之力', 3000],
    ['1001', '速度之靴', 300],
    ['1004', '仙女护符', 250],
    ['1006', '御魔之器', 450]
  ]
  for (const [id, name, cost] of fixtureItems) addItem(bundle, id, name, cost)
  bundle.itemRecipes = {
    '3089': { from: ['1058', '1058'], totalGold: 3500, baseGold: 1100 },
    '3031': { from: ['1038', '1037', '1018', '1018'], totalGold: 3400, baseGold: 25 },
    '3044': { from: ['1036', '1028'], totalGold: 1100, baseGold: 350 },
    '3078': { from: ['3044', '3053'], totalGold: 3000, baseGold: 1000 }
  }
  // Recipe/availability integration tests isolate their target from global equipment ranking.
  if (onlyTarget) {
    bundle.items = Object.fromEntries(
      Object.entries(bundle.items).filter(
        ([id, item]) => id === onlyTarget || item.totalGold < 2000
      )
    )
    bundle.heroBuildPaths = {}
    bundle.heroItems['22'] = [[onlyTarget, 1000, 500]]
    bundle.coreBuilds['22'] = []
  }
  return bundle
}

describe('pure multiset item recipe planning', () => {
  it('deducts only one of two duplicate rods from the Deathcap recipe', () => {
    const bundle = recipeBundle()
    const cost = computeEffectiveItemCost(bundle, '3089', ['1058'])
    expect(cost).toMatchObject({ fullGold: 3500, effectiveCost: 2300, matchedOwnedIds: ['1058'] })
  })

  it('keeps two same-ID Deathcap components as separate purchase options', () => {
    const bundle = readSeedBundle()
    expect(
      planFountainSubItems(bundle, '3089', [], 2500).recommendedComponents.map((row) => [
        row.itemId,
        row.cost
      ])
    ).toEqual([
      ['1058', 1200],
      ['1058', 1200]
    ])
  })

  it.each([
    { inventory: ['1036', '1036'], gold: 350, components: [['1036', 350]] },
    { inventory: ['1036', '1036'], gold: 349, components: [] },
    { inventory: ['1036', '1036', '1001', '1004', '1006', '1058'], gold: 350, components: [] }
  ])(
    'plans a third Long Sword with $gold gold and inventory $inventory',
    ({ inventory, gold, components }) => {
      const bundle = recipeBundle()
      addItem(bundle, 'triple-sword-target', '三长剑测试成装', 1550)
      bundle.itemRecipes!['triple-sword-target'] = {
        from: ['1036', '1036', '1036'],
        totalGold: 1550,
        baseGold: 500
      }
      const originalInventory = [...inventory]

      const plan = planFountainSubItems(bundle, 'triple-sword-target', inventory, gold)
      expect(plan.targetEffectiveCost).toBe(850)
      expect(plan.recommendedComponents.map((row) => [row.itemId, row.cost])).toEqual(components)
      expect(inventory).toEqual(originalInventory)
    }
  )

  it('discounts lower-tier components when buying a third copy of an owned intermediate item', () => {
    const bundle = recipeBundle()
    addItem(bundle, 'triple-phage-target', '三净蚀测试成装', 4300)
    bundle.itemRecipes!['triple-phage-target'] = {
      from: ['3044', '3044', '3044'],
      totalGold: 4300,
      baseGold: 1000
    }

    const plan = planFountainSubItems(bundle, 'triple-phage-target', ['3044', '3044', '1036'], 750)
    expect(plan.targetEffectiveCost).toBe(1750)
    expect(plan.recommendedComponents).toEqual([
      expect.objectContaining({ itemId: '3044', cost: 750, combinesOwned: true })
    ])
  })

  it('consumes an owned higher-tier component before loose inventory pieces', () => {
    const bundle = recipeBundle()
    const cost = computeEffectiveItemCost(bundle, '3078', ['3044'])
    expect(cost.matchedOwnedIds).toEqual(['3044'])
    expect(cost.matchedOwnedIds).not.toContain('1036')
    expect(cost.matchedOwnedIds).not.toContain('1028')
  })

  it('uses the real Trinity Force branches to recommend upgrading shared owned components', () => {
    const bundle = readSeedBundle()
    const fullInventory = ['1036', '1028', '1001', '1004', '1006', '1058']
    const full = planFountainSubItems(bundle, '3078', fullInventory, 400)
    expect(full.recommendedComponents[0]).toMatchObject({
      itemId: '3044',
      cost: 350,
      combinesOwned: true
    })

    const partial = planFountainSubItems(bundle, '3078', ['1036', '1028'], 400)
    expect(partial.recommendedComponents[0]).toMatchObject({
      itemId: '3044',
      cost: 350,
      combinesOwned: true
    })
  })

  it('buys the highest-value affordable Infinity Edge component and adds a second at 1950 gold', () => {
    const bundle = recipeBundle()
    const at1450 = planFountainSubItems(bundle, '3031', ['1037'], 1450)
    expect(at1450.recommendedComponents.map((row) => [row.itemId, row.cost])).toEqual([
      ['1038', 1300]
    ])
    const at1950 = planFountainSubItems(bundle, '3031', ['1037'], 1950)
    expect(at1950.recommendedComponents.map((row) => [row.itemId, row.cost])).toEqual([
      ['1038', 1300],
      ['1018', 600]
    ])
  })

  it('allows a six-slot recipe upgrade that consumes owned pieces and blocks new occupied slots', () => {
    const bundle = recipeBundle()
    const sixSlots = ['1036', '1028', '1001', '1004', '1006', '1058']
    const combines = planFountainSubItems(bundle, '3078', sixSlots, 350)
    expect(combines.recommendedComponents[0]).toMatchObject({
      itemId: '3044',
      cost: 350,
      combinesOwned: true
    })
    const blocked = planFountainSubItems(
      bundle,
      '3031',
      ['1001', '1004', '1006', '1058', '1036', '1028'],
      2000
    )
    expect(blocked.recommendedComponents).toEqual([])
  })

  it('uses the multiset discount for live build affordability and gold remaining', () => {
    const bundle = recipeBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      isDead: true,
      currentItemIds: ['1058'],
      currentGold: 2400
    })
    const guide = {
      hero: bundle.heroes['22'],
      bestSpells: [],
      augments: [],
      trapAugments: [],
      coreBuilds: [{ items: ['3089'], ordered: true, games: 100, winRate: 0.5, pickRate: 0.2 }],
      augmentPivotBuilds: [],
      situationalItems: [],
      archetypes: []
    }
    const context = analyzeMatchContext(bundle, state, '22')
    context.route = {
      ...context.route,
      source: 'manual',
      style: 'AP',
      title: 'AP',
      itemIds: ['3089']
    }
    context.effectiveStyle = 'AP'
    const plan = planDynamicItems(bundle, state, guide, context)
    expect(plan.dynamicBuildPlan.find((row) => row.itemId === '3089')).toMatchObject({
      affordableNow: true,
      goldRemaining: 0
    })
  })

  it.each([
    { gold: 1450, remaining: 1075, canComplete: false, components: [['1038', 1300]] },
    { gold: 2700, remaining: 0, canComplete: true, components: [] }
  ])(
    'keeps alive shopping preview correct at $gold gold without a purchase-ready target',
    ({ gold, remaining, canComplete, components }) => {
      const bundle = recipeBundle('3031')
      const state = makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '22',
        isDead: false,
        currentItemIds: ['1037'],
        currentGold: gold
      })
      const guide = {
        hero: bundle.heroes['22'],
        bestSpells: [],
        augments: [],
        trapAugments: [],
        coreBuilds: [{ items: ['3031'], ordered: true, games: 100, winRate: 0.5, pickRate: 0.2 }],
        augmentPivotBuilds: [],
        situationalItems: [],
        archetypes: []
      }
      const context = analyzeMatchContext(bundle, state, '22')
      context.route = {
        ...context.route,
        source: 'manual',
        style: 'AD_CRIT',
        title: 'AD',
        itemIds: ['3031']
      }
      context.effectiveStyle = 'AD_CRIT'

      const plan = planDynamicItems(bundle, state, guide, context)
      expect(shoppingAvailability(state).status).toBe('planning')
      expect(plan.immediateNextItem).toBeNull()
      expect(plan.dynamicBuildPlan[0]).toMatchObject({
        itemId: '3031',
        affordableNow: false,
        goldRemaining: remaining
      })
      expect(plan.fountainShopping).toMatchObject({
        targetItemId: '3031',
        targetFullGold: 3400,
        targetEffectiveCost: 2525,
        targetGoldRemaining: remaining,
        canCompleteNow: canComplete,
        freeSlots: 5
      })
      expect(
        plan.fountainShopping?.recommendedComponents.map((row) => [row.itemId, row.cost])
      ).toEqual(components)
    }
  )

  it.each([false, true])(
    'suppresses shopping previews during augment selection when isDead=%s',
    (isDead) => {
      const bundle = recipeBundle('3031')
      const state = makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '22',
        isDead,
        currentItemIds: ['1037'],
        currentGold: 1450,
        augmentSelection: {
          phase: 'offered',
          milestone: 3,
          offerId: 'review-selection',
          candidateIds: ['1048']
        }
      })
      const context = analyzeMatchContext(bundle, state, '22')
      context.route = {
        ...context.route,
        source: 'manual',
        style: 'AD_CRIT',
        title: 'AD',
        itemIds: ['3031']
      }
      context.effectiveStyle = 'AD_CRIT'

      const plan = planDynamicItems(bundle, state, null, context)
      expect(shoppingAvailability(state).status).toBe('blocked')
      expect(plan.dynamicBuildPlan[0]).toMatchObject({ itemId: '3031', affordableNow: false })
      expect(plan.immediateNextItem).toBeNull()
      expect(plan.fountainShopping).toBeUndefined()
    }
  )

  it('falls back to full price when the target has no recipe record', () => {
    const bundle = recipeBundle()
    const cost = computeEffectiveItemCost(bundle, '3089', [])
    expect(cost.effectiveCost).toBe(cost.fullGold)
    const legacy = { ...bundle, itemRecipes: undefined }
    expect(computeEffectiveItemCost(legacy, '3089', ['1058']).effectiveCost).toBe(3500)
  })
})
