import { describe, expect, it } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import {
  analyzeTeamComposition,
  playerCombatProfile,
  updateResistanceFocus
} from '../src/main/ai/teamCompAnalyzer'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { scoreFactors } from '../src/main/ai/augmentScoreFactors'
import { readLiveRoster, type RawLiveAllGameData } from '../src/main/game/liveApiData'
import type { GlobalMatchContext } from '../src/main/ai/matchContext'
import type { AugmentMeta } from '../src/shared/types'

const enemyRoster = ['22', '81', '36', '238', '54']
const allyRoster = ['1', '54', '10', '238', '36']
describe('live ten-player context and dynamic counter planner', () => {
  it('applies bounded ally synergy bonuses and isolates soft mana conflicts from the route bucket', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '22',
      currentItemIds: ['3031'],
      allyHeroIds: ['22', '40', '54', '63', '99'],
      allyPlayers: [],
      enemyHeroIds: [],
      enemyPlayers: []
    })
    const ctx = analyzeMatchContext(bundle, state, '22')
    const candidate = (name: string, tags: string[], desc = ''): AugmentMeta => ({
      ...bundle.augments['1048'],
      id: `test-${name}`,
      name,
      tags,
      desc
    })
    const softConflict = scoreFactors(
      bundle,
      state,
      {
        ...ctx,
        isManalessHero: true,
        effectiveStyle: 'AD_CRIT',
        route: { ...ctx.route, source: 'manual' }
      },
      candidate('法力回复', ['onhit'], '获得法力回复'),
      50,
      false
    )
    expect(softConflict.buckets).toMatchObject({ conflict: -5, route: 0 })

    const teamCases: Array<{
      card: AugmentMeta
      configure: (context: GlobalMatchContext) => void
      tag: string
      points: number
    }> = [
      {
        card: candidate('护盾续航', ['shield']),
        configure: (context) => {
          context.team.allyHasStrongEnchanter = true
        },
        tag: '🤝 联动软辅续航',
        points: 0.8
      },
      {
        card: candidate('雪球位移', ['mobility']),
        configure: (context) => {
          context.team.allyHasNoEngage = true
          context.myHero = bundle.heroes['122']
          context.effectiveStyle = 'TANK'
        },
        tag: '🤝 补全队先手开团',
        points: 1
      },
      {
        card: candidate('保护护盾', ['shield']),
        configure: (context) => {
          context.team.allyFedCarry = context.team.otherAllies[0]
          context.myHero = bundle.heroes['40']
          context.effectiveStyle = 'SUPPORT'
        },
        tag: '🤝 保护我方大核',
        points: 1
      },
      {
        card: candidate('减抗特效', ['onhit'], '造成减抗效果'),
        configure: (context) => {
          context.allyApCount = 3
        },
        tag: '🤝 破魔抗/混伤补位',
        points: 1
      },
      {
        card: candidate('灼烧补法伤', ['burn']),
        configure: (context) => {
          context.allyAdCount = 3
          context.myHero = { ...context.myHero!, damageType: 'MIXED' }
        },
        tag: '🤝 补法伤防叠甲',
        points: 1
      }
    ]
    for (const row of teamCases) {
      const context = { ...ctx, team: { ...ctx.team } }
      row.configure(context)
      const result = scoreFactors(bundle, state, context, row.card, 50, false)
      expect(result.factors.find((factor) => factor.tag === row.tag)?.deltaPoints).toBe(row.points)
      expect(result.buckets.team).toBeLessThanOrEqual(1.2)
      expect(result.buckets.team).toBeGreaterThanOrEqual(-1.2)
    }
  })

  it('de-duplicates anti-heal suggestions when a teammate already owns an anti-heal completed item', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '22',
      allyHeroIds: allyRoster,
      enemyHeroIds: ['8', '16', '19', '54', '36'],
      allyPlayers: [
        { heroId: '1', kills: 0, deaths: 0, assists: 0, itemIds: ['3165'], isFedCarry: false }
      ],
      enemyPlayers: [],
      currentItemIds: ['3031']
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '22')
    expect(advice.threatRadar.allyAntiHealNames).toContain(bundle.heroes['1'].name)
    expect(advice.counterItemIds.find((c) => c.itemId === '3036')?.reason).toContain('已出重伤')
    expect(advice.counterItemIds.some((c) => c.itemId === '3033')).toBe(false)
    expect(
      advice.dynamicBuildPlan.find((c) => ['3075', '3165', '3033', '6609'].includes(c.itemId))
    ).toBeUndefined()
  })
  it('identifies an AP Malphite build as damage and reports a missing actual frontline', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '54',
      allyHeroIds: ['54', '10', '22', '81', '145'],
      allyPlayers: [
        {
          heroId: '54',
          kills: 1,
          deaths: 2,
          assists: 1,
          itemIds: ['3089', '4645', '3135'],
          isFedCarry: false
        }
      ],
      enemyHeroIds: enemyRoster,
      enemyPlayers: []
    })
    const team = analyzeTeamComposition(bundle, state, '54')
    expect(team.allies.find((p) => p.heroId === '54')?.style).toBe('AP')
    expect(team.allyHasNoTank).toBe(true)
  })
  it('does not let a derived single-item route manufacture a team build alternative', () => {
    const bundle = readSeedBundle()
    // Keep only AP real path + derived AD path on Ashe to verify a derived path never triggers a team shift.
    bundle.heroBuildPaths!['22'] = bundle.heroBuildPaths!['22'].filter(
      (path) => path.style === 'AP' || path.id.endsWith('-derived')
    )
    const allies = ['22', '81', '145', '10', '54']
    const state = makeGameState({
      myHeroId: '22',
      allyHeroIds: allies,
      allyPlayers: allies.map((heroId) => ({
        heroId,
        kills: 0,
        deaths: 0,
        assists: 0,
        isFedCarry: false,
        itemIds: heroId === '22' ? [] : ['3089', '4645']
      }))
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '22')
    expect(advice.route.style).toBe('AP')
    expect(advice.route.source).toBe('hero-default')
  })
  it('does not classify Mercury Treads or Plated Steelcaps as magic/armor stacking', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '22',
      allyHeroIds: allyRoster,
      enemyHeroIds: enemyRoster,
      enemyPlayers: enemyRoster.slice(0, 2).map((heroId) => ({
        heroId,
        kills: 0,
        deaths: 0,
        assists: 0,
        itemIds: ['3111', '3047'],
        isFedBoss: false
      }))
    })
    const ctx = analyzeMatchContext(bundle, state, '22')
    expect(ctx.enemyMrStackers).toBe(0)
    expect(ctx.enemyArmorStackers).toBe(0)
  })
  it('detects AP purchases and fed weights on champions whose default identity is AD', () => {
    const bundle = readSeedBundle()
    const hero = bundle.heroes['22']
    const base = playerCombatProfile(bundle, hero)
    const ap = playerCombatProfile(bundle, hero, {
      heroId: hero.id,
      kills: 7,
      deaths: 2,
      assists: 4,
      itemIds: ['3089', '4645', '3135']
    })
    expect(ap.magicShare).toBeGreaterThan(base.magicShare)
    expect(ap.style).toBe('AP')
    expect(ap.magicWeight + ap.physicalWeight).toBeGreaterThan(ap.magicShare * 5000)
    const state = makeGameState({
      myHeroId: '1',
      allyHeroIds: allyRoster,
      enemyHeroIds: enemyRoster,
      enemyPlayers: [
        {
          heroId: '22',
          kills: 7,
          deaths: 2,
          assists: 4,
          itemIds: ['3089', '4645', '3135'],
          isFedBoss: true
        }
      ]
    })
    expect(analyzeMatchContext(bundle, state, '1').threatRadar.enemyApRatio).toBeGreaterThan(0.5)
  })
  it('keeps hysteresis state at the match boundary and separates health from resistance stacks', () => {
    expect(updateResistanceFocus(0.61)).toEqual({ armor: false, mr: true })
    expect(updateResistanceFocus(0.55, { armor: false, mr: true })).toEqual({
      armor: false,
      mr: true
    })
    expect(updateResistanceFocus(0.39, { armor: false, mr: true })).toEqual({
      armor: true,
      mr: false
    })
    const bundle = readSeedBundle()
    const state = makeGameState({
      myHeroId: '22',
      allyHeroIds: allyRoster,
      enemyHeroIds: enemyRoster,
      enemyPlayers: [
        { heroId: '36', kills: 0, deaths: 0, assists: 0, itemIds: ['3084'], isFedBoss: false }
      ]
    })
    const team = analyzeTeamComposition(bundle, state, '22')
    expect(team.enemies.find((e) => e.heroId === '36')?.healthStacker).toBe(true)
    expect(team.enemies.find((e) => e.heroId === '36')?.armorStacker).toBe(false)
  })
  it('uses a real ChampionKill for killer advice and keeps damage shares explicitly estimated', () => {
    const bundle = readSeedBundle()
    const data: RawLiveAllGameData = {
      activePlayer: { summonerName: 'me', currentGold: 500, championStats: { attackRange: 600 } },
      allPlayers: [
        { summonerName: 'me', championName: bundle.heroes['22'].name, team: 'ORDER', items: [] },
        {
          summonerName: 'enemy',
          championName: bundle.heroes['238'].name,
          team: 'CHAOS',
          scores: { kills: 7, deaths: 2 },
          items: [
            { itemID: 3089, slot: 0 },
            { itemID: 3042, slot: 6 }
          ]
        }
      ],
      gameData: { gameTime: 105 },
      events: {
        Events: [
          { EventName: 'ChampionKill', EventTime: 100, KillerName: 'enemy', VictimName: 'me' }
        ]
      }
    }
    const roster = readLiveRoster(data, data.allPlayers?.[0], bundle.heroes)
    expect(roster.enemyPlayers[0].itemIds).toEqual(['3089'])
    expect(roster.lastKillerHeroId).toBe('238')
    expect(
      readLiveRoster({ ...data, gameData: { gameTime: 300 } }, data.allPlayers?.[0], bundle.heroes)
        .lastKillerHeroId
    ).toBeNull()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      isDead: true,
      allyHeroIds: allyRoster,
      enemyHeroIds: enemyRoster,
      enemyPlayers: [{ ...roster.enemyPlayers[0], isFedBoss: true }],
      lastKillerHeroId: roster.lastKillerHeroId
    })
    const ctx = analyzeMatchContext(bundle, state, '22')
    expect(ctx.threatRadar.killerWarning).toContain(bundle.heroes['238'].name)
    expect(ctx.threatRadar.damageEstimateBasis).toContain('非实测')
  })
  it('defers hard counters before a core, names the target, and promotes after core completion', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      currentItemIds: [],
      allyHeroIds: allyRoster,
      enemyHeroIds: ['8', '16', '19', '238', '54'],
      enemyPlayers: [
        { heroId: '238', kills: 7, deaths: 2, assists: 0, itemIds: ['3089'], isFedBoss: true }
      ]
    })
    const early = computeLocalTacticalAdvice(bundle, state, '22')
    expect(early.dynamicBuildPlan[0]?.itemId).not.toBe('3165')
    expect(early.counterItemIds.some((c) => c.reason.includes(bundle.heroes['238'].name))).toBe(
      true
    )
    state.currentItemIds = ['3031']
    const later = computeLocalTacticalAdvice(bundle, state, '22')
    expect(
      later.dynamicBuildPlan.some((c) =>
        ['3165', '3135', '3137', '3033', '3036'].includes(c.itemId)
      )
    ).toBe(true)
  })
})
