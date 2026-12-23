import { afterEach, describe, expect, it, vi } from 'vitest'
import { evaluateSpecialConflicts } from '../src/main/ai/augmentCombos'
import { augmentItemSynergy } from '../src/main/ai/augmentItemSynergy'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { heroItemScore } from '../src/main/ai/heroItemPool'
import { canRecommendItem } from '../src/main/ai/itemConstraints'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { scoringBaseline } from '../src/main/ai/scoringBaseline'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { syncLiveKiwiAugments } from '../src/main/data/catalogSelfHeal'
import { MIRROR_BASES } from '../src/main/data/syncHelpers'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('v1.1.2-beta.2 data-driven augment & item calibration', () => {
  it('ships seq 29+ seed data with top-5% high-band baselines and blends high-band lift conservatively', () => {
    const bundle = readSeedBundle()
    expect(bundle.meta.seq).toBeGreaterThanOrEqual(29)
    expect(Object.keys(bundle.heroBaseRatesHigh ?? {}).length).toBeGreaterThan(150)
    expect(Object.keys(bundle.heroAugmentsHigh ?? {}).length).toBeGreaterThan(150)

    // Galio (3) and Shen (98) are no longer falsely hard-blocked on Back to Basics (1004).
    for (const heroId of ['3', '98', '50']) {
      const hero = bundle.heroes[heroId]
      const conflict = evaluateSpecialConflicts([], bundle.augments['1004'], hero, heroId === '98')
      expect(conflict, hero.name).toBeNull()
    }

    // Top-5% high-band lift raises baseline gently when high-band outpaces all-band (Swain 50 on Back to Basics).
    const guide = buildHeroDetailGuide(bundle, '50')!
    const stat = guide.augments.find((a) => a.augmentId === '1004')!
    const state = makeGameState({ myHeroId: '50', currentLevel: 7 })
    const withHigh = scoringBaseline(bundle, state, '50', '1004', guide, stat)
    const withoutHigh = scoringBaseline(
      { ...bundle, heroAugmentsHigh: {} },
      state,
      '50',
      '1004',
      guide,
      stat
    )
    expect(withHigh.highBandSignal?.highGames).toBeGreaterThanOrEqual(300)
    expect(withHigh.baseline).toBeGreaterThan(withoutHigh.baseline)
  })

  it('does not falsely penalize manaless AP champions for No Mana No Problem (3059)', () => {
    const bundle = readSeedBundle()
    const noMana = bundle.augments['3059']
    for (const heroId of ['68', '85', '8']) {
      const hero = bundle.heroes[heroId]
      expect(evaluateSpecialConflicts([], noMana, hero, true), hero.name).toBeNull()
    }
  })

  it('feeds CN crowdsourced styleAugmentItems into dynamicItemScorer empirical bonus and supports Pure Spellblade AP haste items', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '17',
      pickedAugmentIds: ['2018'],
      currentItemIds: []
    })
    const synergy = augmentItemSynergy(bundle, state, 'AP')
    expect(synergy.some((row) => ['3115', '3100', '3118'].includes(row.itemId))).toBe(true)

    const withStyleCrowdsourced = {
      ...bundle,
      heroAugmentItems: {},
      styleAugmentItems: {
        AP: {
          '2018': [
            ['3100', 220, 132] as [string, number, number],
            ['3115', 200, 118] as [string, number, number]
          ]
        }
      }
    }
    const ctx = analyzeMatchContext(withStyleCrowdsourced, state, '17')
    const scoredWith = scoreDynamicItemPool({
      bundle: withStyleCrowdsourced,
      state,
      context: ctx,
      style: 'AP',
      candidateIds: ['3100', '3115', '4645'],
      take: 3
    })
    const scoredWithout = scoreDynamicItemPool({
      bundle: { ...bundle, heroAugmentItems: {}, styleAugmentItems: {} },
      state,
      context: ctx,
      style: 'AP',
      candidateIds: ['3100', '3115', '4645'],
      take: 3
    })
    const lichWith = scoredWith.find((row) => row.itemId === '3100')!
    const lichWithout = scoredWithout.find((row) => row.itemId === '3100')!
    expect(lichWith.weights.augment).toBeGreaterThan(lichWithout.weights.augment)
  })

  it('keeps offensive boots on long-range fragile carries under ordinary AP/AD pressure while tanks still adapt', () => {
    const bundle = readSeedBundle()
    // Long-range mage Lux (99) against 3 AP + 2 AD should keep offensive boots rather than forced Mercs.
    const luxAdvice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '99',
        enemyHeroIds: ['1', '63', '101', '222', '51'],
        isDead: true
      }),
      '99'
    )
    expect(luxAdvice.recommendedShoe?.itemId).not.toBe('3111')
    expect(luxAdvice.recommendedShoe?.itemId).not.toBe('3047')

    // Frontline tank Alistar (12) against 4 AP still takes Mercury's Treads (3111).
    const alistarAdvice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '12',
        enemyHeroIds: ['1', '63', '99', '101', '54'],
        isDead: true
      }),
      '12'
    )
    expect(alistarAdvice.recommendedShoe?.itemId).toBe('3111')
  })

  it('damps ultra-low-pick-share win-more items and blocks Heartsteel + Warmog on Drowned Gift', () => {
    const bundle = readSeedBundle()
    const baseHero = bundle.heroes['22']
    const tweaked = {
      ...bundle,
      heroes: { ...bundle.heroes, '22': { ...baseHero, games: 200000, smoothedWinRate: 0.5 } },
      heroItems: {
        ...bundle.heroItems,
        '22': [
          ['3031', 40000, 22400] as [string, number, number], // 20% share, 56% WR
          ['6333', 600, 342] as [string, number, number] // 0.3% share, 57% WR (win-more)
        ]
      }
    }
    expect(heroItemScore(tweaked, '22', '3031')).toBeGreaterThan(
      heroItemScore(tweaked, '22', '6333')
    )

    const drownedState = makeGameState({ myHeroId: '36', pickedAugmentIds: ['3063'] })
    expect(canRecommendItem(bundle, drownedState, '3083')).toBe(false)
    expect(canRecommendItem(bundle, drownedState, '3084')).toBe(false)
  })

  it('prioritizes hex.vectio.cc/aramhex mirror and incrementally discovers new live Kiwi augments', async () => {
    expect(MIRROR_BASES[0]).toEqual({
      source: 'mirror',
      baseUrl: 'https://hex.vectio.cc/aramhex'
    })
    const bundle = readSeedBundle()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('kiwi_augments.json')) {
          return new Response(
            JSON.stringify([
              {
                augmentID: '9988',
                mode: 'KIWI',
                isPBE: 0,
                name_cn: '星穹回响',
                level: 'kPrismatic',
                desc: '施放技能获得星穹增益'
              }
            ]),
            { status: 200 }
          )
        }
        return new Response('[]', { status: 200 })
      })
    )
    const synced = await syncLiveKiwiAugments(bundle.augments)
    expect(synced.addedIds).toContain('9988')
    expect(synced.augments['9988']).toMatchObject({
      id: '9988',
      name: '星穹回响',
      rarity: 'prismatic'
    })
  })
})
