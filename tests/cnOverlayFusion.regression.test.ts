import { describe, expect, it } from 'vitest'
import { fuseCnCounts, mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { parseCnStatsOverlay } from '../src/shared/cnStatsSchema'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { scoringBaseline } from '../src/main/ai/scoringBaseline'
import { scoreFactors } from '../src/main/ai/augmentScoreFactors'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { planDynamicItems } from '../src/main/ai/dynamicItemPlanner'
import { resolveHeroGuideShoe } from '../src/shared/heroGuideUtils'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { cnOverlay } from './helpers/cnStatsFixtures'

describe('CN empirical Bayes fusion and recommendation consumers', () => {
  it('returns the identical base on ineligible policy or a high-dimensional policy with no eligible rows', () => {
    const base = readSeedBundle()
    expect(mergeCnOverlayIntoBundle(base, null)).toBe(base)
    expect(mergeCnOverlayIntoBundle(base, cnOverlay('16.22'))).toBe(base)
    expect(
      mergeCnOverlayIntoBundle(base, { ...cnOverlay(), matchesCount: 9, playerSamples: 90 })
    ).toBe(base)
    const high = { ...base, meta: { ...base.meta, activeBand: 'high' as const } }
    expect(mergeCnOverlayIntoBundle(high, cnOverlay())).toBe(high)
    const chaos = { ...base, meta: { ...base.meta, mode: 'chaos' } }
    expect(mergeCnOverlayIntoBundle(chaos, cnOverlay())).toBe(chaos)
  })
  it('activates real stage evidence at 30 and disables handwritten early/late timing rules', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    base.augments['1205'] = { ...base.augments['1205'], desc: '任务：永久叠加法术强度' }
    overlay.heroAugmentStages = {
      '22': {
        '4': [
          ['1205', 30, 27],
          ['1048', 29, 29]
        ]
      }
    }
    const bundle = mergeCnOverlayIntoBundle(base, overlay),
      state = makeGameState({ myHeroId: '22', currentLevel: 15 })
    const guide = buildHeroDetailGuide(bundle, '22')!,
      ctx = analyzeMatchContext(bundle, state, '22')
    const without = scoringBaseline(base, state, '22', '1205', guide)
    const withStage = scoringBaseline(bundle, state, '22', '1205', guide)
    expect(withStage.hasStage).toBe(true)
    expect(withStage.baseline).toBeGreaterThan(without.baseline)
    expect(
      scoreFactors(
        bundle,
        state,
        ctx,
        bundle.augments['1205'],
        withStage.baseline,
        withStage.hasStage
      ).buckets.timing
    ).toBe(0)
    expect(bundle.heroAugmentStages?.['22']?.['4']?.some((row) => row[0] === '1048')).toBe(false)
    expect(base.heroAugmentStages).toBeUndefined()
  })
  it.each([
    [1000, 1000, 2.8],
    [1000, 0, -2]
  ] as const)(
    'uses CN pairs at 100+ effective samples and clamps the combo bucket (%i/%i)',
    (games, wins, expected) => {
      const base = readSeedBundle(),
        overlay = cnOverlay()
      base.heroes['22'] = { ...base.heroes['22'], smoothedWinRate: 0.5 }
      overlay.heroAugmentCombos = { '22': [{ augmentIds: ['1048', '1205'], games, wins }] }
      const bundle = mergeCnOverlayIntoBundle(base, overlay)
      const state = makeGameState({ myHeroId: '22', pickedAugmentIds: ['1048'] }),
        ctx = analyzeMatchContext(bundle, state, '22')
      const result = scoreFactors(bundle, state, ctx, bundle.augments['1205'], 50, false)
      expect(result.buckets.combo).toBe(expected)
      expect(
        result.factors.some((f) => f.reason.includes(`国服融合组合（${games * 2}加权样本`))
      ).toBe(true)
      overlay.heroAugmentCombos['22'][0].games = 49
      overlay.heroAugmentCombos['22'][0].wins = 25
      const cold = mergeCnOverlayIntoBundle(base, overlay)
      expect(
        scoreFactors(cold, state, ctx, cold.augments['1205'], 50, false).factors.some((f) =>
          f.reason.includes('国服融合组合')
        )
      ).toBe(false)
    }
  )
  it('fills top-two real boots and every existing build path and labels the planner', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    overlay.heroes = { '22': [100, 50] }
    overlay.heroBoots = {
      '22': [
        ['3006', 60, 32],
        ['3158', 40, 22],
        ['3047', 29, 18],
        ['3031', 50, 30]
      ]
    }
    const bundle = mergeCnOverlayIntoBundle(base, overlay)
    expect(bundle.heroes['22'].topShoes?.map((row) => row.itemId)).toEqual(['3006', '3158'])
    expect(
      bundle.heroBuildPaths?.['22']?.every((path) => path.boots.join(',') === '3006,3158')
    ).toBe(true)
    const state = makeGameState({ myHeroId: '22' }),
      ctx = analyzeMatchContext(bundle, state, '22')
    expect(
      planDynamicItems(bundle, state, buildHeroDetailGuide(bundle, '22'), ctx).recommendedShoe
        ?.reason
    ).toContain('国服海斗实测常见鞋')
    expect(parseSeedBundle(bundle)).not.toBeNull()
  })
  it('provides a valid reference shoe until observed CN shoes replace it', () => {
    const base = readSeedBundle()
    base.heroes['22'] = { ...base.heroes['22'], topShoes: [] }
    const path = base.heroBuildPaths?.['22']?.[0]
    expect(path).toBeDefined()
    base.heroBuildPaths = {
      '22': [{ ...path!, boots: ['1001', '3006', '3158', '3031', '999999'] }]
    }
    const referenceGuide = buildHeroDetailGuide(base, '22')!
    expect(referenceGuide.referenceBootIds).toEqual(['3006', '3158'])
    expect(resolveHeroGuideShoe(referenceGuide, base.items)).toMatchObject({
      item: { id: '3006' },
      observed: false
    })

    const overlay = cnOverlay()
    overlay.heroes = { '22': [100, 50] }
    overlay.heroBoots = { '22': [['3158', 60, 35]] }
    const observedGuide = buildHeroDetailGuide(mergeCnOverlayIntoBundle(base, overlay), '22')!
    expect(resolveHeroGuideShoe(observedGuide, base.items)).toMatchObject({
      item: { id: '3158' },
      observed: true
    })
  })
  it('blends single-boot CN observations with prior second boot and smooths win rates', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    base.heroes['22'] = {
      ...base.heroes['22'],
      games: 1_000_000,
      wins: 500_000,
      topShoes: [
        { itemId: '3006', pickRate: 0.65, winRate: 0.51 },
        { itemId: '3158', pickRate: 0.25, winRate: 0.5 }
      ]
    }
    overlay.heroes = { '22': [80, 44] }
    overlay.heroBoots = {
      '22': [
        ['3006', 32, 24],
        ['3158', 18, 10]
      ]
    }
    const bundle = mergeCnOverlayIntoBundle(base, overlay)
    expect(bundle.heroes['22'].topShoes?.map((row) => row.itemId)).toEqual(['3006', '3158'])
    // Smoothed rather than raw 24/32 = 0.75
    expect(bundle.heroes['22'].topShoes?.[0].winRate).toBeGreaterThan(0.51)
    expect(bundle.heroes['22'].topShoes?.[0].winRate).toBeLessThan(0.6)
  })
  it('calibrates coreBuilds and heroSpells with CN prior cap against million-game baselines', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    base.heroes['22'] = { ...base.heroes['22'], games: 2_000_000, wins: 1_000_000 }
    base.coreBuilds['22'] = [
      {
        items: ['3031', '3085', '3072'],
        ordered: false,
        games: 500_000,
        winRate: 0.5,
        pickRate: 0.25
      }
    ]
    base.heroSpells['22'] = [['4+32', 1_500_000, 750_000]]
    overlay.heroes = { '22': [300, 180] }
    overlay.coreBuilds = { '22': [{ items: ['3031', '3085', '3072'], games: 200, wins: 160 }] }
    overlay.heroSpells = { '22': [['4_32', 200, 160]] }
    const fused = mergeCnOverlayIntoBundle(base, overlay)
    const core = fused.coreBuilds['22'].find((row) => row.items.join() === '3031,3085,3072')!
    expect(core.winRate).toBeGreaterThan(0.58)
    expect(fused.cnCalibratedWinRates?.['spell:22:4+32']).toBeGreaterThan(0.58)
    const guide = buildHeroDetailGuide(fused, '22')!
    expect(guide.bestSpells[0].winRate).toBeGreaterThan(0.58)
  })
  it('uses the adjacent CN hero sample count as the shoe pick-rate denominator', () => {
    const base = readSeedBundle()
    base.heroes['22'] = { ...base.heroes['22'], topShoes: [] }
    const overlay = cnOverlay('16.23')
    overlay.heroes = { '22': [40, 20] }
    overlay.heroBoots = { '22': [['3006', 30, 18]] }
    const fused = mergeCnOverlayIntoBundle(base, overlay)
    expect(fused.heroes['22'].topShoes?.[0].pickRate).toBeCloseTo(0.75)
  })
  it('updates augments, items, spells and unordered core builds with safe counts without mutating the prior', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    base.heroAugments['22'] = [['1048', 100, 50, 1]]
    base.heroItems['22'] = [['3031', 100, 50]]
    base.heroSpells['22'] = [['4+32', 100, 50]]
    overlay.heroAugments = { '22': [['1048', 1000, 900]] }
    overlay.heroItems = { '22': [['3031', 1000, 900]] }
    overlay.heroSpells = {
      '22': [
        ['4_32', 1000, 900],
        ['4_6', 60, 36]
      ]
    }
    overlay.coreBuilds = { '22': [{ items: ['3031', '3085', '3072'], games: 40, wins: 30 }] }
    const next = mergeCnOverlayIntoBundle(base, overlay)
    expect(next.heroAugments['22'][0].slice(1, 3)).toEqual([400, 320])
    expect(next.heroItems['22'][0]).toEqual(['3031', 400, 320])
    expect(next.heroSpells['22']).toEqual([
      ['4+32', 400, 320],
      ['4+6', 120, 72]
    ])
    const guide = buildHeroDetailGuide(next, '22')!
    expect(guide.bestSpells.map((row) => row.label)).toEqual(['闪现 + 雪球', '闪现 + 疾跑'])
    const rawUnderscoreBundle = {
      ...readSeedBundle(),
      heroSpells: { '22': [['4_32', 100, 50] as [string, number, number]] }
    }
    expect(buildHeroDetailGuide(rawUnderscoreBundle, '22')!.bestSpells[0]).toMatchObject({
      spellIds: ['4', '32'],
      label: '闪现 + 雪球'
    })
    expect(
      next.coreBuilds['22'].find((row) => row.items.join() === '3031,3085,3072')?.ordered
    ).toBe(false)
    expect(next.extensionSources?.at(-1)?.source).toContain('1000 局去重样本')
    expect(base.heroAugments['22'][0]).toEqual(['1048', 100, 50, 1])
    expect(mergeCnOverlayIntoBundle(base, overlay).heroAugments).toEqual(next.heroAugments)
    for (const row of next.heroItems['22'])
      expect(Number.isSafeInteger(row[1]) && Number.isSafeInteger(row[2]) && row[2] <= row[1]).toBe(
        true
      )
    for (const games of [0, 1, 20, 100, 1000, 2_000_000]) {
      const [g, w] = fuseCnCounts(100, 50, games, games)
      expect(w / g).toBeGreaterThanOrEqual(0.5)
      expect(g).toBeLessThanOrEqual(400)
    }
    const [g, w] = fuseCnCounts(Number.MAX_SAFE_INTEGER - 2, Number.MAX_SAFE_INTEGER - 2, 100, 100)
    expect(Number.isSafeInteger(g) && Number.isSafeInteger(w) && w <= g).toBe(true)
  })
  it('rejects malformed remote overlay counters, ratio overflow and duplicate rows', () => {
    expect(parseCnStatsOverlay({ ...cnOverlay(), playerSamples: 1 })).toBeNull()
    expect(
      parseCnStatsOverlay({ ...cnOverlay(), heroAugments: { '22': [['1048', 30, 31]] } })
    ).toBeNull()
    expect(
      parseCnStatsOverlay({
        ...cnOverlay(),
        heroItems: {
          '22': [
            ['3031', 30, 15],
            ['3031', 30, 15]
          ]
        }
      })
    ).toBeNull()
  })
})

