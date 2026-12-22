import { describe, expect, it } from 'vitest'
import { mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { allowCnFallback, cnFallbackWeight } from '../src/main/data/cnOverlayPolicy'
import { cnOverlay } from './helpers/cnStatsFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

function scenario(matches = 0, band: 'all' | 'high' = 'all') {
  const base = readSeedBundle(),
    fallback = cnOverlay('16.23'),
    primary = cnOverlay('16.24')
  base.meta = { ...base.meta, patch: '16.24', activeBand: band }
  base.heroes['22'] = { ...base.heroes['22'], games: 1000, wins: 500 }
  base.heroAugments['22'] = [
    ['1048', 100, 50, 1],
    ['1205', 100, 50, 1]
  ]
  base.heroItems['22'] = [['3031', 100, 50]]
  base.heroAugmentItems = { '22': { '1048': [['3031', base.items['3031'].name, 100, 50]] } }
  base.heroAugmentStages = { '22': { '1': [['1048', 100, 50]] } }
  base.heroAugmentCombos = { '22': [{ augmentIds: ['1048', '1205'], games: 100, wins: 50 }] }
  fallback.matchesCount = 136
  fallback.playerSamples = 1360
  fallback.heroes = { '22': [100, 60] }
  fallback.heroAugments = {
    '22': [
      ['1048', 100, 60],
      ['1205', 100, 60]
    ]
  }
  fallback.heroItems = { '22': [['3031', 100, 60]] }
  fallback.heroAugmentItems = { '22': { '1048': [['3031', 40, 30]] } }
  fallback.heroAugmentStages = { '22': { '1': [['1048', 40, 30]] } }
  fallback.heroAugmentCombos = { '22': [{ augmentIds: ['1205', '1048'], games: 40, wins: 30 }] }
  primary.matchesCount = matches
  primary.playerSamples = matches * 10
  return { base, primary: matches ? primary : null, fallback }
}
const counts = (bundle: ReturnType<typeof readSeedBundle>) => [
  bundle.heroAugmentItems['22']['1048'][0][2],
  bundle.heroAugmentStages!['22']['1']![0][1],
  bundle.heroAugmentCombos!['22'][0].games
]
function setCurrentRows(
  primary: NonNullable<ReturnType<typeof scenario>['primary']>,
  games: number,
  wins: number
) {
  primary.heroAugmentItems = { '22': { '1048': [['3031', games, wins]] } }
  primary.heroAugmentStages = { '22': { '1': [['1048', games, wins]] } }
  primary.heroAugmentCombos = { '22': [{ augmentIds: ['1048', '1205'], games, wins }] }
}

describe('v1.0.1 dynamic preceding-patch evidence', () => {
  it.each(['all', 'high'] as const)(
    'decays at 0/150/300 matches in %s, preserving all hero and single-card totals',
    (band) => {
      for (const [matches, weight, expected] of [
        [0, 0.5, 120],
        [150, 0.25, 110],
        [300, 0, 100]
      ]) {
        const { base, primary, fallback } = scenario(matches, band)
        const next = mergeCnOverlayIntoBundle(base, primary, fallback)
        expect(cnFallbackWeight(matches)).toBe(weight)
        expect(counts(next)).toEqual([expected, expected, expected])
        expect(next.heroes['22']).toEqual(base.heroes['22'])
        expect(next.heroAugments['22']).toEqual(base.heroAugments['22'])
        const source = next.extensionSources?.find(
          (row) => row.scope === 'cn-stats/normal/adjacent-minor-highdim-only'
        )
        if (weight)
          expect(source?.source).toContain(
            `136 局去重样本） · 跨小补丁过渡先验（16.23 → 16.24，衰减权重） · weight=${weight}`
          )
        else expect(source).toBeUndefined()
        expect(mergeCnOverlayIntoBundle(next, primary, fallback)).toEqual(next)
        expect(mergeCnOverlayIntoBundle(next, null)).toBe(base)
      }
    }
  )
  it('lets every individual current row take over at 20 raw samples without affecting other rows', () => {
    const { base, primary, fallback } = scenario(150)
    setCurrentRows(primary!, 20, 15)
    const next = mergeCnOverlayIntoBundle(base, primary, fallback)
    // Same-patch existing stage minimum stays 30; fallback still retires at 20 raw stage samples.
    expect(counts(next)).toEqual([140, 100, 140])
    expect(next.componentSources?.['cn-augment-item:22:1048:3031']).not.toContain('跨小补丁')
    primary!.heroAugmentStages['22']['1']!.push(['1205', 9, 5])
    fallback.heroAugmentStages['22']['1']!.push(['1205', 40, 30])
    const more = mergeCnOverlayIntoBundle(base, primary, fallback)
    expect(more.heroAugmentStages!['22']['1']!.find((row) => row[0] === '1205')?.[1]).toBe(10)
  })
  it('breaks each previous prior at 10 samples and >10 percentage points, using unordered pair identity', () => {
    const { base, primary, fallback } = scenario(150)
    setCurrentRows(primary!, 10, 3)
    expect(counts(mergeCnOverlayIntoBundle(base, primary, fallback))).toEqual([120, 100, 100])
    expect(allowCnFallback([10, 6], 40, 28)).toBe(true) // Exactly ten percentage points is allowed.
    expect(allowCnFallback([10, 6], 40, 29)).toBe(false)
    expect(allowCnFallback([9, 0], 40, 40)).toBe(true)
    expect(allowCnFallback([20, 15], 40, 30)).toBe(false)
    setCurrentRows(primary!, 19, 14)
    expect(counts(mergeCnOverlayIntoBundle(base, primary, fallback))).toEqual([148, 110, 110])
  })
  it('intersects deleted, disabled and quest equipment/augments with the current catalog in both snapshots', () => {
    const { base, primary, fallback } = scenario(150)
    base.heroAugmentItems = {}
    base.heroAugmentStages = {}
    base.heroAugmentCombos = {}
    delete base.items['3031']
    base.excludedAugmentIds = ['1048']
    setCurrentRows(primary!, 40, 30)
    const next = mergeCnOverlayIntoBundle(base, primary, fallback)
    expect(next.heroAugmentItems).toEqual({})
    expect(next.heroAugmentStages).toEqual({})
    expect(next.heroAugmentCombos).toEqual({})
  })
  it('keeps 2-argument adjacent callers compatible, activates at 50 and rejects distant/major/chaos patches', () => {
    const { base, fallback } = scenario()
    fallback.matchesCount = 50
    fallback.playerSamples = 500
    expect(counts(mergeCnOverlayIntoBundle(base, fallback))).toEqual([120, 120, 120])
    for (const patch of ['16.22', '16.25', '15.24'])
      expect(mergeCnOverlayIntoBundle(base, { ...fallback, patch })).toBe(base)
    expect(
      mergeCnOverlayIntoBundle(base, { ...fallback, matchesCount: 49, playerSamples: 490 })
    ).toBe(base)
    base.meta.mode = 'chaos'
    expect(mergeCnOverlayIntoBundle(base, null, fallback)).toBe(base)
  })
  it('records separate same-patch and transition counts/weights and never mutates either snapshot', () => {
    const { base, primary, fallback } = scenario(150)
    const before = structuredClone([base, primary, fallback])
    primary!.heroAugments = { '22': [['1048', 100, 80]] }
    const next = mergeCnOverlayIntoBundle(base, primary, fallback)
    expect(next.heroAugments['22'][0].slice(1, 3)).toEqual([300, 210])
    expect(next.extensionSources?.slice(-2).map((row) => row.source)).toEqual([
      expect.stringContaining('150 局去重样本） · weight=2'),
      expect.stringContaining('weight=0.25')
    ])
    // Capture mutations made before fusion, not the deliberate fixture customization above.
    expect(base).toEqual(before[0])
    expect(fallback).toEqual(before[2])
  })
})
