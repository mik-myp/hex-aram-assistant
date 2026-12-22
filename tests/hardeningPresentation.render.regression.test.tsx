import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  adviceContextKey,
  reconcileBenchSuggestions
} from '../src/renderer/src/features/hud/hudPresentation'
import { HeroArchetypeStrip } from '../src/renderer/src/components/HeroArchetypeStrip'
import { sanitizeUserPreferences, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { deriveHeroArchetypes } from '../src/main/data/archetypeBuilder'
import { canRecommendItem } from '../src/main/ai/itemConstraints'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import type { BenchSuggestion } from '../src/shared/types'

describe('stable champ select and single-starter presentation', () => {
  it('retains advice for the same champ but clears it across heroes, modes, or without a hero', () => {
    const state = makeGameState({ connectionMode: 'lcu-champ-select', myHeroId: '22' })
    expect(adviceContextKey(state, '22')).toBe(adviceContextKey(state, '22'))
    expect(adviceContextKey(state, '22')).not.toBe(adviceContextKey(state, '99'))
    expect(adviceContextKey(state, null)).toBe('')
    expect(adviceContextKey({ ...state, connectionMode: 'live-in-game' }, '22')).not.toBe(
      adviceContextKey(state, '22')
    )
  })
  it('preserves successful bench items, removes stale heroes and reindexes before retry', () => {
    const previous = [
      { heroId: '99', benchIndex: 0 },
      { heroId: '22', benchIndex: 1 }
    ] as BenchSuggestion[]
    expect(reconcileBenchSuggestions(previous, ['22', '12', '99'])).toEqual([
      { heroId: '22', benchIndex: 0 },
      { heroId: '99', benchIndex: 2 }
    ])
    expect(reconcileBenchSuggestions(previous, [])).toEqual([])
  })
  it('migrates the legacy invalid endpoint and defaults contribution on while respecting an explicit opt-out', () => {
    expect(DEFAULT_USER_PREFERENCES.enableCnStatsContribution).toBe(true)
    expect(
      sanitizeUserPreferences({ cnStatsEndpoint: 'https://cn-stats.hexbuddy.invalid' })
    ).toMatchObject({ cnStatsEndpoint: 'https://hex.vectio.cc', enableCnStatsContribution: true })
    expect(sanitizeUserPreferences({ cnStatsEndpoint: 'https://hex.000328.xyz' })).toMatchObject({
      cnStatsEndpoint: 'https://hex.vectio.cc',
      enableCnStatsContribution: true
    })
    expect(
      sanitizeUserPreferences({ cnStatsEndpoint: 'https://hex.000328.xyz/' }).cnStatsEndpoint
    ).toBe('https://hex.vectio.cc')
    expect(
      sanitizeUserPreferences({ enableCnStatsContribution: false }).enableCnStatsContribution
    ).toBe(false)
    expect(
      sanitizeUserPreferences({ cnStatsEndpoint: 'https://example.org' }).cnStatsEndpoint
    ).toBe('https://example.org')
  })
  it('supports one observed starter and shows flexible tags and a fallback in the guide', () => {
    const bundle = readSeedBundle(),
      hero = bundle.heroes['99']
    const stat = {
      ...buildHeroDetailGuide(bundle, hero.id)!.augments[0],
      games: 1000,
      deltaWinRate: 0.03,
      lowSample: false
    }
    bundle.augments[stat.augmentId] = {
      ...bundle.augments[stat.augmentId],
      tags: ['burn', 'haste']
    }
    const cards = deriveHeroArchetypes(hero, [stat], bundle)
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.some((card) => card.starterAugmentIds?.length === 1)).toBe(true)
    expect(cards[0].flexTagPool).toEqual(['灼烧', '技能急速'])
    const html = renderToStaticMarkup(
      createElement(HeroArchetypeStrip, { archetypes: cards, augments: bundle.augments })
    )
    for (const text of ['单核启动卡', '优选词条', '抽歪退路', '核心']) expect(html).toContain(text)
  })
  it('makes every advertised starter independently legal, including melee transformations', () => {
    const bundle = readSeedBundle()
    for (const hero of Object.values(bundle.heroes)) {
      for (const card of buildHeroDetailGuide(bundle, hero.id)!.archetypes) {
        expect(card.starterAugmentIds?.length).toBeGreaterThan(0)
        for (const augmentId of card.starterAugmentIds ?? []) {
          const state = makeGameState({ myHeroId: hero.id, pickedAugmentIds: [augmentId] })
          for (const [index, id] of card.recommendedItems.entries()) {
            expect(
              canRecommendItem(bundle, state, id, card.recommendedItems.slice(0, index)),
              `${card.id}/${augmentId}/${id}`
            ).toBe(true)
          }
        }
      }
    }
  })
})
