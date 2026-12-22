import { describe, expect, it } from 'vitest'
import type { DynamicBuildStep, EffectiveBuildStyle, GameLiveState } from '../src/shared/types'
import { analyzeMatchContext, type GlobalMatchContext } from '../src/main/ai/matchContext'
import { adviseStatAnvil } from '../src/main/ai/statAnvilAdvisor'
import { computeStatAnvilFocus } from '../src/main/ai/augmentCombos'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { completedItemIds } from '../src/main/ai/itemConstraints'
import { ROUTE_LABELS } from '../src/main/ai/buildProfiles'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const bundle = readSeedBundle()
function scenario(style: EffectiveBuildStyle = 'AP', patch: Partial<GameLiveState> = {}) {
  const heroId = style === 'AP' ? '99' : style === 'TANK' ? '12' : style === 'SUPPORT' ? '16' : '22'
  const state = makeGameState({
    connectionMode: 'live-in-game',
    myHeroId: heroId,
    allyHeroIds: [heroId],
    liveStats: {
      observedAt: 1,
      gameTime: 300,
      stats: { critChance: 0 },
      summonerSpells: [],
      lastCombatEventAt: null
    },
    ...patch
  })
  const observed = analyzeMatchContext(bundle, state, heroId)
  const ctx: GlobalMatchContext = {
    ...observed,
    effectiveStyle: style,
    route: { ...observed.route, style, title: ROUTE_LABELS[style] }
  }
  return { state, ctx, focus: adviseStatAnvil(ctx, { bundle, state, pendingItems: [] }) }
}
const pending: DynamicBuildStep = {
  itemId: '3089',
  owned: false,
  affordableNow: false,
  goldRemaining: 1000,
  sourceTag: '常规核心',
  reason: '待购'
}

