import { describe, expect, it } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { datasetExtensions } from '../src/shared/datasetExtensions'
import { buildSeedMechanics } from '../src/shared/seedMechanics'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { trackBuildPath } from '../src/main/ai/buildPathTracker'
import { canRecommendItem, itemConstraint } from '../src/main/ai/itemConstraints'
import { pickedItemRequirements } from '../src/main/ai/augmentItemRules'
import { augmentEffect } from '../src/main/ai/augmentItemRules'
import { planDynamicItems } from '../src/main/ai/dynamicItemPlanner'

function setup() {
  const bundle = readSeedBundle()
  const heroId = '22'
  bundle.heroes[heroId] = { ...bundle.heroes[heroId], smoothedWinRate: 0.5 }
  bundle.augments['1337'] = { ...bundle.augments['1048'], id: '1337', name: '结算替换卡测试' }
  bundle.heroAugments[heroId] = [
    ['1048', 8000, 4560, 0],
    ['1205', 50, 40, 1],
    ['1337', 8000, 7200, 0]
  ]
  const state = makeGameState({ myHeroId: heroId, currentLevel: 3, connectionMode: 'live-in-game' })
  const evaluate = (ids = ['1048', '1205', '1337']) =>
    evaluateSituationalAugments(
      bundle,
      state,
      heroId,
      analyzeMatchContext(bundle, state, heroId).threatRadar,
      ids
    )
  return { bundle, state, heroId, evaluate }
}

describe('calibrated scoring and crown gates', () => {
  it('excludes biased final-slot observations and prevents a tiny sample from receiving a crown', () => {
    const { bundle, evaluate } = setup()
    bundle.excludedAugmentIds = ['1337']
    const rows = evaluate()
    expect(rows.find((row) => row.augmentId === '1337')).toMatchObject({
      excluded: true,
      rankingScore: 0,
      ruleAdjustment: 0,
      isRecommendedPick: false
    })
    expect(rows.find((row) => row.augmentId === '1205')).toMatchObject({
      lowSampleRelative: true,
      isRecommendedPick: false
    })
    expect(rows.find((row) => row.isRecommendedPick)?.augmentId).toBe('1048')
    expect(rows.find((row) => row.augmentId === '1048')?.rarityRank?.total).toBeGreaterThan(0)
  })
  it('uses reference-only semantics when the whole offer has fewer than 200 observations', () => {
    const { bundle, evaluate } = setup()
    bundle.heroAugments['22'] = [
      ['1048', 199, 119, 1],
      ['1205', 100, 60, 1]
    ]
    expect(
      evaluate(['1048', '1205']).every((row) => !row.isRecommendedPick && row.referenceOnly)
    ).toBe(true)
  })
  it('clamps orthogonal rules and fixes hard conflicts at exactly minus twenty', () => {
    const { state, evaluate } = setup()
    state.pickedAugmentIds = ['1048']
    state.currentItemIds = ['3089']
    state.currentLevel = 3
    for (const row of evaluate()) {
      expect(row.ruleAdjustment).toBeLessThanOrEqual(4.8)
      expect(row.ruleAdjustment).toBeGreaterThanOrEqual(-6)
      expect(row.adjustmentBuckets?.combo ?? 0).toBeLessThanOrEqual(2.8)
      expect(row.adjustmentBuckets?.route ?? 0).toBeLessThanOrEqual(1.8)
    }
    const { bundle } = setup()
    const basics = Object.values(bundle.augments).find((a) => a.name === '回归基本功')!
    const ultimate = Object.values(bundle.augments).find((a) => /终极刷新/.test(a.name))!
    state.pickedAugmentIds = [basics.id]
    const ctx = analyzeMatchContext(bundle, state, '22')
    expect(
      evaluateSituationalAugments(bundle, state, '22', ctx.threatRadar, [ultimate.id])[0]
    ).toMatchObject({ hasConflict: true, ruleAdjustment: -20 })
  })
  it('changes scaling timing between first and fourth offer, and disables timing rules with observed stages', () => {
    const { bundle, state, evaluate } = setup()
    bundle.augments['1205'] = { ...bundle.augments['1205'], desc: '任务：永久叠加法术强度' }
    const early = evaluate(['1205'])[0]
    state.currentLevel = 15
    const late = evaluate(['1205'])[0]
    expect(early.ruleAdjustment).toBeGreaterThan(late.ruleAdjustment)
    bundle.heroAugmentStages = { '22': { '4': [['1205', 2000, 1300]] } }
    const staged = evaluate(['1205'])[0]
    expect(staged.adjustmentBuckets?.timing).toBe(0)
    expect(staged.baselineScore).toBeGreaterThan(late.baselineScore!)
  })
  it('uses one smoothed cohort even when legacy high-band metadata is present', () => {
    const { bundle } = setup()
    bundle.heroAugments['22'] = [['1048', 20, 20, 1]]
    const defaultStat = buildHeroDetailGuide(bundle, '22')!.augments[0]
    bundle.meta.activeBand = 'high'
    bundle.heroAugmentsAll = { '22': [['1048', 8000, 4000, 0]] }
    bundle.heroBaseRatesAll = { '22': 0.5 }
    const guide = buildHeroDetailGuide(bundle, '22')!
    const stat = guide.augments[0]
    expect(stat).toEqual(defaultStat)
    expect(stat.smoothedWinRate).toBeLessThan(0.6)
    expect(stat.rawWinRate).toBe(1)
  })
})

