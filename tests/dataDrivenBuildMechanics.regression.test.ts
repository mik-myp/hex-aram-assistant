import { describe, expect, it } from 'vitest'
import { buildSeedMechanics } from '../src/shared/seedMechanics'
import { itemFitsStyle } from '../src/main/data/boundItemSelection'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { canRecommendItem, itemConstraint } from '../src/main/ai/itemConstraints'
import { inferBuildRoute, inferItemCommitment } from '../src/main/ai/playstyleEngine'
import { routeItems } from '../src/main/ai/buildProfiles'
import { counterSuggestions } from '../src/main/ai/counterItemPlanner'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import type { EffectiveBuildStyle } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('deterministic mechanics and route classification', () => {
  const groups = {
    lastwhisper: ['3035', '3036', '3033', '6694', '3302', '3071', '447118'],
    voidpen: ['3135', '3137', '8010'],
    lifeline: ['3156', '3053', '6673', '3040', '3003'],
    hydra: ['3074', '3748', '6698']
  }
  it('keeps seed generation, missing extensions and stale cached unique groups in agreement', () => {
    const bundle = readSeedBundle()
    for (const id of Object.values(groups).flat())
      bundle.items[id] ??= { ...bundle.items['3036'], id }
    const generated = buildSeedMechanics(bundle, {}, {}).itemConstraints!
    for (const [group, ids] of Object.entries(groups)) {
      for (const id of ids) {
        expect(generated[id].exclusiveGroups).toContain(group)
        expect(
          itemConstraint({ ...bundle, itemConstraints: undefined }, id).exclusiveGroups
        ).toContain(group)
        expect(
          itemConstraint(
            { ...bundle, itemConstraints: { [id]: { purchasable: true, exclusiveGroups: [] } } },
            id
          ).exclusiveGroups
        ).toContain(group)
      }
    }
  })

  it('blocks all unique-group pairs in a planned build, including base/evolved lifelines', () => {
    const bundle = readSeedBundle()
    for (const ids of Object.values(groups))
      for (const a of ids)
        for (const b of ids) {
          if (a === b || !bundle.items[a] || !bundle.items[b]) continue
          expect(canRecommendItem(bundle, makeGameState(), a, [b]), `${a}/${b}`).toBe(false)
        }
  })

  it.each(['终极九头蛇', '超级九头蛇'])(
    'allows only the hydra group for %s in seed and legacy rules',
    (name) => {
      const bundle = readSeedBundle()
      bundle.augments.hydraTest = { ...bundle.augments['2141'], id: 'hydraTest', name }
      const state = makeGameState({ myHeroId: '11', pickedAugmentIds: ['hydraTest'] })
      bundle.augmentEffects = {}
      expect(canRecommendItem(bundle, state, '3748', ['3074'])).toBe(true)
      expect(canRecommendItem(bundle, state, '6673', ['3156'])).toBe(false)
      bundle.augmentEffects = buildSeedMechanics(bundle, {}, {}).augmentEffects
      expect(canRecommendItem(bundle, state, '3748', ['3074'])).toBe(true)
    }
  )

  it('enforces ranged-only Hurricane with stale metadata and Draw Your Sword despite stale live range', () => {
    const bundle = readSeedBundle()
    bundle.itemConstraints!['3085'] = { purchasable: true }
    expect(canRecommendItem(bundle, makeGameState({ myHeroId: '11' }), '3085')).toBe(false)
    const state = makeGameState({
      myHeroId: '22',
      pickedAugmentIds: ['1134'],
      liveStats: {
        observedAt: 1,
        gameTime: 1,
        stats: { attackRange: 600 },
        summonerSpells: [],
        lastCombatEventAt: null
      }
    })
    expect(canRecommendItem(bundle, state, '3085')).toBe(false)
    expect(inferBuildRoute(bundle, state, bundle.heroes['22']).itemIds).not.toContain('3085')
  })

  it.each([
    ['3031', 'AD_CRIT', true],
    ['3124', 'AD_CRIT', false],
    ['3091', 'AD_CRIT', false],
    ['3115', 'AD_CRIT', false],
    ['3072', 'AD_CRIT', true],
    ['6673', 'AD_CRIT', true],
    ['3153', 'AD_ONHIT', true],
    ['3302', 'AD_ONHIT', true],
    ['3071', 'AD_ONHIT', true],
    ['6694', 'AD_ONHIT', false],
    ['6695', 'AD_ONHIT', false],
    ['3031', 'AD_CASTER', false],
    ['3053', 'AD_CASTER', true],
    ['6694', 'AD_CASTER', true],
    ['3091', 'TANK', false],
    ['3124', 'AP', false],
    ['3115', 'AP', true],
    ['6617', 'AP', false],
    ['6617', 'SUPPORT', true]
  ] as const)('classifies %s in %s as %s', (id, style, expected) => {
    expect(itemFitsStyle(readSeedBundle(), id, style)).toBe(expected)
  })

  it.each([
    [['Damage', 'CriticalStrike'], { hasCrit: true }, 'builtAdCritCount'],
    [['Damage', 'AttackSpeed', 'OnHit'], { hasOnHit: true }, 'builtOnHitCount'],
    [['Damage', 'ArmorPenetration', 'AbilityHaste'], {}, 'builtAdCasterCount'],
    [['SpellDamage', 'AbilityHaste'], {}, 'builtApCount'],
    [['Health', 'Armor'], {}, 'builtTankCount']
  ] as const)(
    'infers equipment commitment from attributes of unseen IDs (%s)',
    (types, attributes, counter) => {
      const bundle = readSeedBundle()
      bundle.items.custom = {
        ...bundle.items['3031'],
        id: 'custom',
        category: 'complete_equipment',
        types: [...types]
      }
      bundle.itemConstraints!.custom = { purchasable: true, ...attributes }
      const counts = inferItemCommitment(bundle, ['custom'])
      expect(counts[counter]).toBe(1)
      expect(Object.values(counts).reduce((sum, n) => sum + n, 0)).toBe(1)
    }
  )

  it('only relaxes crit compatibility when fewer than three strict hero-pool candidates exist', () => {
    const bundle = readSeedBundle()
    bundle.heroBuildPaths = {}
    bundle.heroItems['11'] = [
      ['3031', 900, 450],
      ['3124', 900, 450],
      ['3091', 900, 450]
    ]
    expect(routeItems('AD_CRIT', bundle.heroes['11'], bundle)).toContain('3124')
    bundle.heroItems['11'].push(['6676', 900, 450], ['3072', 900, 450])
    expect(routeItems('AD_CRIT', bundle.heroes['11'], bundle)).not.toContain('3124')
    expect(routeItems('AD_CRIT', bundle.heroes['11'], bundle)).not.toContain('3091')
  })

  it('counts mutually compatible items before deciding whether a sparse crit pool needs a fallback', () => {
    const bundle = readSeedBundle()
    bundle.heroBuildPaths = {}
    bundle.heroItems['11'] = ['3036', '3033', '6694', '3124', '3091'].map((id) => [id, 900, 450])
    expect(routeItems('AD_CRIT', bundle.heroes['11'], bundle)).toEqual(['3036', '3124', '3091'])
  })

  it('limits routes to five legal complete items and rejects unpurchasable hero-pool entries', () => {
    const bundle = readSeedBundle()
    bundle.itemConstraints!['3089'].purchasable = false
    for (const style of [
      'AP',
      'AD_CRIT',
      'AD_ONHIT',
      'AD_CASTER',
      'TANK',
      'SUPPORT'
    ] satisfies EffectiveBuildStyle[]) {
      const ids = routeItems(style, bundle.heroes['1'], bundle)
      expect(ids.length).toBeLessThanOrEqual(5)
      expect(ids).not.toContain('3089')
      const planned: string[] = []
      for (const id of ids) {
        expect(bundle.items[id].totalGold).toBeGreaterThanOrEqual(2000)
        expect(canRecommendItem(bundle, makeGameState({ myHeroId: '1' }), id, planned)).toBe(true)
        planned.push(id)
      }
    }
  })
})

