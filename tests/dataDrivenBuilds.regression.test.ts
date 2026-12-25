import { describe, expect, it } from 'vitest'
import type { SeedBundle } from '../src/shared/types'
import {
  availableBuildStyles,
  defaultBuildStyle,
  routeId,
  routeItems,
  supportsApRoute
} from '../src/main/ai/buildProfiles'
import {
  effectiveBuildPathStyle,
  isDerivedBuildPath,
  selectPrimaryBuildPath
} from '../src/main/ai/heroItemPool'
import { inferBuildRoute } from '../src/main/ai/playstyleEngine'
import { canRecommendItem, itemConstraint } from '../src/main/ai/itemConstraints'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { counterSuggestions } from '../src/main/ai/counterItemPlanner'
import { COUNTER_ITEMS } from '../src/main/ai/counterItemCategories'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()
const score = (bundle: SeedBundle, heroId: string, id: string): number => {
  const [, games, wins] = bundle.heroItems[heroId].find((row) => row[0] === id)!
  return (
    (wins + bundle.heroes[heroId].smoothedWinRate * 200) / (games + 200) +
    Math.min(0.015, Math.log10(Math.max(10, games)) * 0.004)
  )
}

describe('all-hero offline data-driven builds', () => {
  it('generates only observed, purchasable, range-compatible and mutually legal archetypes for all 173 heroes', () => {
    expect(Object.keys(seed.heroes)).toHaveLength(173)
    let cardCount = 0
    for (const heroId of Object.keys(seed.heroes)) {
      const guide = buildHeroDetailGuide(seed, heroId)!
      expect(guide).not.toBeNull()
      const observed = new Set([
        ...(seed.heroItems[heroId] ?? []).map((row) => row[0]),
        ...(seed.coreBuilds[heroId] ?? []).flatMap((row) => row.items),
        ...(seed.heroBuildPaths?.[heroId] ?? []).flatMap((path) => [
          ...path.coreItems,
          ...path.laterItems.map((row) => row.itemId)
        ]),
        ...Object.values(seed.heroAugmentItems[heroId] ?? {}).flatMap((rows) =>
          rows.map((row) => row[0])
        )
      ])
      for (const card of guide.archetypes) {
        cardCount++
        const state = makeGameState({ myHeroId: heroId, pickedAugmentIds: card.coreAugmentIds })
        expect(card.recommendedItems.length).toBeGreaterThanOrEqual(3)
        expect(card.recommendedItems.length).toBeLessThanOrEqual(4)
        const planned: string[] = []
        for (const id of card.recommendedItems) {
          expect(seed.items[id], `${heroId}/${card.id}/${id}`).toBeDefined()
          expect(observed.has(id), `${heroId}/${id} must be hero-observed`).toBe(true)
          expect(canRecommendItem(seed, state, id, planned), `${card.id}/${id}`).toBe(true)
          expect(planned).not.toContain(id)
          planned.push(id)
        }
        expect(card.recommendedItems).not.toContain('3026')
        if ((seed.heroCombatProfiles?.[heroId]?.attackRange ?? 0) < 300)
          expect(card.recommendedItems).not.toContain('3085')
      }
    }
    expect(cardCount).toBeGreaterThanOrEqual(173)
  })

  it('exposes every real path style, keeps the default first and propagates routes to HUD choices', () => {
    const multi = Object.entries(seed.heroBuildPaths ?? {}).filter(
      ([, paths]) => new Set(paths.map((path) => path.style)).size > 1
    )
    expect(multi.length).toBeGreaterThanOrEqual(133)
    for (const [heroId, paths] of multi) {
      const styles = availableBuildStyles(seed.heroes[heroId], seed)
      expect(styles[0]).toBe(defaultBuildStyle(seed.heroes[heroId], seed))
      expect(new Set(styles)).toEqual(
        new Set([
          defaultBuildStyle(seed.heroes[heroId], seed),
          ...paths.map((path) => effectiveBuildPathStyle(seed, path))
        ])
      )
    }
    for (const heroId of ['110', '24', '64', '12']) {
      const advice = computeLocalTacticalAdvice(seed, makeGameState({ myHeroId: heroId }), heroId)
      for (const path of seed.heroBuildPaths![heroId]) {
        expect(
          advice.availableArchetypes?.some((row) => row.id === routeId(heroId, path.style))
        ).toBe(true)
        const locked = inferBuildRoute(
          seed,
          makeGameState({ myHeroId: heroId, selectedArchetypeId: routeId(heroId, path.style) }),
          seed.heroes[heroId]
        )
        expect(locked).toMatchObject({ style: path.style, source: 'manual' })
      }
    }
  })

  it('does not use Alistar’s derived AP inventory as a measured team alternative', () => {
    const heroId = '12'
    expect(
      seed.heroBuildPaths!['12'].some((path) => path.style === 'AP' && path.games >= 500)
    ).toBe(true)
    const state = makeGameState({
      myHeroId: heroId,
      allyHeroIds: [heroId, '22', '238', '11', '67']
    })
    expect(selectPrimaryBuildPath(seed, seed.heroes['12'], 'AP')?.id).toBe('12-ap-derived')
    expect(inferBuildRoute(seed, state, seed.heroes['12'])).toMatchObject({
      style: 'TANK',
      source: 'hero-default'
    })
  })

  it('promotes high-win-rate Tank Malphite as default and pivots to measured AP when allies are 4+ AD', () => {
    const heroId = '54'
    expect(defaultBuildStyle(seed.heroes[heroId], seed)).toBe('TANK')
    const soloRoute = inferBuildRoute(
      seed,
      makeGameState({ myHeroId: heroId }),
      seed.heroes[heroId]
    )
    expect(soloRoute).toMatchObject({ style: 'TANK', source: 'hero-default' })
    const allAdRoute = inferBuildRoute(
      seed,
      makeGameState({ myHeroId: heroId, allyHeroIds: [heroId, '22', '238', '11', '67'] }),
      seed.heroes[heroId]
    )
    expect(allAdRoute).toMatchObject({ style: 'AP', source: 'team' })
  })

  it('offers AP as a team alternative when its share of real paths exceeds twenty percent', () => {
    const heroId = '5'
    const paths = seed.heroBuildPaths![heroId].filter((path) => !isDerivedBuildPath(path))
    expect(
      paths
        .filter((path) => effectiveBuildPathStyle(seed, path) === 'AP')
        .reduce((n, path) => n + path.games, 0)
    ).toBeGreaterThan(paths.reduce((n, path) => n + path.games, 0) * 0.2)
    expect(
      inferBuildRoute(
        seed,
        makeGameState({ myHeroId: heroId, allyHeroIds: [heroId, '22', '238', '11', '67'] }),
        seed.heroes[heroId]
      )
    ).toMatchObject({ style: 'AP', source: 'team' })
  })

  it('selects the highest-sample actual AD substyle in a 4 AP team and preserves manual/item commitments', () => {
    const heroId = '41'
    const paths = seed.heroBuildPaths![heroId].filter(
      (path) =>
        !isDerivedBuildPath(path) &&
        effectiveBuildPathStyle(seed, path).startsWith('AD_') &&
        path.games >= 500
    )
    const expected = [...paths].sort((a, b) => b.games - a.games)[0].style
    const state = makeGameState({ myHeroId: heroId, allyHeroIds: [heroId, '1', '63', '99', '101'] })
    expect(inferBuildRoute(seed, state, seed.heroes[heroId])).toMatchObject({
      style: expected,
      source: 'team'
    })
    expect(
      inferBuildRoute(
        seed,
        { ...state, selectedArchetypeId: routeId(heroId, 'AP') },
        seed.heroes[heroId]
      )
    ).toMatchObject({ style: 'AP', source: 'manual' })
    expect(
      inferBuildRoute(seed, { ...state, currentItemIds: ['3089', '4645'] }, seed.heroes[heroId])
    ).toMatchObject({ style: 'AP', source: 'items' })
  })

  it('does not borrow hero whitelists when bundle path evidence is absent or below 500 games', () => {
    const bundle = readSeedBundle()
    bundle.heroBuildPaths = {
      '54': bundle.heroBuildPaths!['54'].map((path) => ({ ...path, games: 499 }))
    }
    const state = makeGameState({ myHeroId: '54', allyHeroIds: ['54', '22', '238', '11', '67'] })
    expect(inferBuildRoute(bundle, state, bundle.heroes['54']).source).not.toBe('team')
    bundle.heroBuildPaths = {}
    expect(availableBuildStyles(bundle.heroes['12'], bundle)).toEqual(['TANK'])
    expect(supportsApRoute(bundle.heroes['12'], bundle)).toBe(false)
    expect(supportsApRoute(bundle.heroes['12'])).toBe(true)
  })

  it('does not treat a dominant derived AP path as purchased commitment before the first completed item', () => {
    const bundle = readSeedBundle()
    bundle.heroBuildPaths!['12'] = bundle.heroBuildPaths!['12'].map((path) => ({
      ...path,
      games: path.style === 'AP' ? 1_000_000 : 1000
    }))
    const state = makeGameState({ myHeroId: '12', currentItemIds: ['1028'] })
    expect(inferBuildRoute(bundle, state, bundle.heroes['12'])).toMatchObject({
      style: 'TANK',
      source: 'hero-default'
    })
  })

  it('normalizes support-core AP-tagged paths in supportsApRoute so enchanters stay SUPPORT on Eureka', () => {
    const soraka = seed.heroes['16']
    expect(defaultBuildStyle(soraka, seed)).toBe('SUPPORT')
    expect(supportsApRoute(soraka, seed)).toBe(false)
    const state = makeGameState({ myHeroId: '16', pickedAugmentIds: ['1030'] })
    expect(inferBuildRoute(seed, state, soraka)).toMatchObject({
      style: 'SUPPORT',
      source: 'hero-default'
    })
  })
})