describe('versioned extension contracts', () => {
  it('accepts old bundles but rejects malformed new counts, ratios, styles and provenance', () => {
    const valid = readSeedBundle()
    expect(parseSeedBundle(valid)).not.toBeNull()
    expect(
      parseSeedBundle({ ...valid, heroAugmentStages: { '22': { '4': [['1048', 500, 501]] } } })
    ).toBeNull()
    expect(
      parseSeedBundle({ ...valid, heroBuildPaths: { '22': [{ id: 'broken', style: 'UNKNOWN' }] } })
    ).toBeNull()
    expect(
      parseSeedBundle({ ...valid, itemConstraints: { '3157': { purchasable: true, armor: -5 } } })
    ).toBeNull()
    expect(
      parseSeedBundle({
        ...valid,
        itemRecipes: { '3089': { from: [], totalGold: 3500, baseGold: 1100 } }
      })
    ).toBeNull()
    expect(
      parseSeedBundle({
        ...valid,
        itemRecipes: { '3089': { from: ['1058'], totalGold: 3500, baseGold: Number.NaN } }
      })
    ).toBeNull()
    expect(
      parseSeedBundle({
        ...valid,
        extensionSources: [{ source: '', version: '', scope: '', license: '' }]
      })
    ).toBeNull()
  })
  it('consumes exclusions and component provenance without inheriting missing optional statistics', () => {
    const ext = datasetExtensions(
      {
        excluded_augments: { '1337': 'replaced' },
        components: { core: { reused_from: { patch: '16.22' } } }
      },
      '16.23',
      'normal/all'
    )
    expect(ext.excludedAugmentIds).toEqual(['1337'])
    expect(ext.componentSources?.core).toContain('16.22')
    expect(ext.heroAugmentStages).toBeUndefined()
    expect(() => datasetExtensions({}, '16.23', 'normal', { heroAugmentStages: {} })).toThrow(
      '来源'
    )
  })
  it('ships the reviewed mechanism data and usable offline build paths in the default seed bundle', () => {
    const bundle = readSeedBundle()
    expect(
      Object.values(bundle.heroCombatProfiles ?? {}).filter((profile) => profile.hasHardCc).length
    ).toBeGreaterThanOrEqual(60)
    for (const id of ['1071', '1115', '1170']) {
      expect(bundle.augmentEffects?.[id]?.rangeBonus).toBeGreaterThan(0)
    }
    expect(bundle.augmentEffects?.['1319']?.anyOfItems).toEqual(['3068', '6664'])
    expect(pickedItemRequirements(bundle, ['1319'], new Set(), 0.6).required[0]?.itemId).toBe(
      '6664'
    )
    expect(pickedItemRequirements(bundle, ['1319'], new Set(), 0.54).required[0]?.itemId).toBe(
      '3068'
    )
    const standaloneUpgrades = new Set(['升级：冥火之拥', '升级：激发之匣', '升级：兹若特传送门'])
    const upgrades = Object.entries(bundle.augments).filter(
      ([, augment]) => /^升级[：:]/.test(augment.name) && !standaloneUpgrades.has(augment.name)
    )
    expect(upgrades.length).toBeGreaterThan(5)
    expect(
      upgrades.filter(
        ([id]) =>
          !bundle.augmentEffects?.[id]?.requiredItems?.length &&
          !bundle.augmentEffects?.[id]?.anyOfItems?.length
      )
    ).toEqual([])
    expect(bundle.augmentEffects?.['1996']).toMatchObject({
      anyOfItems: ['2510', '3078', '3100', '3508', '6662']
    })
    expect(bundle.augmentEffects?.['1996']?.requiredItems).toBeUndefined()
    expect(augmentEffect({ ...bundle, augmentEffects: {} }, '1996')).toMatchObject({
      anyOfItems: ['2510', '3078', '3100', '3508', '6662']
    })
    expect(augmentEffect({ ...bundle, augmentEffects: {} }, '1996').requiredItems).toBeUndefined()
    expect(itemConstraint(bundle, '3302').exclusiveGroups).toContain('lastwhisper')
    const legacyBundle = { ...bundle, itemConstraints: undefined }
    expect(
      canRecommendItem(legacyBundle, makeGameState({ currentItemIds: ['3302'] }), '3036')
    ).toBe(false)
    expect(Object.keys(bundle.heroBuildPaths ?? {}).length).toBeGreaterThan(100)
    expect(
      Object.values(bundle.heroBuildPaths ?? {})
        .flat()
        .every((path) => path.source === 'derived-from-aramhex')
    ).toBe(true)
    expect(bundle.heroBuildPaths?.['22']?.some((path) => path.style === 'AP')).toBe(true)
    expect(bundle.heroBuildPaths?.['22']?.some((path) => path.style.startsWith('AD_'))).toBe(true)
    expect(
      Object.values(bundle.heroBuildPaths ?? {})
        .flat()
        .every((path) => path.boots.length > 0)
    ).toBe(true)
    const tracked = trackBuildPath(bundle, makeGameState({ myHeroId: '22' }), '22')
    expect(tracked).not.toBeNull()
    expect(tracked?.label).toContain('AramHex')
  })
  it('ships complete same-patch item recipe coverage with named, priced referenced components', () => {
    const bundle = readSeedBundle()
    const recipes = bundle.itemRecipes ?? {}
    expect(Object.keys(recipes).length).toBeGreaterThan(0)
    for (const id of ['3031', '3089', '3078', '3157', '3036']) {
      expect(recipes[id]?.from.length).toBeGreaterThan(0)
    }
    for (const recipe of Object.values(recipes)) {
      expect(recipe.totalGold).toBeGreaterThanOrEqual(0)
      expect(recipe.baseGold).toBeGreaterThanOrEqual(0)
      for (const childId of recipe.from) {
        expect(bundle.items[childId]?.name).toBeTruthy()
        expect(Number.isFinite(bundle.items[childId]?.totalGold)).toBe(true)
      }
    }
  })
  it('uses actual shop metadata and treats ordinary recipe edges separately from evolution', () => {
    const bundle = readSeedBundle()
    delete bundle.items['2420']
    const data = {
      data: {
        '3157': {
          from: ['2420', '1058'],
          gold: { total: 3250, base: 450, purchasable: true },
          into: ['9999'],
          stats: { FlatArmorMod: 50 },
          maps: { '12': true }
        },
        '228002': {
          gold: { purchasable: true },
          stats: { FlatArmorMod: 50 },
          maps: { '12': true }
        },
        '2420': {
          name: '探索者的护臂',
          plaintext: '升级护甲',
          tags: ['Armor'],
          gold: { total: 1600 }
        }
      }
    }
    bundle.items['228002'] = {
      ...bundle.items['3157'],
      id: '228002',
      fullDesc: '需要强化符文：专属任务'
    }
    const ext = buildSeedMechanics(bundle, data, {})
    expect(ext.itemConstraints?.['3157']).toMatchObject({ purchasable: true, armor: 50 })
    expect(ext.itemConstraints?.['3157'].evolvesInto).toBeUndefined()
    expect(ext.itemRecipes?.['3157']).toMatchObject({
      from: ['2420', '1058'],
      totalGold: 3250,
      baseGold: 450
    })
    expect(bundle.items['2420']).toMatchObject({
      name: '探索者的护臂',
      category: 'other',
      totalGold: 1600,
      types: ['Armor']
    })
    expect(ext.itemConstraints?.['228002']).toMatchObject({
      purchasable: false,
      acquisition: 'quest'
    })
    expect(ext.itemConstraints?.['1001'].evolvesInto).toContain('3158')
  })

  it('recommends a purchasable standard shoe against a balanced no-hard-control lineup', () => {
    const bundle = readSeedBundle()
    bundle.heroes['22'] = { ...bundle.heroes['22'], topShoes: [] }
    bundle.heroBuildPaths = {}
    const state = makeGameState({ myHeroId: '22', enemyHeroIds: ['15', '29', '30', '38', '12'] })
    const context = analyzeMatchContext(bundle, state, '22')
    const plan = planDynamicItems(bundle, state, buildHeroDetailGuide(bundle, '22'), context)

    expect(state.pickedAugmentIds).toEqual([])
    expect(context.route.source).toBe('hero-default')
    expect(plan.recommendedShoe).not.toBeNull()
    expect(bundle.items[plan.recommendedShoe!.itemId]).toBeDefined()
    expect(plan.recommendedShoe?.reason).toContain('常规鞋参考')
  })
})
