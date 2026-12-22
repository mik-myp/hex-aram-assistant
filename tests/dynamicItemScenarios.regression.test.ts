import { describe, expect, it } from 'vitest'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { planDynamicItems } from '../src/main/ai/dynamicItemPlanner'
import { canRecommendItem, itemConstraint } from '../src/main/ai/itemConstraints'
import { buildItemFeatureIndex } from '../src/main/ai/itemFeatureIndex'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import type { GlobalMatchContext } from '../src/main/ai/matchContext'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

function run(
  heroId: string,
  names: string[] = [],
  tune: (ctx: GlobalMatchContext) => void = () => {},
  enemyRoster: string[] = [],
  enemyItemIds: string[] = [],
  style?: string
) {
  const bundle = readSeedBundle()
  const pickedAugmentIds = names.map((name) => {
    const found = Object.values(bundle.augments).find((row) => row.name === name)
    expect(found, `missing seed augment: ${name}`).toBeDefined()
    return found!.id
  })
  const state = makeGameState({
    connectionMode: 'live-in-game',
    myHeroId: heroId,
    pickedAugmentIds,
    selectedArchetypeId: style ? `${heroId}-route-${style}` : null,
    enemyHeroIds: enemyRoster,
    enemyPlayers: enemyRoster.map((enemyId) => ({
      heroId: enemyId,
      kills: 0,
      deaths: 0,
      assists: 0,
      itemIds: enemyItemIds,
      isFedBoss: false
    }))
  })
  const context = analyzeMatchContext(bundle, state, heroId)
  tune(context)
  const steps = planDynamicItems(
    bundle,
    state,
    buildHeroDetailGuide(bundle, heroId),
    context
  ).dynamicBuildPlan
  const firstThree = steps.slice(0, 3).map((row) => row.itemId)
  for (const id of ['994403', '223069']) expect(steps.map((row) => row.itemId)).not.toContain(id)
  const planned: string[] = []
  for (const id of firstThree) {
    expect(canRecommendItem(bundle, state, id, planned), `${heroId}: ${id} remains legal`).toBe(
      true
    )
    planned.push(id)
  }
  expect(new Set(firstThree).size).toBe(firstThree.length)
  return { bundle, context, steps, firstThree }
}

const changeMagicPressure = (ratio: number) => (ctx: GlobalMatchContext) => {
  ctx.threatRadar.enemyApRatio = ratio
  ctx.threatRadar.enemyAdRatio = 1 - ratio
  ctx.threatRadar.enemyTankCount = 0
  ctx.enemyArmorStackers = 0
  ctx.enemyMrStackers = 0
}

