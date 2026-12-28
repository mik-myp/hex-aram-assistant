import { describe, expect, it } from 'vitest'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { planDynamicItems } from '../src/main/ai/dynamicItemPlanner'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { planFountainSubItems } from '../src/main/ai/subItemPlanner'
import { routeId } from '../src/main/ai/buildProfiles'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()

describe('Batch 1C evolved items and anti-heal shopping budgets', () => {
  it.each([
    ['81', '3042', '3004', 'AD_CASTER', ['3078', '3161', '6692']],
    ['13', '3040', '3003', 'AP', ['6657', '3089', '3135']],
    ['53', '3121', '3119', 'TANK', ['3084', '3083', '2502']]
  ] as const)(
    '%s keeps five plan slots with evolved %s',
    (heroId, evolved, base, style, otherOwned) => {
      for (const currentItemIds of [[evolved], [evolved, ...otherOwned]]) {
        const state = makeGameState({
          connectionMode: 'live-in-game',
          myHeroId: heroId,
          isDead: true,
          currentItemIds,
          selectedArchetypeId: routeId(heroId, style)
        })
        const context = analyzeMatchContext(seed, state, heroId)
        const plan = planDynamicItems(seed, state, null, context)
        expect(plan.dynamicBuildPlan, `${heroId}/${currentItemIds}`).toHaveLength(5)
        expect(plan.dynamicBuildPlan.map((row) => row.itemId)).not.toContain(base)
        expect(plan.dynamicBuildPlan.filter((row) => row.owned).map((row) => row.itemId)).toEqual(
          currentItemIds
        )
        expect(plan.immediateNextItem).not.toBeNull()
        expect(plan.immediateNextItem?.owned).toBe(false)
        const scored = scoreDynamicItemPool({
          bundle: seed,
          state,
          context,
          style,
          candidateIds: [base, '3083'],
          requiredIds: [base],
          take: 1
        })
        expect(scored.map((row) => row.itemId)).not.toContain(base)
      }
    }
  )

  it.each([
    ['1', '3165', 'AP'],
    ['51', '3033', 'AD_CRIT'],
    ['14', '3075', 'TANK'],
    ['16', '6609', 'SUPPORT']
  ] as const)('does not buy a starter after %s has completed %s', (heroId, completed, style) => {
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: heroId,
      isDead: true,
      selectedArchetypeId: routeId(heroId, style),
      currentItemIds: [completed],
      currentGold: 1000,
      enemyHeroIds: ['8', '16', '19', '36', '50']
    })
    const context = analyzeMatchContext(seed, state, heroId)
    expect(context.threatRadar.enemyHealThreat).toBeGreaterThanOrEqual(3)
    expect(context.team.allyAntiHealNames).toEqual([])
    const plan = planDynamicItems(seed, state, null, context)
    expect(plan.fountainShopping).toBeDefined()
    expect(
      plan.fountainShopping?.recommendedComponents.some((row) =>
        ['3123', '3916', '3076'].includes(row.itemId)
      )
    ).toBe(false)
  })

  it.each([
    { gold: 800, inventory: [] },
    { gold: 1000, inventory: [] },
    { gold: 1000, inventory: ['1001', '1004', '1006', '1029', '3057'] },
    { gold: 1500, inventory: ['1001', '1004', '1006', '1029', '3057'] },
    { gold: 1150, inventory: [] }
  ])(
    'reserves anti-heal before target components at $gold gold / $inventory',
    ({ gold, inventory }) => {
      const original = [...inventory]
      const plan = planFountainSubItems(seed, '3078', inventory, gold, '3123')
      expect(plan.recommendedComponents[0]).toMatchObject({ itemId: '3123', cost: 800 })
      expect(
        plan.recommendedComponents.reduce((sum, row) => sum + row.cost, 0)
      ).toBeLessThanOrEqual(gold)
      expect(
        plan.recommendedComponents.filter((row) => !row.combinesOwned).length
      ).toBeLessThanOrEqual(plan.freeSlots)
      expect(inventory).toEqual(original)
      if (gold === 1150) expect(plan.recommendedComponents).toHaveLength(2)
    }
  )

  it('prevents canCompleteNow when all 6 slots are full with no recipe parts and supports full-inventory anti-heal upgrades', () => {
    const fullUnrelated = ['1001', '1004', '1006', '1029', '1033', '1018']
    const blocked = planFountainSubItems(seed, '3089', fullUnrelated, 5000)
    expect(blocked.canCompleteNow).toBe(false)
    expect(blocked.freeSlots).toBe(0)
    expect(blocked.targetGoldRemaining).toBe(0)
    expect(blocked.recommendedComponents).toEqual([])

    const fullWithSword = ['1036', '1001', '1004', '1006', '1033', '1018']
    const upgrade = planFountainSubItems(seed, '3033', fullWithSword, 450, '3123')
    expect(upgrade.recommendedComponents).toMatchObject([
      { itemId: '3123', cost: 450, combinesOwned: true }
    ])
  })

  it.each([
    { gold: 799, inventory: [] },
    { gold: 1501, inventory: [] },
    { gold: 1000, inventory: ['3123'] },
    { gold: 1000, inventory: ['1001', '1004', '1006', '1029', '1033', '1018'] }
  ])(
    'does not reserve an ineligible priority component at $gold / $inventory',
    ({ gold, inventory }) => {
      const plan = planFountainSubItems(seed, '3089', inventory, gold, '3123')
      expect(plan.recommendedComponents.some((row) => row.itemId === '3123')).toBe(false)
    }
  )

  it.each(['3033', '3165', '3075', '6609', '3916', '3076'])(
    'also suppresses duplicate anti-heal when called directly with owned %s',
    (id) => {
      expect(
        planFountainSubItems(seed, '3089', [id], 1000, '3123').recommendedComponents.some(
          (row) => row.itemId === '3123'
        )
      ).toBe(false)
    }
  )

  it('rejects a priority component that is absent or not purchasable', () => {
    const bundle = readSeedBundle()
    bundle.itemConstraints!['3123'].purchasable = false
    expect(planFountainSubItems(bundle, '3089', [], 1000, '3123').recommendedComponents).toEqual([])
    delete bundle.items['3123']
    expect(planFountainSubItems(bundle, '3089', [], 1000, '3123').recommendedComponents).toEqual([])
  })
})