describe('conditional hero-augment-item counts', () => {
  it('fuses same-patch conditional samples and records provenance without changing the seed', () => {
    const base = readSeedBundle(),
      overlay = cnOverlay()
    base.heroAugmentItems['22'] = { '1048': [['3031', '无尽之刃', 100, 50]] }
    overlay.heroAugmentItems = {
      '22': {
        '1048': [
          ['3031', 100, 80],
          ['3006', 100, 50],
          ['1036', 100, 50]
        ]
      }
    }
    const fused = mergeCnOverlayIntoBundle(base, overlay)
    expect(fused.heroAugmentItems['22']['1048'][0].slice(0, 4)).toEqual([
      '3031',
      '无尽之刃',
      300,
      210
    ])
    expect(fused.heroAugmentItems['22']['1048']).toHaveLength(1)
    expect(fused.componentSources?.['cn-augment-item:22:1048:3031']).toContain('HexBuddy CN')
    expect(base.heroAugmentItems['22']['1048'][0][2]).toBe(100)
    expect(parseSeedBundle(fused)).not.toBeNull()
    expect(mergeCnOverlayIntoBundle(base, { ...overlay, patch: '16.22' })).toBe(base)
  })
  it.each([
    { bad: {} },
    { '22': { bad: [] } },
    { '22': { '1048': [['3031', 3, 4]] } },
    { '22': { '1048': [['3031', 2001, 1]] } },
    {
      '22': {
        '1048': [
          ['3031', 10, 5],
          ['3031', 10, 5]
        ]
      }
    }
  ])('rejects invalid optional conditional tables %j', (heroAugmentItems) => {
    expect(parseCnStatsOverlay({ ...cnOverlay(), heroAugmentItems })).toBeNull()
  })
})