describe('six matchup and augment contrasts for dynamic builds', () => {
  it('changes Ashe among on-hit, crit, and ultimate-refresh caster paths', () => {
    const ordinary = run('22', [], undefined, [], [], 'ad-onhit')
    const crit = run('22', ['珠光护手'], undefined, [], [], 'ad-crit')
    const caster = run('22', ['终极刷新'])
    expect(ordinary.context.route.style).toBe('AD_ONHIT')
    expect(crit.firstThree).not.toEqual(ordinary.firstThree)
    expect(crit.steps.map((row) => row.itemId)).toContain('3031')
    expect(crit.steps.findIndex((row) => row.itemId === '3031')).toBeGreaterThan(0)
    expect(crit.steps.find((row) => row.itemId === '3031')?.sourceTag).toBe('海克斯变阵')
    expect(caster.context.route.style).toBe('AD_CASTER')
    expect(caster.firstThree).not.toEqual(ordinary.firstThree)
  })

  it('changes Sylas for AP burst pressure and health-scaling augments', () => {
    const ordinary = run('517', [], undefined, [], [], 'ap')
    const apBurst = run('517', [], changeMagicPressure(1), [], [], 'ap')
    const health = run('517', ['歌利亚巨人'], undefined, [], [], 'ap')
    expect(ordinary.context.route.style).toBe('AP')
    expect(apBurst.firstThree).not.toEqual(ordinary.firstThree)
    expect(health.firstThree).not.toEqual(ordinary.firstThree)
    const healthFeatures = buildItemFeatureIndex(health.bundle)
    expect(
      health.steps.some(
        (row) => row.sourceTag === '海克斯变阵' && healthFeatures[row.itemId].health > 0
      )
    ).toBe(true)
    expect(health.steps.findIndex((row) => row.itemId === '3116')).toBeGreaterThan(1)
    expect(apBurst.steps.some((row) => row.sourceTag === '防秒抗性')).toBe(true)
    const features = buildItemFeatureIndex(apBurst.bundle)
    expect(apBurst.steps.some((row) => features[row.itemId].mr > 0)).toBe(true)
    expect(apBurst.steps.some((row) => features[row.itemId].ap > 0)).toBe(true)
    expect(
      apBurst.steps.some((row) => {
        const rule = itemConstraint(apBurst.bundle, row.itemId)
        return (
          rule.purchasable &&
          (!rule.acquisition || rule.acquisition === 'shop') &&
          (features[row.itemId].mr > 0 || features[row.itemId].ap > 0)
        )
      })
    ).toBe(true)
    expect(apBurst.steps.map((row) => row.itemId)).not.toContain('994403')
    expect(apBurst.steps.map((row) => row.itemId)).not.toContain('223069')
  })

  it('changes Malphite from tank into conversion, armor, and magic-resist responses', () => {
    const ordinary = run('54', [], undefined, [], [], 'tank')
    const conversion = run('54', ['物理转魔法'])
    const ad = run('54', [], undefined, ['22', '51', '110', '96'], ['3031'], 'tank')
    const ap = run('54', [], undefined, ['101', '147', '517', '136'], ['3089'], 'tank')
    expect(ordinary.context.route.style).toBe('TANK')
    expect(conversion.context.route.style).toBe('AP')
    expect(conversion.firstThree).not.toEqual(ordinary.firstThree)
    expect(ad.firstThree).not.toEqual(ordinary.firstThree)
    expect(ap.firstThree).not.toEqual(ad.firstThree)
    expect(ap.steps.some((row) => ['2504', '3065'].includes(row.itemId))).toBe(true)
  })

  it('changes Xerath for burn, mana conversion, and severe healing', () => {
    const burn = run('101', ['炼狱导管'])
    const mana = run('101', ['溢流'])
    const antiHeal = run('101', [], (ctx) => {
      ctx.threatRadar.enemyHealThreat = 3
    })
    expect(burn.firstThree).not.toEqual(mana.firstThree)
    expect(burn.firstThree.slice(0, 2)).toContain('6653')
    expect(mana.steps.map((row) => row.itemId)).toContain('3003')
    expect(mana.firstThree.some((id) => buildItemFeatureIndex(mana.bundle)[id].mana > 0)).toBe(true)
    expect(antiHeal.firstThree).toContain('3165')
  })

  it('changes Varus for tank, squishy, and shield-heavy enemy teams', () => {
    const tank = run('110', [], (ctx) => {
      ctx.threatRadar.enemyTankCount = 3
      ctx.enemyArmorStackers = 3
    })
    const squishy = run('110', [], (ctx) => {
      ctx.threatRadar.enemyTankCount = 0
      ctx.enemyArmorStackers = 0
      ctx.enemyMrStackers = 0
    })
    const shields = run('110', [], (ctx) => {
      ctx.enemyShieldThreat = 3
      ctx.threatRadar.enemyShieldThreat = 3
    })
    expect(tank.firstThree).not.toEqual(squishy.firstThree)
    expect(shields.firstThree).not.toEqual(squishy.firstThree)
    expect(shields.firstThree).toContain('6695')
    expect(shields.steps.find((row) => row.itemId === '6695')?.sourceTag).toBe('打坦穿透')
  })

  it('moves built-in-cooldown tank items forward for Apex Inventor', () => {
    const inventor = run('12', ['尖端发明家'])
    expect(inventor.firstThree.slice(0, 2)).toEqual(expect.arrayContaining(['2502', '3084']))
    expect(inventor.steps.slice(0, 2).every((row) => row.sourceTag === '海克斯变阵')).toBe(true)
  })

  it('offers an 800-gold anti-heal transition only when neither team nor inventory already covers it', () => {
    const bundle = readSeedBundle()
    const plan = (currentItemIds: string[]) => {
      const state = makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '101',
        isDead: true,
        currentGold: 1000,
        currentItemIds
      })
      const context = analyzeMatchContext(bundle, state, '101')
      context.route = {
        ...context.route,
        source: 'manual',
        style: 'AP',
        title: 'AP',
        itemIds: ['3089']
      }
      context.effectiveStyle = 'AP'
      context.threatRadar.enemyHealThreat = 3
      return planDynamicItems(bundle, state, buildHeroDetailGuide(bundle, '101'), context)
        .fountainShopping
    }
    expect(plan([])?.recommendedComponents[0]).toMatchObject({ itemId: '3916', cost: 800 })
    const covered = plan(['3076'])
    expect(
      covered?.recommendedComponents.some((row) => ['3123', '3916', '3076'].includes(row.itemId))
    ).toBe(false)
  })
})
