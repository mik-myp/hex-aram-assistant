import { describe, expect, it } from 'vitest'
import type { EffectiveBuildStyle } from '../src/shared/types'
import { trackBuildPath } from '../src/main/ai/buildPathTracker'
import { inferBuildRoute, inferItemCommitment } from '../src/main/ai/playstyleEngine'
import { buildRouteOptions } from '../src/main/ai/buildRouteOptions'
import { archetypeBuildStyle, defaultBuildStyle, routeId } from '../src/main/ai/buildProfiles'
import { canRecommendItem } from '../src/main/ai/itemConstraints'
import { effectiveBuildPathStyle, isDerivedBuildPath } from '../src/main/ai/heroItemPool'
import { suggestBuildPivot } from '../src/main/ai/buildPivotSignals'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()

describe('Batch 1B real observations and item commitments', () => {
  it('never starts any of the 173 heroes on a derived path when real paths exist', () => {
    expect(Object.keys(seed.heroes)).toHaveLength(173)
    for (const heroId of Object.keys(seed.heroes)) {
      if (!seed.heroBuildPaths?.[heroId]?.some((path) => !isDerivedBuildPath(path))) continue
      const tracked = trackBuildPath(seed, makeGameState({ myHeroId: heroId }), heroId)
      expect(tracked, heroId).not.toBeNull()
      expect(isDerivedBuildPath(tracked!), heroId).toBe(false)
    }
  })

  it.each([
    ['14', '2501', 'TANK'],
    ['150', '3053', 'TANK'],
    ['18', '3072', 'AD_CRIT'],
    ['14', '3748', 'TANK'],
    ['18', '3139', 'AD_CRIT']
  ] as const)('%s keeps its real direction after buying %s', (heroId, itemId, style) => {
    const state = makeGameState({ myHeroId: heroId, currentItemIds: [itemId] })
    expect(inferBuildRoute(seed, state, seed.heroes[heroId]).style).toBe(style)
    expect(isDerivedBuildPath(trackBuildPath(seed, state, heroId)!)).toBe(false)
  })

  it.each([
    ['2501', 'builtTankCount'],
    ['3053', 'builtTankCount'],
    ['3748', 'builtTankCount'],
    ['3181', 'builtAdCasterCount'],
    ['6631', 'builtAdCasterCount'],
    ['3072', 'builtAdCritCount'],
    ['3139', 'builtAdCritCount']
  ] as const)('counts completed %s as %s', (id, key) => {
    expect(inferItemCommitment(seed, [id])[key]).toBe(1)
  })

  it.each(['14', '51', '86', '78', '11', '15'])(
    '%s ignores derived caster samples for ultimate augments',
    (heroId) => {
      for (const aid of ['1088', '3118']) {
        const state = makeGameState({ myHeroId: heroId, pickedAugmentIds: [aid] })
        expect(inferBuildRoute(seed, state, seed.heroes[heroId]).style, `${heroId}/${aid}`).toBe(
          defaultBuildStyle(seed.heroes[heroId], seed)
        )
      }
    }
  )

  it('still follows a purchased derived AP core and supports heroes with only derived evidence', () => {
    const state = makeGameState({ myHeroId: '81', currentItemIds: ['3118'] })
    expect(trackBuildPath(seed, state, '81')?.id).toBe('81-ap-derived')
    expect(inferBuildRoute(seed, state, seed.heroes['81']).style).toBe('AP')
    const bundle = {
      ...seed,
      heroBuildPaths: { '81': seed.heroBuildPaths!['81'].filter(isDerivedBuildPath) }
    }
    expect(trackBuildPath(bundle, makeGameState({ myHeroId: '81' }), '81')?.id).toBe(
      '81-ap-derived'
    )
  })

  it('ignores unsupported derived hysteresis and caps its prior when an owned core overlaps real paths', () => {
    const bundle = readSeedBundle()
    const real = bundle.heroBuildPaths!['86'].find((path) => !isDerivedBuildPath(path))!
    const derived = bundle.heroBuildPaths!['86'].find((path) => path.id === '86-tank-derived')!
    derived.games = 999_999_999
    const state = makeGameState({ myHeroId: '86', currentItemIds: ['6631'] })
    expect(trackBuildPath(bundle, state, '86', derived.id)?.id).toBe(real.id)
    expect(
      isDerivedBuildPath(
        trackBuildPath(bundle, { ...state, currentItemIds: ['1036'] }, '86', derived.id)!
      )
    ).toBe(false)
    for (const path of bundle.heroBuildPaths!['86'].filter((path) => !isDerivedBuildPath(path)))
      path.games = 1000
    expect(isDerivedBuildPath(trackBuildPath(bundle, state, '86', derived.id)!)).toBe(false)
  })

  it('attaches SUPPORT cards to normalized real paths and never labels derived counts as measured', () => {
    for (const heroId of ['16', '117', '267']) {
      const guide = buildHeroDetailGuide(seed, heroId)!
      const supportCards = guide.archetypes.filter(
        (card) =>
          card.style === 'SUPPORT' ||
          archetypeBuildStyle(seed.heroes[heroId], seed, card.id.slice(heroId.length + 1)) ===
            'SUPPORT'
      )
      expect(supportCards.length, heroId).toBeGreaterThan(0)
      for (const card of supportCards) {
        const path = seed.heroBuildPaths![heroId].find((path) => path.id === card.buildPathId)
        expect(path, card.id).toBeDefined()
        expect(effectiveBuildPathStyle(seed, path!)).toBe('SUPPORT')
        expect(card.buildPathGames).toBe(path!.games)
      }
    }
    for (const heroId of Object.keys(seed.heroes)) {
      for (const card of buildHeroDetailGuide(seed, heroId)!.archetypes) {
        expect(card.buildPathId?.endsWith('-derived') ?? false, card.id).toBe(false)
      }
    }
  })

  it.each(['432', '77'])('does not offer a synthetic AD Duality pivot for AP hero %s', (heroId) => {
    const state = makeGameState({
      myHeroId: heroId,
      pickedAugmentIds: ['1054'],
      selectedArchetypeId: routeId(heroId, 'AP')
    })
    expect(inferBuildRoute(seed, state, seed.heroes[heroId]).pivotSuggestion).toBeUndefined()
  })

  it('does not misread normalized SUPPORT paths as a measured AD Duality alternative', () => {
    const bundle = readSeedBundle()
    bundle.heroBuildPaths!['432'] = [
      { ...bundle.heroBuildPaths!['16'][0], id: '432-support-real', style: 'AD_CASTER' }
    ]
    expect(
      suggestBuildPivot(
        bundle,
        makeGameState({ pickedAugmentIds: ['1054'] }),
        bundle.heroes['432'],
        'AP',
        false
      )
    ).toBeUndefined()
  })

  it('exposes distinct real core variants even alongside derived directions', () => {
    let eligible = 0
    for (const hero of Object.values(seed.heroes)) {
      const paths = seed.heroBuildPaths?.[hero.id] ?? []
      const state = makeGameState({ myHeroId: hero.id })
      const real = paths.filter(
        (path) =>
          !isDerivedBuildPath(path) &&
          path.games >= 500 &&
          path.coreItems.every((id, index) =>
            canRecommendItem(seed, state, id, path.coreItems.slice(0, index))
          )
      )
      const styles = new Set<EffectiveBuildStyle>(
        real.map((path) => effectiveBuildPathStyle(seed, path))
      )
      const cores = new Set(real.map((path) => [...path.coreItems].sort().join(',')))
      if (styles.size !== 1 || cores.size < 2 || !paths.some(isDerivedBuildPath)) continue
      eligible++
      const options = buildRouteOptions(seed, hero, buildHeroDetailGuide(seed, hero.id))
      expect(options.filter((option) => option.isRealPath).length, hero.id).toBeGreaterThanOrEqual(
        2
      )
      expect(new Set(options.map((option) => option.id)).size).toBe(options.length)
      expect(
        options
          .filter((option) => !option.isRealPath)
          .every((option) => option.badge === '机制备选方向')
      ).toBe(true)
    }
    expect(eligible).toBeGreaterThan(0)
  })

  it('honors a selected real variant in the route, first purchase and shoes', () => {
    const hero = seed.heroes['51']
    const options = buildRouteOptions(seed, hero, buildHeroDetailGuide(seed, hero.id))
    const path = seed.heroBuildPaths![hero.id].find(
      (path) => path.coreItems[0] === '3032' && options.some((option) => option.id === path.id)
    )!
    expect(path).toBeDefined()
    const advice = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: hero.id,
        isDead: true,
        selectedArchetypeId: path.id
      }),
      hero.id
    )
    expect(advice.route).toMatchObject({ style: 'AD_CRIT', source: 'manual' })
    expect(advice.route.itemIds.slice(0, 3)).toEqual(path.coreItems)
    expect(advice.immediateNextItem?.itemId).toBe(path.coreItems[0])
    expect(advice.recommendedShoe?.itemId).toBe(path.boots[0])
  })
})