describe('Phase 5 stat anvil rules', () => {
  it.each<[EffectiveBuildStyle, string]>([
    ['AP', '法术强度'],
    ['AD_CRIT', '攻击力'],
    ['AD_ONHIT', '攻击速度'],
    ['AD_CASTER', '技能急速'],
    ['TANK', '最大生命值'],
    ['SUPPORT', '治疗和护盾强度']
  ])('retains a distinct %s baseline without claiming measured win rates', (style, first) => {
    const { focus } = scenario(style)
    expect(focus.rankedStats?.[0].stat).toBe(first)
    expect(focus.primary).toContain(first)
    expect(focus.rankedStats).toHaveLength(14)
    expect(focus.reason).toContain('机制规则参考')
    expect(focus.reason).not.toMatch(/胜率|\d+%/)
    expect(focus.highlightInFountain).toBe(false)
  })

  it.each(['1048', '1092'])('moves spell crit to the top for AP with selected %s', (id) => {
    const { focus } = scenario('AP', { pickedAugmentIds: [id] })
    expect(focus.rankedStats?.[0]).toMatchObject({ stat: '暴击几率', tier: 'top' })
    expect(focus.primary).toContain('暴击几率')
    expect(focus.rankedStats?.[0].reason).toContain('法系也可利用暴击')
  })

  it.each([0.9, 90, 1, 100])(
    'avoids saturated crit at %s on both API scales, even with spell crit',
    (critChance) => {
      const { focus } = scenario('AD_CRIT', {
        pickedAugmentIds: ['1048'],
        liveStats: {
          observedAt: 1,
          gameTime: 300,
          stats: { critChance },
          summonerSpells: [],
          lastCombatEventAt: null
        }
      })
      expect(focus.avoid).toContain('暴击率已近满')
      expect(focus.rankedStats?.find((row) => row.stat === '暴击几率')?.tier).toBe('avoid')
      expect(`${focus.primary} ${focus.secondary}`).not.toContain('暴击几率')
    }
  )

  it('keeps unsaturated crit useful and never includes mana stats for manaless heroes', () => {
    const { ctx, state } = scenario('AD_CRIT', {
      myHeroId: '23',
      liveStats: {
        observedAt: 1,
        gameTime: 300,
        stats: { critChance: 89.9 },
        summonerSpells: [],
        lastCombatEventAt: null
      }
    })
    const focus = adviseStatAnvil({ ...ctx, isManalessHero: true }, { bundle, state })
    expect(focus.primary).toContain('暴击几率')
    expect(JSON.stringify(focus)).not.toMatch(/法力|蓝量/)
  })

  it('raises tenacity with three observed hard-CC profiles, but not two', () => {
    const hardCcIds = Object.keys(bundle.heroes)
      .filter((id) => bundle.heroCombatProfiles?.[id]?.hasHardCc)
      .slice(0, 3)
    expect(hardCcIds).toHaveLength(3)
    const three = scenario('AP', { enemyHeroIds: hardCcIds }).focus
    const two = scenario('AP', { enemyHeroIds: hardCcIds.slice(0, 2) }).focus
    expect(three.primary).toContain('韧性')
    expect(two.primary).not.toContain('韧性')
    expect(three.rankedStats?.find((row) => row.stat === '韧性')?.reason).toContain('可减免控制')
  })

  it('responds to enemy damage, crit, resistance stacking and poke using mechanism reasons', () => {
    const { ctx, state } = scenario('TANK')
    const focus = adviseStatAnvil(
      {
        ...ctx,
        enemyCritThreats: 2,
        enemyPokeThreat: 2,
        threatRadar: { ...ctx.threatRadar, enemyApRatio: 0.7, enemyAdRatio: 0.3 }
      },
      { bundle, state }
    )
    expect(focus.primary).toContain('魔法抗性')
    expect(focus.primary).toContain('护甲')
    for (const stat of ['移动速度', '全能吸血'])
      expect(focus.rankedStats?.find((row) => row.stat === stat)?.reason).toContain('强消耗')
    const physical = adviseStatAnvil({
      ...ctx,
      threatRadar: { ...ctx.threatRadar, enemyAdRatio: 0.68 }
    })
    expect(physical.primary).toContain('护甲')
    const ad = scenario('AD_CRIT')
    expect(
      adviseStatAnvil({ ...ad.ctx, enemyArmorStackers: 2 }, { bundle, state: ad.state }).primary
    ).toContain('护甲穿透')
    const ap = scenario('AP')
    expect(
      adviseStatAnvil({ ...ap.ctx, enemyMrStackers: 2 }, { bundle, state: ap.state }).primary
    ).toContain('法术穿透')
  })

  it.each([
    ['歌利亚巨人', '最大生命值', '生命成长'],
    ['坦克引擎', '护甲', '双抗承伤'],
    ['战争交响乐', '攻击速度', '攻击特效'],
    ['急救用具', '治疗和护盾强度', '治疗/护盾'],
    ['物理转魔法', '法术强度', '转换后的法强'],
    ['魔法转物理', '攻击力', '转换后的攻击力'],
    ['物法皆修', '攻击力', '兼顾双属性']
  ])('reuses selected %s mechanics for %s', (name, stat, reason) => {
    const augment = Object.values(bundle.augments).find((row) => row.name === name)!
    expect(augment).toBeDefined()
    const { focus } = scenario(name === '坦克引擎' ? 'TANK' : 'AP', {
      pickedAugmentIds: [augment.id]
    })
    expect(focus.rankedStats?.find((row) => row.stat === stat)?.reason).toContain(reason)
    expect(focus.rankedStats?.find((row) => row.stat === stat)?.tier).not.toBe('avoid')
  })

  it('avoids isolated resistance on squishy ranged routes but permits a deliberate tank route', () => {
    const { ctx, state } = scenario('AP', {
      liveStats: {
        observedAt: 1,
        gameTime: 300,
        stats: { attackRange: 550 },
        summonerSpells: [],
        lastCombatEventAt: null
      }
    })
    expect(
      adviseStatAnvil(ctx, { bundle, state }).rankedStats?.find((row) => row.stat === '护甲')?.tier
    ).toBe('avoid')
    const tank = adviseStatAnvil({ ...ctx, effectiveStyle: 'TANK' }, { bundle, state })
    expect(tank.rankedStats?.find((row) => row.stat === '护甲')?.tier).not.toBe('avoid')
  })

  it.each(['1402', '1403', '1404'])(
    'exposes the compact fountain strip for selected anvil %s despite pending shopping',
    (id) => {
      const { ctx, state } = scenario('AP', { pickedAugmentIds: [id] })
      const focus = adviseStatAnvil(ctx, { bundle, state, pendingItems: [pending] })
      expect(focus).toMatchObject({
        highlightInFountain: true,
        highlightReason: '已拿属性铁砧海克斯，按词条机制挑选'
      })
      expect(
        computeLocalTacticalAdvice(bundle, state, state.myHeroId).anvilFocus?.highlightInFountain
      ).toBe(true)
    }
  )

  it('accepts anvil names from older catalogs and retains the one-argument legacy export', () => {
    const { ctx } = scenario()
    const named = { ...ctx, pickedMetas: [{ ...bundle.augments['1404'], id: 'legacy-id' }] }
    expect(computeStatAnvilFocus(named)).toEqual(adviseStatAnvil(named))
    expect(computeStatAnvilFocus(named).highlightInFountain).toBe(true)
    expect(computeStatAnvilFocus(ctx)).toMatchObject({
      primary: expect.any(String),
      secondary: expect.any(String),
      reason: expect.any(String)
    })
  })

  it('requires no pending shopping for five completed items or the level/gold fallback', () => {
    const items = ['3089', '3135', '4645', '6653', '3157', '3020']
    expect(completedItemIds(bundle, items)).toHaveLength(5)
    const full = scenario('AP', { currentItemIds: items, currentLevel: 15, currentGold: 0 })
    expect(full.focus.highlightInFountain).toBe(true)
    expect(
      adviseStatAnvil(full.ctx, { bundle, state: full.state, pendingItems: [pending] })
        .highlightInFountain
    ).toBe(false)
    expect(adviseStatAnvil(full.ctx, { bundle, state: full.state }).highlightInFountain).toBe(false)
    const late = scenario('AP', { currentLevel: 16, currentGold: 750 })
    expect(late.focus.highlightInFountain).toBe(true)
    expect(scenario('AP', { currentLevel: 16, currentGold: 0 }).focus.highlightInFountain).toBe(
      true
    )
    expect(scenario('AP', { currentLevel: 15, currentGold: 750 }).focus.highlightInFountain).toBe(
      false
    )
    expect(
      adviseStatAnvil(late.ctx, { bundle, state: late.state, pendingItems: [pending] })
        .highlightInFountain
    ).toBe(false)
    expect(
      adviseStatAnvil(full.ctx, {
        bundle,
        state: full.state,
        pendingItems: [{ ...pending, owned: true }]
      }).highlightInFountain
    ).toBe(true)
  })

  it('records reproducible acceptance scenarios against the checked-in seed catalog', () => {
    const ap = scenario('AP', { pickedAugmentIds: ['1048'] })
    const crit = (value: number) =>
      scenario('AD_CRIT', {
        liveStats: {
          observedAt: 1,
          gameTime: 300,
          stats: { critChance: value },
          summonerSpells: [],
          lastCombatEventAt: null
        }
      }).focus
    const examples = {
      apJeweledGauntlet: ap.focus,
      adCritFraction: crit(0.9),
      adCritPercent: crit(90),
      anvilSelected: scenario('AP', { pickedAugmentIds: ['1404'] }).focus,
      fullBuild: scenario('AP', {
        currentItemIds: ['3089', '3135', '4645', '6653', '3157', '3020']
      }).focus
    }
    expect(examples.adCritFraction).toEqual(examples.adCritPercent)
    if (process.env.HEXBUDDY_V120_EVIDENCE === '1')
      console.info('V120_ANVIL', JSON.stringify(examples))
  })
})
