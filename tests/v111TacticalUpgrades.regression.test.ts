import { describe, expect, it } from 'vitest'
import { analyzeEnemyControlThreats } from '../src/main/ai/controlThreats'
import { EnemyInventoryTracker } from '../src/main/game/enemyInventoryTracker'
import { buildEnemyPurchaseNote } from '../src/main/ai/enemyPurchaseNote'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { evaluateRerollAdvice } from '../src/main/ai/rerollAdvisor'
import { analyzeAllyTeamGaps, evaluateBenchHeroGapFit } from '../src/main/ai/allyTeamGapAnalyzer'
import { computeBenchSuggestions } from '../src/main/data/benchScoring'
import { simulateHeroSynergy } from '../src/main/ai/heroSynergySimulator'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { findGoldenAugmentCombo } from '../src/main/ai/augmentCombos'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { counterSuggestions } from '../src/main/ai/counterItemPlanner'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { heroItemScore } from '../src/main/ai/heroItemPool'
import { canRecommendItem } from '../src/main/ai/itemConstraints'
import { deriveAugmentMechanics } from '../src/main/ai/augmentMechanicsIndex'
import { augmentItemSynergy } from '../src/main/ai/augmentItemSynergy'
import { ITEM_EXCLUSIVE_GROUPS } from '../src/shared/seedMechanics'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()

