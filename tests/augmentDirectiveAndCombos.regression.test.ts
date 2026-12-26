import { describe, expect, it } from 'vitest'
import { buildAugmentActionDirective } from '../src/main/ai/augmentActionDirective'
import { evaluateSpecialConflicts, findGoldenAugmentCombo } from '../src/main/ai/augmentCombos'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { inferredPick, createPickTracker } from '../src/main/game/augmentPickTracker'
import { evaluateRerollAdvice } from '../src/main/ai/rerollAdvisor'
import { buildSeedMechanics } from '../src/shared/seedMechanics'
import type { EffectiveBuildStyle, SituationalAugmentEval } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

function augment(name: string) {
  const result = Object.values(readSeedBundle().augments).find((row) => row.name === name)
  if (!result) throw new Error(`Missing seed augment ${name}`)
  return result
}

describe('Patch 16.23 augment combos and action directives', () => {
  it.each([
    ['溢流', '蓝色屏障', '无限法力引擎'],
    ['坚不可破', '保持坚定', '双抗肉山反伤'],
    ['高压锅', '坦克引擎', '贴脸无限火炉'],
    ['一起抱抱', '死亡之环', '永动机奶盾折磨'],
    ['双发快射', '关键暴击', '暴击特效双修桥'],
    ['升级：耀光', '仁慈打击', '耀光技能穿插流'],
    ['小蜜蜂！！！', '魔法飞弹', '蜜蜂召唤灼烧流'],
    ['远射天资', '神射法师', '超视距狙击特效']
  ])('matches %s + %s as %s', (first, second, expected) => {
    expect(findGoldenAugmentCombo([augment(first)], augment(second))?.comboName).toBe(expected)
  })

  it('keeps reroll summary aligned with a golden-combo keep when all picks are below average', () => {
    const bundle = readSeedBundle()
    const ids = Object.values(bundle.augments)
      .filter((meta) => meta.rarity === 'gold')
      .slice(0, 8)
      .map((meta) => meta.id)
    const scored = (
      augmentId: string,
      rankingScore: number,
      comboName?: string
    ): SituationalAugmentEval => ({
      augmentId,
      isRecommendedPick: false,
      hasConflict: false,
      statistics: {
        games: 2000,
        wins: 1000,
        observedWinRate: 0.5,
        smoothedWinRate: 0.5,
        deltaFromHero: 0,
        lowSample: false
      },
      rankingScore,
      ruleAdjustment: 0,
      verdict: 'A',
      verdictLabel: 'A',
      primaryTag: '',
      situationReasons: [],
      comboName
    })
    const result = evaluateRerollAdvice(
      bundle,
      [],
      [scored(ids[0], 9.8, '机制连招'), scored(ids[1], 9.7), scored(ids[2], 9.6)],
      ids.slice(3).map((id) => scored(id, 10))
    )

    expect(result.rerollAdvice?.shouldReroll).toBe(false)
    expect(result.annotatedCandidates[0].rerollAction).toBe('keep')
    expect(result.rerollAdvice?.summary).toContain('直接锁')
    expect(result.rerollAdvice?.summary).not.toContain('建议刷新')
  })

  it('does not suggest rerolling when the same-rarity reference pool has fewer than four cards', () => {
    const bundle = readSeedBundle()
    const ids = Object.values(bundle.augments)
      .filter((meta) => meta.rarity === 'gold')
      .slice(0, 6)
      .map((meta) => meta.id)
    const scored = (augmentId: string, rankingScore: number): SituationalAugmentEval => ({
      augmentId,
      isRecommendedPick: false,
      hasConflict: false,
      statistics: {
        games: 2000,
        wins: 1000,
        observedWinRate: 0.5,
        smoothedWinRate: 0.5,
        deltaFromHero: 0,
        lowSample: false
      },
      rankingScore,
      ruleAdjustment: 0,
      verdict: 'A',
      verdictLabel: 'A',
      primaryTag: '',
      situationReasons: []
    })
    const result = evaluateRerollAdvice(
      bundle,
      [],
      [scored(ids[0], 9.8), scored(ids[1], 9.7), scored(ids[2], 9.6)],
      ids.slice(3).map((id) => scored(id, 10))
    )

    expect(result.rerollAdvice?.shouldReroll).toBe(false)
    expect(result.rerollAdvice?.summary).toContain('参考不足')
    expect(result.rerollAdvice?.summary).not.toContain('建议刷新')
  })

  it('keeps only physically inverse stat conversions at -20 and allows attack-speed conversion & scope combos', () => {
    const hero = readSeedBundle().heroes['22']
    const conversion = evaluateSpecialConflicts(
      [augment('纯粹主义者 - 术师')],
      augment('双刀流'),
      hero,
      false
    )
    expect(conversion).toBeNull()
    const range = evaluateSpecialConflicts(
      [augment('亮出你的剑')],
      augment('远射天资'),
      hero,
      false
    )
    expect(range).toBeNull()

    const adaptConflict = evaluateSpecialConflicts(
      [augment('物理转魔法')],
      augment('魔法转物理'),
      hero,
      false
    )
    expect(adaptConflict).toMatchObject({
      hardConflict: true,
      penaltyPoints: -20,
      tag: '⚠️ 属性转换冲突'
    })
    const manaConvertConflict = evaluateSpecialConflicts(
      [augment('没法力，没问题')],
      augment('由心及物'),
      hero,
      false
    )
    expect(manaConvertConflict).toMatchObject({
      hardConflict: false,
      penaltyPoints: -2,
      tag: '⚠️ 装备法力转化冲突'
    })
    expect(findGoldenAugmentCombo([augment('没法力，没问题')], augment('由心及物'))).toBeNull()
  })

  it('confirms the Dance with Death spell replacement from the read-only live API signal', () => {
    const bundle = readSeedBundle()
    const mechanics = buildSeedMechanics(bundle, { data: {} }, { data: {} })
    bundle.augmentEffects = { ...bundle.augmentEffects, ...mechanics.augmentEffects }
    expect(bundle.augmentEffects?.['3079']?.grantsSummonerSpells).toContain('与死亡共舞一曲')
    const before = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      liveStats: {
        observedAt: 1000,
        stats: {},
        summonerSpells: ['闪现', '雪球'],
        lastCombatEventAt: null,
        gameTime: 300
      }
    })
    const after = {
      ...before,
      liveStats: {
        ...before.liveStats!,
        observedAt: 2000,
        summonerSpells: ['闪现', '与死亡共舞一曲']
      }
    }
    const tracker = {
      ...createPickTracker(),
      candidateIds: ['3079'],
      dismissedAt: 1500,
      baseline: before,
      preDismissBaseline: before
    }
    expect(inferredPick(bundle, after, tracker, 2000)).toMatchObject({
      augmentId: '3079',
      source: 'api-verified',
      confidence: 0.98
    })
  })

  it.each<[EffectiveBuildStyle, string | undefined, string]>([
    ['AP', 'AP', '3089'],
    ['AD_CRIT', 'AD', '3031'],
    ['AD_ONHIT', 'AD', '3124'],
    ['AD_CASTER', 'AD', '3071'],
    ['TANK', '坦克', '3084'],
    ['SUPPORT', '不拆', '6617'],
    ['AD_CRIT', '不拆', '3031'],
    ['TANK', undefined, '3084']
  ])(
    'recommends a bound first item for %s from published style %s',
    (style, publishedStyle, itemId) => {
      const bundle = readSeedBundle()
      bundle.augmentEffects = { ...bundle.augmentEffects, '1048': {} }
      const ctx = analyzeMatchContext(bundle, makeGameState({ myHeroId: '22' }), '22')
      ctx.effectiveStyle = style
      const guide = buildHeroDetailGuide(bundle, '22')!
      guide.augments.find((row) => row.augmentId === '1048')!.boundItems = [
        { itemId, name: bundle.items[itemId].name, winRate: 0.6, games: 500, style: publishedStyle }
      ]
      const ev: SituationalAugmentEval = {
        augmentId: '1048',
        isRecommendedPick: true,
        hasConflict: false,
        statistics: null,
        rankingScore: 0,
        ruleAdjustment: 0,
        verdict: 'A',
        verdictLabel: 'A',
        primaryTag: '',
        situationReasons: []
      }

      expect(buildAugmentActionDirective(bundle, ev, ctx, guide)).toBe(
        `拿后首件优先【${bundle.items[itemId].name}】`
      )
    }
  )

  it('selects the highest-sample eligible bound first item without reordering published rows', () => {
    const bundle = readSeedBundle()
    bundle.augmentEffects = { ...bundle.augmentEffects, '1048': {} }
    const ctx = analyzeMatchContext(bundle, makeGameState({ myHeroId: '22' }), '22')
    ctx.effectiveStyle = 'AD_CRIT'
    const guide = buildHeroDetailGuide(bundle, '22')!
    const boundItems = [
      { itemId: '3031', name: '低场次首件', winRate: 0.6, games: 499, style: 'AD' },
      { itemId: '3031', name: '次选首件', winRate: 0.6, games: 800, style: 'AD' },
      { itemId: '3089', name: '异流派首件', winRate: 0.6, games: 9000, style: 'AP' },
      { itemId: '3124', name: '不适合暴击装', winRate: 0.6, games: 8000, style: 'AD' },
      {
        itemId: '3031',
        name: '上游低样本告警',
        winRate: 0.6,
        games: 7000,
        style: 'AD',
        lowSample: true
      },
      { itemId: '3036', name: '高样本首件', winRate: 0.6, games: 1200, style: 'AD' }
    ]
    guide.augments.find((row) => row.augmentId === '1048')!.boundItems = boundItems
    const originalRows = structuredClone(boundItems)
    const ev: SituationalAugmentEval = {
      augmentId: '1048',
      isRecommendedPick: true,
      hasConflict: false,
      statistics: null,
      rankingScore: 0,
      ruleAdjustment: 0,
      verdict: 'A',
      verdictLabel: 'A',
      primaryTag: '',
      situationReasons: []
    }

    expect(buildAugmentActionDirective(bundle, ev, ctx, guide)).toBe('拿后首件优先【高样本首件】')
    expect(boundItems).toEqual(originalRows)
    guide.augments.find((row) => row.augmentId === '1048')!.boundItems = [boundItems[0]]
    expect(buildAugmentActionDirective(bundle, ev, ctx, guide)).toBe(
      '本英雄高胜率单卡，顺现有出装拿'
    )
  })

  it('applies directive priority from conflict through combo, item, route, bound item, situation and fallback', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ myHeroId: '22', currentLevel: 7 })
    const ctx = analyzeMatchContext(bundle, state, '22')
    ctx.effectiveStyle = 'AD_CRIT'
    const guide = buildHeroDetailGuide(bundle, '22')!
    const makeEval = (overrides: Partial<SituationalAugmentEval> = {}): SituationalAugmentEval => ({
      augmentId: '1048',
      isRecommendedPick: false,
      hasConflict: false,
      statistics: null,
      rankingScore: 0,
      ruleAdjustment: 0,
      verdict: 'A',
      verdictLabel: 'A',
      primaryTag: '',
      situationReasons: [],
      ...overrides
    })
    const call = (ev: SituationalAugmentEval): string =>
      buildAugmentActionDirective(bundle, ev, ctx, guide)
    bundle.augmentEffects = {
      ...bundle.augmentEffects,
      '1048': { requiredItems: ['3031'], shiftsStyleTo: 'AP' }
    }
    expect(call(makeEval({ excluded: true, hasConflict: true, comboName: '连招' }))).toBe(
      '结算失真暂不评分，按实际机制自定'
    )
    expect(call(makeEval({ hasConflict: true, comboName: '连招' }))).toContain('冲突别选')
    expect(call(makeEval({ comboName: '连招', comboPartnerName: '搭档' }))).toContain(
      '连招【连招】'
    )
    expect(call(makeEval())).toContain('无尽之刃')
    bundle.augmentEffects['1048'] = { shiftsStyleTo: 'AP' }
    expect(call(makeEval())).toContain('拿后转')
    bundle.augmentEffects['1048'] = {}
    guide.augments.find((row) => row.augmentId === '1048')!.boundItems = [
      { itemId: '3031', name: '高样本首件', winRate: 0.6, games: 500, style: 'AD' }
    ]
    expect(call(makeEval())).toContain('高样本首件')
    guide.augments.find((row) => row.augmentId === '1048')!.boundItems = []
    expect(call(makeEval({ situationReasons: ['敌方 3 名前排'] }))).toBe('针对敌方前排')
    expect(call(makeEval({ referenceOnly: true, isRecommendedPick: true }))).toBe(
      '样本偏少，按英雄机制酌情决定'
    )
    expect(call(makeEval({ isRecommendedPick: true }))).toBe('本英雄高胜率单卡，顺现有出装拿')
    expect(call(makeEval())).toBe('平稳过渡卡，优先看首选或留刷新')
    for (const ev of [
      makeEval({ comboName: '连招' }),
      makeEval({ situationReasons: ['敌方 3 名前排'] }),
      makeEval()
    ]) {
      expect(Array.from(call(ev)).length).toBeLessThanOrEqual(22)
    }
    bundle.items['3089'] = { ...bundle.items['3031'], id: '3089', name: '灭世者的死亡之帽' }
    bundle.items['3157'] = { ...bundle.items['3031'], id: '3157', name: '中娅沙漏' }
    bundle.items['223089'] = { ...bundle.items['3031'], id: '223089', name: '沃格勒特的巫师帽' }
    bundle.augmentEffects['1048'] = {
      requiredItems: ['3089', '3157'],
      combinesInto: '223089'
    }
    expect(call(makeEval())).toBe('拿后凑齐【灭世者的死亡之帽+中娅沙漏】合成【沃格勒特的巫师帽】')
  })
})
