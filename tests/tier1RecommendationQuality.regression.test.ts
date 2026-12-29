import { describe, expect, it } from 'vitest'
import { augmentItemSynergy } from '../src/main/ai/augmentItemSynergy'
import { buildAugmentMechanicsIndex } from '../src/main/ai/augmentMechanicsIndex'
import { scoreFactors } from '../src/main/ai/augmentScoreFactors'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { itemToAugmentSynergy } from '../src/main/ai/itemToAugmentSynergy'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { cnOverlay } from './helpers/cnStatsFixtures'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

function findAugmentByName(bundle: ReturnType<typeof readSeedBundle>, name: string) {
  const found = Object.values(bundle.augments).find((row) => row.name === name)
  if (!found) throw new Error(`Missing augment in seed: ${name}`)
  return found
}

describe('Tier 1 recommendation quality improvements', () => {
  describe('#1 crit mechanic split and owned-upgrade immediate activation', () => {
    it('keeps spellCrit on 珠光护手/易损 and moves 关键暴击/灵魂虹吸/小丑学院 to accurate mechanic families', () => {
      const bundle = readSeedBundle()
      const index = buildAugmentMechanicsIndex(bundle.augments)
      const jeweled = findAugmentByName(bundle, '珠光护手')
      const critStrikes = findAugmentByName(bundle, '关键暴击')
      const soulSiphon = findAugmentByName(bundle, '灵魂虹吸')
      const vulnerability = findAugmentByName(bundle, '易损')
      const clownCollege = findAugmentByName(bundle, '小丑学院')

      expect(index[jeweled.id].spellCrit).toBe(1)

      expect(index[critStrikes.id].spellCrit).toBe(0)
      expect(index[critStrikes.id].critAttack).toBe(1)

      expect(index[soulSiphon.id].spellCrit).toBe(0)
      expect(index[soulSiphon.id].critAttack).toBe(1)
      expect(index[soulSiphon.id].vampSustain).toBe(1)

      expect(index[vulnerability.id].spellCrit).toBe(1)
      expect(index[vulnerability.id].burnDot).toBe(1)

      expect(index[clownCollege.id].spellCrit).toBe(0)
      expect(index[clownCollege.id].lethalityBurst).toBe(1)
    })

    it('does not recommend AP spell-crit items for 关键暴击 or 灵魂虹吸 on AP mages via mechanic families', () => {
      const bundle = readSeedBundle()
      bundle.heroAugmentItems = {}
      bundle.styleAugmentItems = {}
      const critStrikes = findAugmentByName(bundle, '关键暴击')
      const soulSiphon = findAugmentByName(bundle, '灵魂虹吸')
      const state = makeGameState({
        myHeroId: '99',
        pickedAugmentIds: [critStrikes.id, soulSiphon.id],
        currentItemIds: []
      })
      const synergies = augmentItemSynergy(bundle, state, 'AP')
      expect(synergies.map((row) => row.itemId)).not.toContain('4645')
      expect(synergies.map((row) => row.itemId)).not.toContain('4646')
      expect(synergies.map((row) => row.itemId)).not.toContain('3135')
    })

    it('gives immediate owned-item upgrades higher route synergy and lifts route cap past 1.8 without affecting 钢化你心', () => {
      const bundle = readSeedBundle()
      const upgradeZhonya = findAugmentByName(bundle, '升级：中娅')
      const steelYourHeart = findAugmentByName(bundle, '钢化你心')

      const zhonyaState = makeGameState({
        myHeroId: '99',
        currentItemIds: ['3157']
      })
      const zhonyaSynergy = itemToAugmentSynergy(bundle, zhonyaState, upgradeZhonya)
      expect(zhonyaSynergy).toMatchObject({
        score: 1.9,
        immediateUpgrade: true
      })
      const ctx = analyzeMatchContext(bundle, zhonyaState, '99')
      const factors = scoreFactors(bundle, zhonyaState, ctx, upgradeZhonya, 50, false)
      expect(factors.buckets.route).toBeGreaterThan(1.8)
      expect(factors.buckets.route).toBeLessThanOrEqual(2.4)

      const heartsteelState = makeGameState({
        myHeroId: '12',
        currentItemIds: ['3084']
      })
      const heartsteelSynergy = itemToAugmentSynergy(bundle, heartsteelState, steelYourHeart)
      expect(heartsteelSynergy?.score).toBe(0.95)
      expect(heartsteelSynergy?.immediateUpgrade).toBeUndefined()
    })
  })

  describe('#2 hero-level negative evidence preservation and restrained cross-hero style bonus', () => {
    it('preserves negative hero-level empirical evidence instead of falling back to positive styleAugmentItems', () => {
      const bundle = readSeedBundle()
      const heroId = '99'
      const augmentId = findAugmentByName(bundle, '珠光护手').id
      const testItemId = '4645'
      bundle.heroes[heroId] = {
        ...bundle.heroes[heroId],
        smoothedWinRate: 0.5
      }
      bundle.styleAugmentItems = {
        AP: {
          [augmentId]: [[testItemId, 400, 260]]
        }
      }
      bundle.heroAugmentItems = {
        [heroId]: {
          [augmentId]: [[testItemId, bundle.items[testItemId].name, 80, 32]]
        }
      }
      const state = makeGameState({
        myHeroId: heroId,
        pickedAugmentIds: [augmentId],
        currentItemIds: []
      })
      const ctx = analyzeMatchContext(bundle, state, heroId)

      const withNegativeHero = scoreDynamicItemPool({
        bundle,
        state,
        context: ctx,
        style: 'AP',
        candidateIds: [testItemId, '3089'],
        preferredAugmentItems: [{ itemId: testItemId, augmentId, origin: 'style-observed' }],
        take: 2
      }).find((row) => row.itemId === testItemId)

      // Compare against no hero rows (where styleAugmentItems fallback applies)
      bundle.heroAugmentItems = {}
      const withStyleFallback = scoreDynamicItemPool({
        bundle,
        state,
        context: ctx,
        style: 'AP',
        candidateIds: [testItemId, '3089'],
        preferredAugmentItems: [{ itemId: testItemId, augmentId, origin: 'style-observed' }],
        take: 2
      }).find((row) => row.itemId === testItemId)

      expect(withNegativeHero).toBeDefined()
      expect(withStyleFallback).toBeDefined()
      expect(withNegativeHero!.weights.augment).toBeLessThan(withStyleFallback!.weights.augment)
    })

    it('restrains style-observed preference bonus (+4) below hero-observed (+12) and skips hero-contradicted style rows', () => {
      const bundle = readSeedBundle()
      const heroId = '99'
      const augmentId = findAugmentByName(bundle, '珠光护手').id
      const itemA = '3115'
      bundle.heroes[heroId] = {
        ...bundle.heroes[heroId],
        smoothedWinRate: 0.5
      }
      bundle.heroAugmentItems = {}
      bundle.styleAugmentItems = {}
      const state = makeGameState({
        myHeroId: heroId,
        pickedAugmentIds: [augmentId],
        currentItemIds: []
      })
      const ctx = analyzeMatchContext(bundle, state, heroId)

      const styleOrigin = scoreDynamicItemPool({
        bundle,
        state,
        context: ctx,
        style: 'AP',
        candidateIds: [itemA],
        preferredAugmentItems: [{ itemId: itemA, augmentId, origin: 'style-observed' }],
        take: 1
      })[0]
      const heroOrigin = scoreDynamicItemPool({
        bundle,
        state,
        context: ctx,
        style: 'AP',
        candidateIds: [itemA],
        preferredAugmentItems: [{ itemId: itemA, augmentId, origin: 'hero-observed' }],
        take: 1
      })[0]

      expect(heroOrigin.weights.augment - styleOrigin.weights.augment).toBeCloseTo(8, 5)

      // When hero-level observations contradict a style row (< prior - 0.015 with >= 20 games),
      // augmentItemSynergy must not emit that item from styleAugmentItems.
      bundle.heroAugmentItems = {
        [heroId]: {
          [augmentId]: [[itemA, bundle.items[itemA].name, 40, 16, { style: 'AD' }]]
        }
      }
      bundle.styleAugmentItems = {
        AP: {
          [augmentId]: [[itemA, 300, 180]]
        }
      }
      const synergies = augmentItemSynergy(bundle, state, 'AP')
      expect(synergies.some((row) => row.itemId === itemA && row.origin === 'style-observed')).toBe(
        false
      )
    })
  })

  describe('#3 Fate Weapon (3081) first-legendary vs CN end-of-game isolation', () => {
    it('does not mix CN end-of-game 3081 holdings into existing upstream first-legendary 3081 rows', () => {
      const base = readSeedBundle()
      const patch = base.meta.patch
      const overlay = cnOverlay(patch)
      base.meta = { ...base.meta, activeBand: 'all' }
      base.heroAugmentItems['22'] = {
        '3081': [['3032', base.items['3032'].name, 120, 68]],
        '1048': [['3031', base.items['3031'].name, 100, 50]]
      }
      overlay.matchesCount = 100
      overlay.playerSamples = 1000
      overlay.heroAugmentItems = {
        '22': {
          '3081': [
            ['3032', 40, 20],
            ['3036', 80, 48]
          ],
          '1048': [['3031', 40, 30]]
        }
      }

      const merged = mergeCnOverlayIntoBundle(base, overlay)
      // 3081 upstream first-legendary table stays untouched
      expect(merged.heroAugmentItems['22']['3081']).toEqual([
        ['3032', base.items['3032'].name, 120, 68]
      ])
      // Other augments in the same overlay still merge normally (weight 2 at same patch / all band)
      expect(merged.heroAugmentItems['22']['1048'][0].slice(2, 4)).toEqual([180, 110])
    })
  })
})