describe('v1.1.11 tactical upgrades', () => {
  it('separates 3-tier enemy CC into reducible hard CC, suppression (QSS), and knockup-heavy lobbies', () => {
    // 1. Knockup/displacement-heavy physical lobby: Malphite(54), Yasuo(157), Alistar(12), LeeSin(64), Janna(40)
    const dispState = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '86', // Garen (frontline boot user)
      allyHeroIds: ['86'],
      enemyHeroIds: ['54', '157', '12', '64', '40'],
      enemyPlayers: [
        { heroId: '54', kills: 2, deaths: 2, assists: 5, itemIds: ['3068'], isFedBoss: false },
        { heroId: '157', kills: 4, deaths: 2, assists: 3, itemIds: ['3031'], isFedBoss: false },
        { heroId: '12', kills: 1, deaths: 3, assists: 8, itemIds: ['3190'], isFedBoss: false },
        { heroId: '64', kills: 3, deaths: 2, assists: 4, itemIds: ['6692'], isFedBoss: false },
        { heroId: '40', kills: 0, deaths: 2, assists: 9, itemIds: ['3107'], isFedBoss: false }
      ]
    })
    const dispCtx = analyzeMatchContext(seed, dispState, '86')
    expect(dispCtx.controlThreats.displacementHeavy).toBe(true)
    expect(dispCtx.controlThreats.reducibleHardCcCount).toBe(0)
    const dispAdvice = computeLocalTacticalAdvice(seed, dispState, '86')
    expect(dispAdvice.recommendedShoe?.itemId).not.toBe('3111')

    // 2. Suppression lobby: Malzahar(90) + Warwick(19) against AD carry Ashe(22)
    const supState = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      allyHeroIds: ['22'],
      currentItemIds: ['3032', '3085'],
      enemyHeroIds: ['90', '19', '99', '25', '32'],
      enemyPlayers: [
        {
          heroId: '90',
          kills: 6,
          deaths: 1,
          assists: 5,
          itemIds: ['6655', '6653'],
          isFedBoss: true
        },
        { heroId: '19', kills: 3, deaths: 2, assists: 4, itemIds: ['3078'], isFedBoss: false },
        { heroId: '99', kills: 2, deaths: 2, assists: 6, itemIds: ['6655'], isFedBoss: false },
        { heroId: '25', kills: 1, deaths: 2, assists: 7, itemIds: ['6653'], isFedBoss: false },
        { heroId: '32', kills: 1, deaths: 3, assists: 8, itemIds: ['3068'], isFedBoss: false }
      ]
    })
    const supCtx = analyzeMatchContext(seed, supState, '22')
    const ccProfile = analyzeEnemyControlThreats(seed, supCtx.team.enemies)
    expect(ccProfile.suppressionHeroIds).toEqual(expect.arrayContaining(['90', '19']))
    expect(ccProfile.reducibleHardCcCount).toBeGreaterThanOrEqual(3)
    const counters = counterSuggestions(seed, supState, supCtx)
    const qss = counters.find((c) => c.itemId === '3139')
    expect(qss).toBeDefined()
    expect(qss?.reason).toContain('韧性无效')
  })

  it('tracks newly completed enemy items after baseline snapshot and produces counter callouts', () => {
    const tracker = new EnemyInventoryTracker()
    const baseEnemies = [
      { heroId: '86', kills: 2, deaths: 1, assists: 3, itemIds: ['3078'], isFedBoss: false }
    ]
    // Initial snapshot seeds baseline without spamming pre-existing items
    expect(
      tracker.observe({
        matchKey: 'match-1',
        enemyPlayers: baseEnemies,
        items: seed.items,
        gameTimeSec: 300
      })
    ).toEqual([])

    // Enemy Garen completes Force of Nature (4401) at 12:30 (750s)
    const afterMr = [
      {
        heroId: '86',
        kills: 3,
        deaths: 1,
        assists: 4,
        itemIds: ['3078', '4401'],
        isFedBoss: false
      }
    ]
    const tracked = tracker.observe({
      matchKey: 'match-1',
      enemyPlayers: afterMr,
      items: seed.items,
      gameTimeSec: 750
    })
    expect(tracked).toEqual([{ heroId: '86', itemId: '4401', atSec: 750 }])

    const apState = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '99', // Lux
      allyHeroIds: ['99'],
      currentItemIds: ['6655', '4645'],
      enemyHeroIds: ['86'],
      enemyPlayers: afterMr,
      enemyPurchases: tracked
    })
    const ctx = analyzeMatchContext(seed, apState, '99')
    const note = buildEnemyPurchaseNote(seed, apState, ctx, [
      {
        itemId: '3135',
        owned: false,
        affordableNow: false,
        goldRemaining: 1000,
        sourceTag: '打坦穿透',
        reason: '穿魔抗'
      }
    ])
    expect(note).toContain('12:30')
    expect(note).toContain('穿魔抗')

    // Selling/undoing the item removes it from tracked purchases
    expect(
      tracker.observe({
        matchKey: 'match-1',
        enemyPlayers: baseEnemies,
        items: seed.items,
        gameTimeSec: 760
      })
    ).toEqual([])
  })

  it('deduplicates non-stacking teammate aura/shred items (Frozen Heart / Black Cleaver)', () => {
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '54', // Malphite (tank)
      allyHeroIds: ['54', '12', '22', '99', '16'],
      allyPlayers: [
        { heroId: '54', kills: 1, deaths: 1, assists: 5, itemIds: ['3068'], isFedCarry: false },
        { heroId: '12', kills: 1, deaths: 2, assists: 6, itemIds: ['3110'], isFedCarry: false } // Ally Alistar already owns Frozen Heart
      ],
      enemyHeroIds: ['22', '51', '222', '157', '86'],
      enemyPlayers: [
        {
          heroId: '22',
          kills: 4,
          deaths: 1,
          assists: 3,
          itemIds: ['3032', '3031'],
          isFedBoss: false
        },
        { heroId: '51', kills: 3, deaths: 1, assists: 3, itemIds: ['3031'], isFedBoss: false },
        { heroId: '222', kills: 2, deaths: 2, assists: 3, itemIds: ['3085'], isFedBoss: false },
        { heroId: '157', kills: 2, deaths: 2, assists: 3, itemIds: ['3031'], isFedBoss: false },
        { heroId: '86', kills: 1, deaths: 2, assists: 3, itemIds: ['3078'], isFedBoss: false }
      ]
    })
    const ctx = analyzeMatchContext(seed, state, '54')
    expect(ctx.team.allyUniqueAuraOwners['3110']).toBeDefined()
    const counters = counterSuggestions(seed, state, ctx)
    const armorCounter = counters.find((c) => c.defense?.resistance === 'armor')
    expect(armorCounter?.itemId).toBe('3143') // Randuin's chosen instead of duplicate Frozen Heart
  })

  it('computes zero-click reroll percentile and poolRankSummary without manual counters', () => {
    const luxGuide = buildHeroDetailGuide(seed, '99')!
    const goldIds = luxGuide.augments
      .filter((a) => seed.augments[a.augmentId]?.rarity === 'gold' && a.games >= 500)
      .slice(0, 12)
      .map((a) => a.augmentId)
    expect(goldIds.length).toBeGreaterThanOrEqual(8)

    const makeEval = (augmentId: string, rankingScore: number) => ({
      augmentId,
      isRecommendedPick: false,
      hasConflict: false,
      statistics: {
        games: 1000,
        wins: 520,
        observedWinRate: 0.52,
        smoothedWinRate: 0.52,
        deltaFromHero: 0.02,
        lowSample: false
      },
      rankingScore,
      ruleAdjustment: 0,
      verdict: 'S' as const,
      verdictLabel: '强势',
      primaryTag: '强势',
      situationReasons: []
    })

    const refs = goldIds.slice(3).map((id, i) => makeEval(id, 56 - i * 1.1))
    const weakOffers = [
      makeEval(goldIds[0], 45),
      makeEval(goldIds[1], 44),
      makeEval(goldIds[2], 43)
    ]
    const { rerollAdvice: weakAdvice } = evaluateRerollAdvice(seed, [], weakOffers, refs)
    expect(weakAdvice?.poolRankSummary).toContain('更高分卡')
    expect(weakAdvice?.expectedScoreGain).toBeGreaterThan(0)

    const topOffers = [makeEval(goldIds[0], 62), makeEval(goldIds[1], 48), makeEval(goldIds[2], 47)]
    const { rerollAdvice: topAdvice } = evaluateRerollAdvice(seed, [], topOffers, refs)
    expect(topAdvice?.bestPercentile).toBeLessThanOrEqual(20)
    expect(topAdvice?.poolRankSummary).toContain('稳拿不刷')
  })

  it('guards sole AD/AP damage roles in 7-role champ-select evaluation and hover swapImpact', () => {
    // Team: Malphite(54 tank), Lux(99 AP), Brand(63 AP), Xerath(101 AP), Ashe(22 SOLE AD)
    const teamIds = ['54', '99', '63', '101', '22']
    const report = analyzeAllyTeamGaps(seed, teamIds)
    const otherAllies = ['54', '99', '63', '101'].map((id) => seed.heroes[id]!)
    const ashe = seed.heroes['22']!
    const ahri = seed.heroes['103']!

    const gapEval = evaluateBenchHeroGapFit(seed, ahri, report, otherAllies, ashe)
    expect(gapEval.breaksSoleAd).toBe(true)
    expect(gapEval.reasons).toContain('换后缺唯一物理核')

    const suggestions = computeBenchSuggestions(seed, '22', teamIds, ['103'])
    expect(suggestions[0].swapImpact?.losses).toContain('失去队内唯一物理输出')
  })

  it('runs HeroGuide augment x build synergy simulator cleanly with rarity filtering', () => {
    const adToApId = Object.values(seed.augments).find((a) => a.name === '物理转魔法')?.id
    expect(adToApId).toBeDefined()
    const sim = simulateHeroSynergy(seed, '22', [adToApId!], 'prismatic')
    expect(sim).not.toBeNull()
    expect(sim!.pickedAugmentIds).toEqual([adToApId])
    expect(sim!.simulatedItemIds.length).toBeGreaterThanOrEqual(3)
    expect(sim!.nextAugments.length).toBeGreaterThan(0)
    expect(sim!.nextAugments.every((row) => row.rarity === 'prismatic')).toBe(true)
    expect(sim!.nextAugments.every((row) => row.augmentId !== adToApId)).toBe(true)
  })

  it('consumes CN .v4 cnDecisionEvidence purchase-order stats and derives empirical early/late stageBias', () => {
    const cloned = structuredClone(seed)
    const heroId = '99'
    const firstAugId = cloned.heroAugments[heroId][0][0]
    cloned.heroAugmentStages = {
      ...cloned.heroAugmentStages,
      [heroId]: {
        '1': [[firstAugId, 120, 78]], // 65% early WR
        '4': [[firstAugId, 120, 54]] // 45% late WR -> strong early bias
      }
    }
    const guide = buildHeroDetailGuide(cloned, heroId)!
    const augRow = guide.augments.find((a) => a.augmentId === firstAugId)!
    expect(augRow.stageBias).toBe('early')

    // Verify CN purchase-order evidence conservatively boosts slot-0 item when games >= 25
    const baseState = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: heroId,
      allyHeroIds: [heroId],
      currentItemIds: []
    })
    const ctx = analyzeMatchContext(cloned, baseState, heroId)
    const before = scoreDynamicItemPool({
      bundle: cloned,
      state: baseState,
      context: ctx,
      style: 'AP',
      candidateIds: ['3118'],
      take: 1
    })
    const boosted = structuredClone(cloned)
    boosted.cnDecisionEvidence = {
      [`${heroId}|n0|3118`]: { games: 200, wins: 136, weight: 1 } // 68% slot-0 WR
    }
    const after = scoreDynamicItemPool({
      bundle: boosted,
      state: baseState,
      context: ctx,
      style: 'AP',
      candidateIds: ['3118'],
      take: 1
    })
    const beforeScore = before[0].weights.slot
    const afterScore = after[0].weights.slot
    expect(afterScore).toBeGreaterThan(beforeScore)
  })

  it('discounts high-variance RNG & stat-anvil augments and keeps Lux synergy simulator focused on reliable AP/haste combos', () => {
    const byName = (name: string) => Object.values(seed.augments).find((a) => a.name === name)!
    const hat = byName('沃格勒特的巫师帽')
    const omni = byName('全能龙魂')
    const chaos = byName('质变：混沌')
    const pandora = byName('潘朵拉的盒子')
    const statsOnStats = byName('属性叠属性！')
    const statsTriple = byName('属性叠属性叠属性！')
    const eureka = byName('尤里卡')

    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '99',
      allyHeroIds: ['99'],
      currentLevel: 7,
      pickedAugmentIds: [hat.id],
      candidateAugmentIds: [
        omni.id,
        chaos.id,
        pandora.id,
        statsOnStats.id,
        statsTriple.id,
        eureka.id
      ]
    })
    const ctx = analyzeMatchContext(seed, state, '99')
    const evals = evaluateSituationalAugments(
      seed,
      state,
      '99',
      ctx.threatRadar,
      state.candidateAugmentIds,
      buildHeroDetailGuide(seed, '99'),
      ctx
    )
    const evalOf = (id: string) => evals.find((e) => e.augmentId === id)!

    expect(evalOf(omni.id).comboName).toBeUndefined()
    expect(evalOf(statsOnStats.id).comboName).toBeUndefined()
    expect(evalOf(omni.id).ruleAdjustment).toBeLessThanOrEqual(-1.0)
    expect(evalOf(chaos.id).ruleAdjustment).toBeLessThanOrEqual(-1.0)
    expect(evalOf(pandora.id).ruleAdjustment).toBeLessThanOrEqual(-1.5)
    expect(evalOf(statsOnStats.id).ruleAdjustment).toBeLessThanOrEqual(-0.9)
    expect(evalOf(statsTriple.id).ruleAdjustment).toBeLessThanOrEqual(-0.9)
    expect(evalOf(eureka.id).comboName).toBe('法术暴走转换')

    const sim = simulateHeroSynergy(seed, '99', [hat.id], 'prismatic')!
    expect(sim.nextAugments[0]?.name).not.toBe('全能龙魂')
    expect(sim.nextAugments.slice(0, 3).map((r) => r.name)).toContain('尤里卡')
    expect(sim.nextAugments.slice(0, 3).map((r) => r.name)).toContain('无限循环往复')
  })

  it('prevents mis-matched golden combos and covers deterministic high-pick synergies', () => {
    const byName = (name: string) => Object.values(seed.augments).find((a) => a.name === name)!

    // Fixed mis-matches
    expect(findGoldenAugmentCombo([byName('双刀流')], byName('亮出你的剑'))).toBeNull()
    expect(findGoldenAugmentCombo([byName('虚幻武器')], byName('巨人杀手'))).toBeNull()
    expect(findGoldenAugmentCombo([byName('魔法转物理')], byName('尤里卡'))).toBeNull()
    expect(findGoldenAugmentCombo([byName('炼狱导管')], byName('终极循环往复'))?.comboName).toBe(
      '大招毁天灭地'
    )
    expect(findGoldenAugmentCombo([byName('升级：耀光')], byName('终极循环往复'))).toBeNull()
    expect(findGoldenAugmentCombo([byName('史上最大雪球')], byName('小丑学院'))).toBeNull()

    // Filled deterministic high-pick synergies
    expect(findGoldenAugmentCombo([byName('大腕')], byName('关键暴击'))?.comboName).toBe(
      '攻速爆伤大腕核'
    )
    expect(findGoldenAugmentCombo([byName('终极刷新')], byName('最终形态'))?.comboName).toBe(
      '大招毁天灭地'
    )
    expect(findGoldenAugmentCombo([byName('终极刷新')], byName('精怪魔法'))?.comboName).toBe(
      '大招毁天灭地'
    )
    expect(
      findGoldenAugmentCombo([byName('鼓声暴起 低音轰鸣')], byName('秘术冲拳'))?.comboName
    ).toBe('耀光技能穿插流')
    expect(findGoldenAugmentCombo([byName('单曲红人')], byName('尤里卡'))?.comboName).toBe(
      '极速引擎转化'
    )
    expect(findGoldenAugmentCombo([byName('残忍')], byName('贪欲束缚'))?.comboName).toBe(
      '硬控连环处刑'
    )
    expect(findGoldenAugmentCombo([byName('弹球')], byName('大地苏醒'))?.comboName).toBe(
      '雪球飞雷神进场'
    )

    // Archmage (大法师) is a base-CD cooldown-refund engine, NOT a mana-scaling card.
    expect(findGoldenAugmentCombo([byName('大法师')], byName('面包和果酱'))?.comboName).toBe(
      '大法师极速互刷'
    )
    expect(findGoldenAugmentCombo([byName('大法师')], byName('全凭身法'))?.comboName).toBe(
      '大法师极速互刷'
    )
    expect(findGoldenAugmentCombo([byName('大法师')], byName('终极循环往复'))?.comboName).toBe(
      '大法师极速互刷'
    )
    expect(findGoldenAugmentCombo([byName('大法师')], byName('蓝色屏障'))).toBeNull()
  })

  it('prevents Teemo Shiv->Terminus mis-pivot, unlocks observed Gluttonous Greaves, and blocks off-role tank/weak-item leaks', () => {
    // 1. Teemo buying Statikk Shiv (3087) stays AP and never gets recommended Terminus (3302)
    const teemoState = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '17',
      allyHeroIds: ['17', '54', '22', '103', '412'],
      enemyHeroIds: ['54', '12', '111', '36', '22'],
      currentLevel: 11,
      isDead: true,
      currentItemIds: ['3087']
    })
    const teemoAdv = computeLocalTacticalAdvice(seed, teemoState, '17')
    expect(teemoAdv.route.style).toBe('AP')
    expect(teemoAdv.dynamicBuildPlan.some((s) => s.itemId === '3302')).toBe(false)

    // 2. Observed high-WR Gluttonous Greaves (3008) beats Sorc Shoes (3020) on Ryze (13)
    const ryzeAdv = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '13',
        allyHeroIds: ['13', '54', '22', '103', '412'],
        enemyHeroIds: ['54', '103', '22', '412', '238'],
        isDead: true
      }),
      '13'
    )
    expect(ryzeAdv.recommendedShoe?.itemId).toBe('3008')

    // 3. AP mage (LeBlanc) never gets Heartsteel (3084) or Unending Despair (2502) in tank/AD lobbies
    const lbTankLobby = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '7',
        allyHeroIds: ['7', '54', '22', '103', '412'],
        enemyHeroIds: ['54', '12', '111', '36', '22'],
        isDead: true
      }),
      '7'
    )
    expect(
      lbTankLobby.dynamicBuildPlan.some((s) => s.itemId === '3084' || s.itemId === '2502')
    ).toBe(false)

    // 4. Apex Inventor (1002) no longer force-pushes Eclipse (6692) or Sundered Sky (6610) onto ADCs
    const asheApex = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '22',
        allyHeroIds: ['22', '54', '103', '412', '238'],
        enemyHeroIds: ['54', '103', '22', '412', '238'],
        isDead: true,
        pickedAugmentIds: ['1002']
      }),
      '22'
    )
    expect(
      asheApex.dynamicBuildPlan.slice(0, 3).some((s) => s.itemId === '6692' || s.itemId === '6610')
    ).toBe(false)

    // 5. Heavy AP lobby does not push 0-sample Maw (3156) onto Tryndamere or #1 slot onto Lee Sin
    const fedApEnemies = ['99', '63', '103', '112', '54']
    const fedApPlayers = [
      {
        heroId: '99',
        name: '拉克丝',
        kills: 11,
        deaths: 1,
        assists: 8,
        itemIds: ['6655', '4645', '3089'],
        isFedBoss: true
      },
      {
        heroId: '63',
        name: '布兰德',
        kills: 6,
        deaths: 2,
        assists: 9,
        itemIds: ['2503', '6653'],
        isFedBoss: false
      },
      {
        heroId: '103',
        name: '阿狸',
        kills: 5,
        deaths: 3,
        assists: 6,
        itemIds: ['3118', '4645'],
        isFedBoss: false
      },
      {
        heroId: '112',
        name: '维克托',
        kills: 4,
        deaths: 2,
        assists: 7,
        itemIds: ['2503', '3100'],
        isFedBoss: false
      },
      {
        heroId: '54',
        name: '墨菲特',
        kills: 2,
        deaths: 3,
        assists: 8,
        itemIds: ['3118', '4645'],
        isFedBoss: false
      }
    ]
    const tryndAdv = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '23',
        allyHeroIds: ['23', '54', '22', '103', '412'],
        enemyHeroIds: fedApEnemies,
        enemyPlayers: fedApPlayers,
        isDead: true,
        repeatedKiller: true
      }),
      '23'
    )
    expect(tryndAdv.dynamicBuildPlan.some((s) => s.itemId === '3156')).toBe(false)

    const leeAdv = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '64',
        allyHeroIds: ['64', '54', '22', '103', '412'],
        enemyHeroIds: fedApEnemies,
        enemyPlayers: fedApPlayers,
        isDead: true,
        repeatedKiller: true
      }),
      '64'
    )
    expect(leeAdv.dynamicBuildPlan[0]?.itemId).not.toBe('3156')
  })

  it('prevents premature 2nd-item % pen, enforces annul exclusivity, recovers Tear win rates, and anchors 16.24 augments', () => {
    // 1. Annul unique passive group blocks Banshee's (3102) and Edge of Night (3814) together
    expect(ITEM_EXCLUSIVE_GROUPS.annul).toEqual(expect.arrayContaining(['4632', '3102', '3814']))
    expect(
      canRecommendItem(
        seed,
        { myHeroId: '99', currentItemIds: ['3102'], pickedAugmentIds: [] },
        '3814'
      )
    ).toBe(false)

    // 2. Zero-resistance balanced lobby does not rush % pen or 0-healer Mortal Reminder at slot 0-1
    const penIds = new Set(['3135', '3137', '4630', '3036', '3033', '6694', '3302'])
    const balancedEnemies = ['86', '99', '22', '51', '12']
    const balancedEnemyPlayers = [
      { heroId: '86', kills: 2, deaths: 2, assists: 3, itemIds: ['3078'], isFedBoss: false },
      { heroId: '99', kills: 2, deaths: 2, assists: 4, itemIds: ['6655'], isFedBoss: false },
      { heroId: '22', kills: 2, deaths: 2, assists: 4, itemIds: ['3032'], isFedBoss: false },
      { heroId: '51', kills: 2, deaths: 2, assists: 3, itemIds: ['6676'], isFedBoss: false },
      { heroId: '12', kills: 1, deaths: 2, assists: 6, itemIds: ['3084'], isFedBoss: false }
    ]
    for (const heroId of ['22', '10', '517', '432']) {
      const adv = computeLocalTacticalAdvice(
        seed,
        makeGameState({
          connectionMode: 'live-in-game',
          myHeroId: heroId,
          allyHeroIds: [heroId, '54', '103', '412', '238'],
          enemyHeroIds: balancedEnemies,
          enemyPlayers: balancedEnemyPlayers,
          isDead: true
        }),
        heroId
      )
      expect(penIds.has(adv.dynamicBuildPlan[0]?.itemId ?? '')).toBe(false)
      expect(penIds.has(adv.dynamicBuildPlan[1]?.itemId ?? '')).toBe(false)
    }

    // 3. Tear survival-bias recovery lifts Archangel's/Manamune/Whispering Circlet back to coreBuilds WR
    expect(heroItemScore(seed, '13', '3003')).toBeGreaterThan(0.54)
    expect(heroItemScore(seed, '427', '2526')).toBeGreaterThan(0.58)
    expect(heroItemScore(seed, '81', '3004')).toBeGreaterThan(0.5)

    // 4. Patch 16.24 high-WR augments are anchored in mechanics index & item synergy
    const byName = (name: string) => Object.values(seed.augments).find((a) => a.name === name)!
    const jeweledBracelet = byName('珠光手镯')
    const armorImpact = byName('装甲冲击')
    const steadfast = byName('超坚定风采')
    expect(deriveAugmentMechanics(jeweledBracelet).spellCrit).toBe(1)
    expect(deriveAugmentMechanics(armorImpact).resistScale).toBe(1)
    expect(deriveAugmentMechanics(steadfast).resistScale).toBe(1)
    const luxBraceletSynergy = augmentItemSynergy(
      seed,
      makeGameState({ myHeroId: '99', pickedAugmentIds: [jeweledBracelet.id] }),
      'AP'
    )
    expect(luxBraceletSynergy.length).toBeGreaterThan(0)
  })

  it('prevents Azir/Kayle/crit ADCs from flipping to AD_ONHIT Terminus on Recurve Bow or generic AS/range augments', () => {
    const byName = (name: string) => Object.values(seed.augments).find((a) => a.name === name)!
    const enemies = ['86', '99', '22', '51', '12']

    // 1. Azir buying Recurve Bow (1043) toward Nashor's Tooth stays AP with zero Terminus (3302)
    const azirBow = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '268',
        allyHeroIds: ['268', '54', '22', '103', '412'],
        enemyHeroIds: enemies,
        currentItemIds: ['1043'],
        isDead: true
      }),
      '268'
    )
    expect(azirBow.route.style).toBe('AP')
    expect(azirBow.dynamicBuildPlan.some((s) => s.itemId === '3302')).toBe(false)

    // 2. Azir picking Dual Wield / Tap Dancer / Scoped Weapons / Deft / Giant Slayer stays AP
    for (const augName of ['双刀流', '踢踏舞', '万用瞄准镜', '灵巧', '巨人杀手']) {
      const azirAug = computeLocalTacticalAdvice(
        seed,
        makeGameState({
          connectionMode: 'live-in-game',
          myHeroId: '268',
          allyHeroIds: ['268', '54', '22', '103', '412'],
          enemyHeroIds: enemies,
          pickedAugmentIds: [byName(augName).id],
          isDead: true
        }),
        '268'
      )
      expect(azirAug.route.style, `Azir + ${augName}`).toBe('AP')
      expect(azirAug.dynamicBuildPlan.some((s) => s.itemId === '3302')).toBe(false)
    }

    // 3. Kayle + Dual Wield stays AP; Caitlyn & Jhin + Scoped Weapons stay AD_CRIT
    const kayleDual = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '10',
        allyHeroIds: ['10', '54', '22', '103', '412'],
        enemyHeroIds: enemies,
        pickedAugmentIds: [byName('双刀流').id],
        isDead: true
      }),
      '10'
    )
    expect(kayleDual.route.style).toBe('AP')
    expect(kayleDual.dynamicBuildPlan.some((s) => s.itemId === '3302')).toBe(false)

    for (const heroId of ['51', '202']) {
      const critAdv = computeLocalTacticalAdvice(
        seed,
        makeGameState({
          connectionMode: 'live-in-game',
          myHeroId: heroId,
          allyHeroIds: [heroId, '54', '103', '412', '238'],
          enemyHeroIds: enemies,
          pickedAugmentIds: [byName('万用瞄准镜').id],
          isDead: true
        }),
        heroId
      )
      expect(critAdv.route.style).toBe('AD_CRIT')
      expect(critAdv.dynamicBuildPlan.some((s) => s.itemId === '3302')).toBe(false)
    }

    // 4. Shared core components (Dirk->Collector, Belt->Rylai's, Wisp->Ardent) & core items
    // (Trinity on Camille, Collector on Zed, Warmog's on Soraka, Mandate on Ashe, DD on Yasuo)
    // never mis-flip hero styles or inject 0-sample off-role items.
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '202',
          enemyHeroIds: enemies,
          currentItemIds: ['3134'],
          isDead: true
        }),
        '202'
      ).route.style
    ).toBe('AD_CRIT')
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '136',
          enemyHeroIds: enemies,
          currentItemIds: ['1011'],
          isDead: true
        }),
        '136'
      ).route.style
    ).toBe('AP')
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '117',
          enemyHeroIds: enemies,
          currentItemIds: ['3113'],
          isDead: true
        }),
        '117'
      ).route.style
    ).toBe('SUPPORT')
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '164',
          enemyHeroIds: enemies,
          currentItemIds: ['3078'],
          isDead: true
        }),
        '164'
      ).route.style
    ).toBe('AD_CASTER')
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '238',
          enemyHeroIds: enemies,
          currentItemIds: ['6676'],
          isDead: true
        }),
        '238'
      ).route.style
    ).toBe('AD_CASTER')
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '16',
          enemyHeroIds: enemies,
          currentItemIds: ['3083'],
          isDead: true
        }),
        '16'
      ).route.style
    ).toBe('SUPPORT')
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '157',
          enemyHeroIds: enemies,
          currentItemIds: ['6333'],
          isDead: true
        }),
        '157'
      ).route.style
    ).toBe('AD_CRIT')
    const asheMandate = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        myHeroId: '22',
        enemyHeroIds: enemies,
        currentItemIds: ['4005'],
        isDead: true
      }),
      '22'
    )
    expect(asheMandate.route.style).toBe('AP')
    expect(asheMandate.dynamicBuildPlan.some((s) => s.itemId === '3190')).toBe(false)

    // 5. Stat-conversion augments never leak opposite-stat legacy items (0-AD Rite of Ruin into
    // ESCAPADe AD_CRIT or pure-AD Infinity Edge/Terminus into ADAPt AP); Rengar #1 Hubris stays AD_CRIT.
    const escapadeId = byName('魔法转物理').id
    const adaptId = byName('物理转魔法').id
    for (const mageId of ['1', '7', '13', '268']) {
      const adv = computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: mageId,
          enemyHeroIds: enemies,
          pickedAugmentIds: [escapadeId],
          isDead: true
        }),
        mageId
      )
      expect(adv.route.style).toBe('AD_CRIT')
      expect(adv.dynamicBuildPlan.some((s) => s.itemId === '123430')).toBe(false)
    }
    const yiAdapt = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        myHeroId: '11',
        enemyHeroIds: enemies,
        pickedAugmentIds: [adaptId],
        isDead: true
      }),
      '11'
    )
    expect(yiAdapt.route.style).toBe('AP')
    expect(yiAdapt.dynamicBuildPlan.some((s) => s.itemId === '3031' || s.itemId === '3302')).toBe(
      false
    )
    expect(
      computeLocalTacticalAdvice(
        seed,
        makeGameState({
          myHeroId: '107',
          enemyHeroIds: enemies,
          currentItemIds: ['126697'],
          isDead: true
        }),
        '107'
      ).route.style
    ).toBe('AD_CRIT')
  })
})
