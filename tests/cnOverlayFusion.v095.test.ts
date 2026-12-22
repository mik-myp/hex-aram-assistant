import { describe, expect, it } from 'vitest'
import { isAdjacentMinorPatch, mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { cnOverlay } from './helpers/cnStatsFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

function scenario(patch = '16.23', activeBand: 'all' | 'high' = 'all') {
  const base = readSeedBundle(),
    overlay = cnOverlay(patch)
  base.meta = { ...base.meta, patch: '16.23', activeBand }
  base.heroes['22'] = {
    ...base.heroes['22'],
    games: 1000,
    wins: 500,
    winRate: 0.5,
    smoothedWinRate: 0.5
  }
  base.heroAugments['22'] = [
    ['1048', 100, 50, 1],
    ['1205', 100, 50, 1]
  ]
  base.heroItems['22'] = [['3031', 100, 50]]
  base.heroAugmentItems['22'] = { '1048': [['3031', base.items['3031'].name, 100, 50]] }
  base.heroAugmentStages = { '22': { '1': [['1048', 100, 50]] } }
  base.heroAugmentCombos = { '22': [{ augmentIds: ['1048', '1205'], games: 100, wins: 50 }] }
  overlay.matchesCount = 100
  overlay.playerSamples = 1000
  overlay.heroes = { '22': [100, 60] }
  overlay.heroAugments = {
    '22': [
      ['1048', 100, 60],
      ['1205', 100, 60]
    ]
  }
  overlay.heroItems = { '22': [['3031', 100, 60]] }
  overlay.heroAugmentItems = { '22': { '1048': [['3031', 40, 30]] } }
  overlay.heroAugmentStages = { '22': { '1': [['1048', 40, 30]] } }
  overlay.heroAugmentCombos = { '22': [{ augmentIds: ['1048', '1205'], games: 40, wins: 30 }] }
  return { base, overlay }
}
const highCounts = (bundle: ReturnType<typeof readSeedBundle>) => ({
  item: bundle.heroAugmentItems['22']['1048'][0].slice(2, 4),
  stage: bundle.heroAugmentStages?.['22']['1']?.[0].slice(1),
  pair: [bundle.heroAugmentCombos?.['22'][0].games, bundle.heroAugmentCombos?.['22'][0].wins]
})

describe('v0.9.5 CN fusion policy matrix', () => {
  it.each([
    ['16.22', '16.23', true],
    ['16.23', '16.24', true],
    ['16.9', '16.10', true],
    ['16.23', '16.23', false],
    ['16.24', '16.23', false],
    ['15.24', '16.1', false],
    ['16.21', '16.23', false],
    ['16.23.1', '16.24', false],
    ['16.23', '16.024', false]
  ])('checks adjacent minor patch %s -> %s', (old, current, adjacent) => {
    expect(isAdjacentMinorPatch(old, current)).toBe(adjacent)
  })
  it.each([
    ['16.23', 'all', 2, 180, 110],
    ['16.23', 'high', 1, 140, 80],
    ['16.22', 'all', 0.5, 120, 65],
    ['16.22', 'high', 0.5, 120, 65]
  ] as const)('fuses %s / %s high dimensions at weight %s', (patch, band, weight, games, wins) => {
    const { base, overlay } = scenario(patch, band),
      before = structuredClone(base)
    const next = mergeCnOverlayIntoBundle(base, overlay)
    expect(highCounts(next)).toEqual({
      item: [games, wins],
      stage: [games, wins],
      pair: [games, wins]
    })
    expect(next.componentSources?.['cn-stage:22:1']).toContain(`weight=${weight}`)
    if (patch === '16.22' || band === 'high') {
      for (const key of [
        'heroes',
        'heroAugments',
        'heroItems',
        'coreBuilds',
        'heroSpells',
        'heroBuildPaths'
      ] as const) {
        expect(next[key]).toBe(base[key])
      }
    } else expect([next.heroes['22'].games, next.heroes['22'].wins]).toEqual([1200, 620])
    expect(next.extensionSources?.at(-1)?.scope).toBe(
      patch === '16.22'
        ? 'cn-stats/normal/adjacent-minor-highdim-only'
        : band === 'high'
          ? 'cn-stats/normal/high-band-highdim-only'
          : 'cn-stats/normal/all'
    )
    if (patch === '16.22')
      expect(next.extensionSources?.at(-1)?.source).toContain(
        '跨小补丁过渡先验（16.22 → 16.23，衰减权重）'
      )
    expect(base).toEqual(before)
    expect(parseSeedBundle(next)).not.toBeNull()
  })
  it('enforces raw row thresholds before weighting and minimum matches before activating', () => {
    for (const [patch, minimums, minimumMatches] of [
      ['16.23', [5, 30, 20], 10],
      ['16.22', [40, 40, 40], 50]
    ] as const) {
      const { base, overlay } = scenario(patch, 'high')
      base.heroAugmentItems = {}
      base.heroAugmentStages = {}
      base.heroAugmentCombos = {}
      overlay.matchesCount = minimumMatches
      overlay.playerSamples = minimumMatches * 10
      // Same-patch row bounds require enough per-hero possible samples for the stage minimum.
      if (patch === '16.23') {
        overlay.matchesCount = 20
        overlay.playerSamples = 200
        overlay.heroes = {}
        overlay.heroAugments = {}
        overlay.heroItems = {}
      }
      const [item, stage, pair] = minimums
      const fill = (delta: number) => {
        overlay.heroAugmentItems!['22']['1048'] = [['3031', item + delta, 0]]
        overlay.heroAugmentStages['22']['1'] = [['1048', stage + delta, 0]]
        overlay.heroAugmentCombos['22'][0] = {
          augmentIds: ['1048', '1205'],
          games: pair + delta,
          wins: 0
        }
      }
      fill(-1)
      expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
      fill(0)
      expect(mergeCnOverlayIntoBundle(base, overlay)).not.toBe(base)
      overlay.matchesCount = minimumMatches - 1
      overlay.playerSamples = (minimumMatches - 1) * 10
      expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
    }
    const { base, overlay } = scenario()
    overlay.matchesCount = 10
    overlay.playerSamples = 100
    overlay.heroes = {}
    overlay.heroAugments = {}
    overlay.heroItems = {}
    overlay.heroAugmentItems = {}
    overlay.heroAugmentStages = {}
    overlay.heroAugmentCombos = {}
    expect(mergeCnOverlayIntoBundle(base, overlay)).not.toBe(base)
  })
  it('intersects old observed membership with the current legal catalog and rejects removed or quest rows', () => {
    const { base, overlay } = scenario('16.22', 'high')
    base.heroAugmentItems = {}
    base.heroAugmentStages = {}
    base.heroAugmentCombos = {}
    overlay.heroAugmentItems!['22']['1048'].push(
      ['3006', 40, 30],
      ['1036', 40, 30],
      ['994403', 40, 30],
      ['223069', 40, 30]
    )
    expect(
      mergeCnOverlayIntoBundle(base, overlay).heroAugmentItems['22']['1048'].map((row) => row[0])
    ).toEqual(['3031'])
    overlay.heroItems = {}
    expect(mergeCnOverlayIntoBundle(base, overlay).heroAugmentItems).toEqual({})
    overlay.heroAugments = {}
    expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
    overlay.heroAugments = {
      '22': [
        ['1048', 100, 60],
        ['1205', 100, 60]
      ]
    }
    base.excludedAugmentIds = ['1048']
    expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
    base.excludedAugmentIds = []
    overlay.heroes = {}
    expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
  })
  it('requires current shop legality and current hero/augment/item membership', () => {
    const { base, overlay } = scenario('16.22', 'high')
    base.heroAugmentItems = {}
    base.heroAugmentStages = {}
    base.heroAugmentCombos = {}
    base.itemConstraints!['3031'] = { purchasable: false, acquisition: 'quest' }
    expect(mergeCnOverlayIntoBundle(base, overlay).heroAugmentItems).toEqual({})
    delete base.augments['1048']
    expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
    const fresh = scenario('16.22', 'high')
    delete fresh.base.heroes['22']
    expect(mergeCnOverlayIntoBundle(fresh.base, fresh.overlay)).toBe(fresh.base)
  })
  it('rejects cross-major, rollback, distant, low-sample, and chaos policies', () => {
    for (const patch of ['15.24', '16.24', '16.21']) {
      const { base, overlay } = scenario(patch)
      expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
    }
    const { base, overlay } = scenario('16.22')
    overlay.matchesCount = 49
    overlay.playerSamples = 490
    expect(mergeCnOverlayIntoBundle(base, overlay)).toBe(base)
    const chaos = { ...base, meta: { ...base.meta, mode: 'chaos' } }
    expect(mergeCnOverlayIntoBundle(chaos, scenario().overlay)).toBe(chaos)
  })
  it('is idempotent, ignores reversed duplicate pairs, and replaces the transition with a fresh same-patch prior', () => {
    const { base, overlay } = scenario('16.22')
    overlay.heroAugmentCombos['22'].push({ augmentIds: ['1205', '1048'], games: 40, wins: 30 })
    const first = mergeCnOverlayIntoBundle(base, overlay)
    expect(mergeCnOverlayIntoBundle(first, overlay)).toEqual(first)
    expect(mergeCnOverlayIntoBundle(first, overlay).extensionSources).toHaveLength(
      (base.extensionSources?.length ?? 0) + 1
    )
    const current = scenario().overlay
    expect(mergeCnOverlayIntoBundle(first, current)).toEqual(
      mergeCnOverlayIntoBundle(base, current)
    )
    expect(mergeCnOverlayIntoBundle(first, null)).toBe(base)
    const { base: empty, overlay: odd } = scenario('16.22', 'high')
    empty.heroAugmentItems = {}
    empty.heroAugmentStages = {}
    empty.heroAugmentCombos = {}
    odd.heroAugmentItems!['22']['1048'] = [['3031', 41, 21]]
    expect(
      mergeCnOverlayIntoBundle(empty, odd).heroAugmentItems['22']['1048'][0].slice(2, 4)
    ).toEqual([20, 10])
  })
  it('records the measured five-scenario acceptance matrix', () => {
    const full = scenario(),
      high = scenario('16.23', 'high'),
      adjacent = scenario('16.22')
    const rows = [full, high, adjacent].map(({ base, overlay }) => {
      const merged = mergeCnOverlayIntoBundle(base, overlay)
      return {
        patch: overlay.patch,
        band: base.meta.activeBand,
        heroes: [merged.heroes['22'].games, merged.heroes['22'].wins],
        high: highCounts(merged),
        scope: merged.extensionSources?.at(-1)?.scope
      }
    })
    console.log(
      'FUSION_MATRIX_EVIDENCE',
      JSON.stringify({
        rows,
        rejected: ['15.24', '16.24'].map((patch) => {
          const { base, overlay } = scenario(patch)
          return { patch, identical: mergeCnOverlayIntoBundle(base, overlay) === base }
        }),
        idempotent: highCounts(
          mergeCnOverlayIntoBundle(mergeCnOverlayIntoBundle(full.base, full.overlay), full.overlay)
        )
      })
    )
  })
})
