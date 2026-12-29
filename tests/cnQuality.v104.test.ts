import { describe, expect, it } from 'vitest'
import { fuseWithPriorCap, mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { heroItemScore } from '../src/main/ai/heroItemPool'
import { augmentItemSynergy } from '../src/main/ai/augmentItemSynergy'
import { parseCnStatsOverlay } from '../src/shared/cnStatsSchema'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { cnOverlay } from './helpers/cnStatsFixtures'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('v1.0.4 bounded CN prior and style evidence', () => {
  it.each([100, 300])(
    'gives %i raw CN samples a meaningful bounded share of a million-game prior',
    (games) => {
      const result = fuseWithPriorCap(2_000_000, 1_000_000, games, games * 0.7, 600, 2)
      const share = (result.smoothedWinRate - 0.5) / 0.2
      expect(share).toBeGreaterThanOrEqual(0.19)
      expect(share).toBeLessThanOrEqual(0.43)
      expect(result.winRate).toBeGreaterThan(result.smoothedWinRate)
      expect(result.smoothedWinRate).toBeLessThan(0.6)
      console.log('CN_PRIOR_V104', JSON.stringify({ games, ...result, cnShare: share }))
    }
  )
  it('limits samples below fifteen to a micro-adjustment, handles cold priors and rejects impossible evidence', () => {
    for (const base of [0, 10, 2_000_000]) {
      const result = fuseWithPriorCap(base, base / 2, 14, 14, 600, 2)
      expect(result.smoothedWinRate - 0.5).toBeLessThan(0.003)
    }
    expect(fuseWithPriorCap(0, 0, 0, 0, 600, 2).smoothedWinRate).toBe(0.5)
    expect(() => fuseWithPriorCap(10, 11, 100, 60, 600, 2)).toThrow()
    expect(() => fuseWithPriorCap(10, 5, 100, 60, 0, 2)).toThrow()
  })
  it('preserves the prior curve through 300 games, then fades it to an independent CN estimate by 1500', () => {
    const legacyFusion = (
      baseGames: number,
      baseWins: number,
      cnGames: number,
      cnWins: number,
      priorCap: number,
      cnWeight: number
    ) => {
      const priorRate = baseGames > 0 ? baseWins / baseGames : 0.5
      const priorGames =
        cnGames >= 15 ? Math.min(baseGames, priorCap) : Math.max(baseGames, priorCap)
      const smallSampleCap = cnGames < 15 ? priorGames * 0.005 : Infinity
      const effective = Math.min(
        cnGames * cnWeight,
        smallSampleCap,
        Number.MAX_SAFE_INTEGER - priorGames
      )
      const total = priorGames + effective
      const won = priorGames * priorRate + (cnGames > 0 ? (cnWins / cnGames) * effective : 0)
      const smoothing = 200
      return {
        winRate: total > 0 ? won / total : priorRate,
        smoothedWinRate:
          total + smoothing > 0 ? (won + smoothing * priorRate) / (total + smoothing) : priorRate
      }
    }
    for (const games of [14, 15, 100, 300]) {
      expect(
        fuseWithPriorCap(2_000_000, 1_000_000, games, Math.floor(games * 0.7), 600, 2)
      ).toEqual(legacyFusion(2_000_000, 1_000_000, games, Math.floor(games * 0.7), 600, 2))
    }
    const posterior = [500, 750, 1000, 1250, 1500].map((games) =>
      fuseWithPriorCap(2_000_000, 1_000_000, games, games, 600, 2)
    )
    expect(posterior.map((row) => row.smoothedWinRate)).toEqual(
      [...posterior.map((row) => row.smoothedWinRate)].sort((a, b) => a - b)
    )
    expect(posterior[0].smoothedWinRate).toBeLessThan(1)
    expect(posterior[4]).toEqual({ winRate: 1, smoothedWinRate: 1 })

    const base = readSeedBundle(),
      overlay = cnOverlay()
    overlay.patch = base.meta.patch
    base.heroes['22'] = {
      ...base.heroes['22'],
      games: 2_000_000,
      wins: 1_000_000,
      winRate: 0.5,
      smoothedWinRate: 0.5
    }
    overlay.matchesCount = 1500
    overlay.playerSamples = 15_000
    overlay.heroes = { '22': [1500, 1500] }
    const merged = mergeCnOverlayIntoBundle(base, overlay)
    expect(merged.heroes['22'].smoothedWinRate).toBe(1)
    expect(merged.componentSources?.['cn-hero:22']).toContain('cn-standalone')
  })
  it('feeds calibrated hero, card and item rates to real consumers while retaining safe counts and idempotence', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    base.heroes['22'] = {
      ...base.heroes['22'],
      games: 2_000_000,
      wins: 1_000_000,
      winRate: 0.5,
      smoothedWinRate: 0.5
    }
    base.heroAugments['22'] = [['1048', 1_000_000, 500_000, 0]]
    base.heroItems['22'] = [['3031', 1_000_000, 500_000]]
    overlay.heroes = { '22': [100, 70] }
    overlay.heroAugments = { '22': [['1048', 300, 210]] }
    overlay.heroItems = { '22': [['3031', 300, 210]] }
    const next = mergeCnOverlayIntoBundle(base, overlay)
    expect(next.heroes['22'].games).toBe(2_000_200)
    expect(next.heroes['22'].wins).toBe(1_000_140)
    expect(next.heroes['22'].smoothedWinRate).toBeCloseTo(0.54)
    expect(next.heroAugments['22'][0].slice(1, 3)).toEqual([1_000_600, 500_420])
    expect(buildHeroDetailGuide(next, '22')!.augments[0].smoothedWinRate).toBeCloseTo(0.5857, 4)
    expect(heroItemScore(next, '22', '3031')).toBeGreaterThan(0.59)
    expect(mergeCnOverlayIntoBundle(next, overlay)).toEqual(next)
    expect(mergeCnOverlayIntoBundle(next, null)).toBe(base)
    expect(parseSeedBundle(next)).not.toBeNull()
    expect(base.cnCalibratedWinRates).toBeUndefined()
  })
  it('accepts only aggregate style rows bounded by all player samples and keeps legacy optional fields readable', () => {
    const overlay = cnOverlay()
    expect(parseCnStatsOverlay(overlay)).not.toBeNull()
    expect(
      parseCnStatsOverlay({
        ...overlay,
        styleAugmentItems: { AD_CRIT: { '1048': [['3031', 10_000, 5000]] } }
      })
    ).not.toBeNull()
    for (const table of [
      { bad: {} },
      { AP: { private: [] } },
      { AP: { '1048': [['6653', 10_001, 1]] } },
      { AP: { '1048': [['6653', 30, 31]] } },
      {
        AP: {
          '1048': [
            ['6653', 30, 15],
            ['6653', 30, 15]
          ]
        }
      }
    ]) {
      expect(parseCnStatsOverlay({ ...overlay, styleAugmentItems: table })).toBeNull()
    }
    expect(parseCnStatsOverlay({ ...overlay, puuid: 'private' })).toBeNull()
  })
  it('keeps style gates raw, rejects obsolete/quest/boot/cross-style items and never carries style evidence across patches', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    overlay.styleAugmentItems = {
      AD_CRIT: {
        '1048': [
          ['3031', 19, 15],
          ['3085', 9, 8],
          ['3006', 50, 30],
          ['223069', 50, 30],
          ['994403', 50, 30],
          ['6653', 50, 30],
          ['9999999', 50, 30]
        ]
      }
    }
    const next = mergeCnOverlayIntoBundle(base, overlay)
    expect(next.styleAugmentItems?.AD_CRIT?.['1048']).toEqual([['3031', 19, 15]])
    expect(mergeCnOverlayIntoBundle(next, overlay).styleAugmentItems).toEqual(
      next.styleAugmentItems
    )
    expect(
      mergeCnOverlayIntoBundle(base, { ...overlay, patch: '16.22' }).styleAugmentItems
    ).toBeUndefined()
    next.heroAugmentItems = {}
    const state = makeGameState({ myHeroId: '222', pickedAugmentIds: ['1048'] })
    expect(
      augmentItemSynergy(next, state, 'AD_CRIT').some((row) => row.reason.includes('国服同流派'))
    ).toBe(false)
    next.styleAugmentItems!.AD_CRIT!['1048'][0][1] = 20
    expect(augmentItemSynergy(next, state, 'AD_CRIT')).toContainEqual({
      itemId: '3031',
      augmentId: '1048',
      origin: 'style-observed',
      reason: `【${next.augments['1048'].name}】国服同流派实测常见搭配（20场）`
    })
  })
  it('uses legal single-hero evidence first, then positive or frequent style evidence, respecting ownership and exclusions', () => {
    const b = readSeedBundle(),
      state = makeGameState({ myHeroId: '222', pickedAugmentIds: ['1048'] })
    b.heroAugmentItems['222'] = { '1048': [['3031', b.items['3031'].name, 20, 15]] }
    b.styleAugmentItems = { AD_CRIT: { '1048': [['3085', 40, 25]] } }
    expect(
      augmentItemSynergy(b, state, 'AD_CRIT').some((row) => row.reason.includes('国服同流派'))
    ).toBe(false)
    b.heroAugmentItems = {}
    const fallback = augmentItemSynergy(b, state, 'AD_CRIT')
    expect(fallback[0].itemId).toBe('3085')
    expect(fallback[0].augmentId).toBe('1048')
    expect(fallback[0].reason).toContain('40场')
    expect(
      augmentItemSynergy(b, { ...state, currentItemIds: ['3085'] }, 'AD_CRIT').some(
        (row) => row.itemId === '3085'
      )
    ).toBe(false)
    expect(
      augmentItemSynergy(b, state, 'AD_CRIT', ['3085']).some((row) => row.itemId === '3085')
    ).toBe(false)
    b.styleAugmentItems.AD_CRIT!['1048'] = [
      ['3031', 20, 1],
      ['3085', 200, 100]
    ]
    expect(
      augmentItemSynergy(b, state, 'AD_CRIT').some(
        (row) => row.itemId === '3031' && row.reason.includes('国服同流派')
      )
    ).toBe(false)
    const advice = computeLocalTacticalAdvice(b, state, '222')
    const matchedItem = advice.dynamicBuildPlan.find((row) => row.itemId === '3085')
    expect(matchedItem?.reason).toContain('国服同流派实测常见搭配（200场）')
    expect(matchedItem?.reason).toContain(`【${b.augments['1048'].name}】`)
  })
})