describe('honest sparse pools and scoped defensive exceptions', () => {
  it('omits cards instead of using generic templates when hero evidence cannot supply three items', () => {
    const bundle = readSeedBundle()
    bundle.heroBuildPaths = {}
    bundle.heroItems['1'] = [['3089', 900, 504]]
    bundle.heroAugmentItems['1'] = {}
    bundle.coreBuilds['1'] = []
    expect(buildHeroDetailGuide(bundle, '1')!.archetypes).toEqual([])
  })

  it('takes a legal high-sample bound first item, then matching path core/later items ahead of the general pool', () => {
    const bundle = readSeedBundle()
    bundle.augments.card = { ...bundle.augments['1048'], id: 'card', tags: ['crit'] }
    bundle.heroAugments['1'] = [['card', 5000, 4000, 0]]
    bundle.heroAugmentItems['1'] = {
      card: [['4645', '影焰', 500, 300, { style: 'AP', lowSample: false }]]
    }
    bundle.heroItems['1'] = [['3118', 900, 600]]
    bundle.coreBuilds['1'] = []
    bundle.heroBuildPaths = {
      '1': [
        {
          id: 'ap',
          label: 'measured',
          style: 'AP',
          games: 1000,
          wins: 550,
          coreItems: ['3089', '3135'],
          boots: [],
          laterItems: [{ itemId: '3157', games: 200 }]
        }
      ]
    }
    expect(buildHeroDetailGuide(bundle, '1')!.archetypes[0].recommendedItems).toEqual([
      '4645',
      '3089',
      '3135',
      '3157'
    ])
  })

  it('resolves tank archetype cards and legacy heal IDs consistently without inventing an unobserved support route', () => {
    const bundle = readSeedBundle()
    bundle.augments.healTest = { ...bundle.augments['1048'], id: 'healTest', tags: ['heal'] }
    bundle.heroAugments['12'] = [['healTest', 5000, 4000, 0]]
    const card = buildHeroDetailGuide(bundle, '12')!.archetypes[0]
    expect(card).toBeDefined()
    expect(card.style).toBe('TANK')
    const state = makeGameState({ myHeroId: '12', selectedArchetypeId: card.id })
    expect(inferBuildRoute(bundle, state, bundle.heroes['12'])).toMatchObject({
      style: 'TANK',
      source: 'manual'
    })
    expect(
      inferBuildRoute(
        bundle,
        makeGameState({ myHeroId: '12', selectedArchetypeId: '12-heal' }),
        bundle.heroes['12']
      )
    ).toMatchObject({
      style: 'TANK',
      source: 'manual'
    })
  })

  it('allows scoped support anti-heal without turning the ordinary support route into an AP route', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '40',
      selectedArchetypeId: '40-route-support',
      enemyHeroIds: ['8', '19']
    })
    expect(
      counterSuggestions(bundle, state, analyzeMatchContext(bundle, state, '40'))[0].itemId
    ).toBe('3165')
    expect(routeItems('SUPPORT', bundle.heroes['40'], bundle)).not.toContain('3165')
  })

  it.each([true, false])(
    'deprioritizes mana-only armor for a manaless tank (measured %s)',
    (measured) => {
      const bundle = readSeedBundle()
      bundle.heroItems['36'] = measured
        ? [
            ['3110', 900, 650],
            ['2502', 900, 400]
          ]
        : []
      bundle.coreBuilds['36'] = []
      bundle.itemConstraints!['3143'].purchasable = false
      bundle.itemConstraints!['3075'].purchasable = false
      const state = makeGameState({ myHeroId: '36', enemyHeroIds: ['238', '11', '67'] })
      expect(
        counterSuggestions(bundle, state, analyzeMatchContext(bundle, state, '36'))[0].itemId
      ).toBe('2502')
    }
  )
})