describe('hero-adaptive counters and ranking', () => {
  it.each([
    ['238', 'AD_CASTER'],
    ['121', 'AD_CASTER'],
    ['11', 'AD_ONHIT'],
    ['67', 'AD_ONHIT']
  ] as const)(
    'ranks %s anti-tank candidates by independent hero observations, not category array order',
    (heroId, style) => {
      const state = makeGameState({
        myHeroId: heroId,
        selectedArchetypeId: routeId(heroId, style),
        enemyHeroIds: ['54', '33', '12'],
        enemyPlayers: ['54', '33', '12'].map((id) => ({
          heroId: id,
          itemIds: ['3143', '3075'],
          kills: 0,
          deaths: 0,
          assists: 0,
          isFedBoss: false
        }))
      })
      const candidates = COUNTER_ITEMS.penetration[style].filter((id) =>
        seed.heroItems[heroId].some((row) => row[0] === id)
      )
      const expected = [...candidates].sort(
        (a, b) => score(seed, heroId, b) - score(seed, heroId, a)
      )[0]
      const result = counterSuggestions(seed, state, analyzeMatchContext(seed, state, heroId))
      expect(result.find((row) => row.sourceTag === '打坦穿透')?.itemId).toBe(expected)
    }
  )

  it.each([
    ['238', 'AD_CASTER', '6694'],
    ['121', 'AD_CASTER', '3071'],
    ['67', 'AD_ONHIT', '3302']
  ] as const)(
    'chooses the better hero-observed %s/%s penetration item %s over the generic alternative',
    (heroId, style, expected) => {
      const bundle = readSeedBundle()
      bundle.heroItems[heroId] = [
        ['3036', 1000, 440],
        [expected, 900, 504]
      ]
      bundle.coreBuilds[heroId] = []
      const state = makeGameState({
        myHeroId: heroId,
        selectedArchetypeId: routeId(heroId, style),
        enemyHeroIds: ['54', '33', '12']
      })
      expect(
        counterSuggestions(bundle, state, analyzeMatchContext(bundle, state, heroId)).find(
          (row) => row.sourceTag === '打坦穿透'
        )?.itemId
      ).toBe(expected)
    }
  )

  it.each(['3156', '3071'])(
    'blocks mutually exclusive counters against already owned %s',
    (owned) => {
      const state = makeGameState({
        myHeroId: '238',
        currentItemIds: [owned],
        selectedArchetypeId: routeId('238', 'AD_CASTER'),
        enemyHeroIds: ['54', '33', '238'],
        lastKillerHeroId: '238',
        isDead: true
      })
      const result = counterSuggestions(seed, state, analyzeMatchContext(seed, state, '238'))
      const blocked = owned === '3156' ? ['6673', '3053'] : ['3036', '6694', '3302']
      expect(result.some((row) => blocked.includes(row.itemId))).toBe(false)
      for (const id of blocked) expect(canRecommendItem(seed, state, id)).toBe(false)
    }
  )

  it('checks planned counters together so anti-heal and penetration cannot create a conflicting pair', () => {
    const state = makeGameState({
      myHeroId: '67',
      selectedArchetypeId: routeId('67', 'AD_ONHIT'),
      enemyHeroIds: ['8', '19', '54', '33']
    })
    const result = counterSuggestions(seed, state, analyzeMatchContext(seed, state, '67'))
    expect(result.some((row) => row.itemId === '3033')).toBe(true)
    expect(result.some((row) => ['3302', '3036', '3071'].includes(row.itemId))).toBe(false)
    const planned: string[] = []
    for (const row of result) {
      expect(canRecommendItem(seed, state, row.itemId, planned)).toBe(true)
      planned.push(row.itemId)
    }
  })

  it.each(['3137', '8010'])(
    'allows a mage to prefer its better observed magic penetration item %s',
    (expected) => {
      const bundle = readSeedBundle()
      bundle.heroItems['1'] = [
        ['3135', 1000, 440],
        [expected, 900, 504]
      ]
      const state = makeGameState({
        myHeroId: '1',
        selectedArchetypeId: routeId('1', 'AP'),
        enemyHeroIds: ['54', '33', '12']
      })
      expect(
        counterSuggestions(bundle, state, analyzeMatchContext(bundle, state, '1')).find(
          (row) => row.sourceTag === '打坦穿透'
        )?.itemId
      ).toBe(expected)
    }
  )

  it.each(['4401', '8020'])(
    'prefers the tank own-pool MR item %s and falls back only without measured alternatives',
    (expected) => {
      const bundle = readSeedBundle()
      bundle.coreBuilds['12'] = []
      bundle.heroItems['12'] = [
        [expected, 900, 504],
        ['2504', 1000, 440]
      ]
      const state = makeGameState({ myHeroId: '12', enemyHeroIds: ['1', '63', '99'] })
      expect(
        counterSuggestions(bundle, state, analyzeMatchContext(bundle, state, '12'))[0].itemId
      ).toBe(expected)
      bundle.heroItems['12'] = []
      bundle.coreBuilds['12'] = []
      expect(
        counterSuggestions(bundle, state, analyzeMatchContext(bundle, state, '12'))[0].itemId
      ).toBe('2504')
    }
  )

  it('orders 900 games at 56% above 1000 games at 44%, and keeps high-sample route cores first', () => {
    const bundle = readSeedBundle()
    bundle.heroBuildPaths = {}
    bundle.heroItems['1'] = [
      ['3118', 1000, 440],
      ['3089', 900, 504]
    ]
    expect(routeItems('AP', bundle.heroes['1'], bundle)).toEqual(['3089', '3118'])
    bundle.heroBuildPaths['1'] = [
      {
        id: 'ap',
        label: 'observed',
        style: 'AP',
        games: 900,
        wins: 504,
        coreItems: ['4645'],
        boots: [],
        laterItems: []
      }
    ]
    expect(routeItems('AP', bundle.heroes['1'], bundle)[0]).toBe('4645')
    expect(itemConstraint(bundle, '4645').purchasable).toBe(true)
  })
})
