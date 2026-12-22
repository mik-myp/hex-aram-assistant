import { describe, expect, it } from 'vitest'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { playerCombatProfile } from '../src/main/ai/teamCompAnalyzer'
import { evaluateAugmentFunSignal } from '../src/main/ai/augmentFunSignals'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('v1.0.1 short-range and Heartsteel lobby', () => {
  it.each(['54', '57'])('does not count pure AP hero %s as a tank', (id) => {
    const b = readSeedBundle(),
      s = makeGameState({
        myHeroId: '22',
        enemyHeroIds: [id],
        enemyPlayers: [
          {
            heroId: id,
            kills: 0,
            deaths: 0,
            assists: 0,
            isFedBoss: false,
            itemIds: ['3089', '4645']
          }
        ]
      })
    expect(analyzeMatchContext(b, s, '22').threatRadar.enemyTankCount).toBe(0)
  })
  it('detects all three lobby thresholds independently and respects role range fallback', () => {
    const b = readSeedBundle()
    const melee = ['54', '57', '122'],
      ranged = ['22', '99', '81']
    for (const id of melee) b.heroCombatProfiles![id].attackRange = 175
    for (const id of ranged) b.heroCombatProfiles![id].attackRange = 550
    const three = analyzeMatchContext(
      b,
      makeGameState({ myHeroId: '22', enemyHeroIds: melee }),
      '22'
    )
    expect(three.threatRadar).toMatchObject({ enemyShortRangeCount: 3, meleeBrawlLobby: true })
    const six = analyzeMatchContext(
      b,
      makeGameState({ myHeroId: '54', allyHeroIds: [...melee, '54'], enemyHeroIds: ['54', '57'] }),
      '54'
    )
    expect(six.threatRadar).toMatchObject({
      totalShortRangeCount: 6,
      enemyShortRangeCount: 2,
      meleeBrawlLobby: true
    })
    const steel = analyzeMatchContext(
      b,
      makeGameState({
        myHeroId: '22',
        enemyHeroIds: ranged,
        enemyPlayers: ranged.slice(0, 2).map((heroId) => ({
          heroId,
          kills: 0,
          deaths: 0,
          assists: 0,
          itemIds: ['3084'],
          isFedBoss: false
        }))
      }),
      '22'
    )
    expect(steel.threatRadar).toMatchObject({
      enemyShortRangeCount: 0,
      enemyHeartsteelCount: 2,
      enemyHealthStackers: 2,
      meleeBrawlLobby: true
    })
    delete b.heroCombatProfiles!['122']
    delete b.heroCombatProfiles!['22']
    expect(playerCombatProfile(b, b.heroes['122']).attackRange).toBe(175)
    expect(playerCombatProfile(b, b.heroes['22']).attackRange).toBe(550)
  })
  it('counts fighters with total HP investment and Heartsteel, without requiring tank identity', () => {
    const b = readSeedBundle()
    b.itemConstraints!['3053'].hp = 450
    b.itemConstraints!['3748'].hp = 450
    expect(
      playerCombatProfile(b, b.heroes['122'], {
        heroId: '122',
        kills: 0,
        deaths: 0,
        assists: 0,
        itemIds: ['3053', '3748']
      }).healthStacker
    ).toBe(true)
    expect(
      playerCombatProfile(b, b.heroes['122'], {
        heroId: '122',
        kills: 0,
        deaths: 0,
        assists: 0,
        itemIds: ['3084']
      }).hasHeartsteel
    ).toBe(true)
  })
  it('gives melee stacking and ranged tank-busting independent honest signals', () => {
    const b = readSeedBundle(),
      state = makeGameState({ myHeroId: '54', enemyHeroIds: ['54', '57', '122'] })
    for (const id of state.enemyHeroIds) b.heroCombatProfiles![id].attackRange = 175
    const card = Object.values(b.augments).find((a) => a.name === '歌利亚巨人')!
    expect(
      evaluateAugmentFunSignal(b, state, analyzeMatchContext(b, state, '54'), card).signal?.label
    ).toContain('短手肉搏')
    const ranged = { ...state, myHeroId: '22' }
    const buster = { ...card, name: '巨人杀手', tags: ['onhit'] }
    expect(
      evaluateAugmentFunSignal(b, ranged, analyzeMatchContext(b, ranged, '22'), buster).signal
        ?.label
    ).toContain('敌多短手')
    const sword = Object.values(b.augments).find((a) => a.name === '亮出你的剑')!
    expect(
      analyzeMatchContext(b, { ...ranged, pickedAugmentIds: [sword.id] }, '22').selfShortRange
    ).toBe(true)
  })
  it('activates max HP damage for steel fighters even with no tanks, and does not buff squishy Heartsteel', () => {
    const b = readSeedBundle(),
      s = makeGameState({ myHeroId: '22', currentItemIds: ['3031'] })
    const ctx = analyzeMatchContext(b, s, '22')
    const score = (steel: number, id: string) =>
      scoreDynamicItemPool({
        bundle: b,
        state: s,
        context: {
          ...ctx,
          meleeBrawlLobby: true,
          selfShortRange: true,
          threatRadar: { ...ctx.threatRadar, enemyTankCount: 0, enemyHeartsteelCount: steel }
        },
        style: 'AD_ONHIT',
        candidateIds: [id],
        contextualIds: [id],
        take: 1
      })[0].weights.matchup
    expect(score(2, '3153')).toBeGreaterThan(score(0, '3153'))
    expect(score(0, '3084')).toBeLessThan(8)
  })
  it('handles Swain/Urgot/Thresh/Kayle range nuances, ranged HP augments, and heavy poke lobby symmetry', () => {
    const b = readSeedBundle()
    const meleeEnemies = ['54', '57', '122']
    for (const id of meleeEnemies) b.heroCombatProfiles![id].attackRange = 175
    // Urgot (350) is short-range; Kayle (175 base) is ranged at level 6+ and excluded from lobby short-range count.
    expect(playerCombatProfile(b, b.heroes['6']).isShortRange).toBe(true)
    expect(playerCombatProfile(b, b.heroes['10']).isShortRange).toBe(false)
    expect(
      analyzeMatchContext(
        b,
        makeGameState({ myHeroId: '10', currentLevel: 6, enemyHeroIds: meleeEnemies }),
        '10'
      ).selfShortRange
    ).toBe(false)
    // Swain (525) and Thresh (450) are ranged close-combat battlemages/tanks eligible for HP-stacking brawls.
    const swainCtx = analyzeMatchContext(
      b,
      makeGameState({ myHeroId: '50', enemyHeroIds: meleeEnemies }),
      '50'
    )
    expect(swainCtx.selfShortRange).toBe(false)
    expect(swainCtx.selfHpStackEligible).toBe(true)
    // A pure ranged carry picking 叠角龙 becomes eligible for HP-stacking signals.
    const template = Object.values(b.augments)[0]
    const stackCard = {
      ...template,
      id: '900099',
      name: '叠角龙',
      rarity: 'gold' as const,
      desc: '叠加生命',
      tags: ['tank']
    }
    b.augments[stackCard.id] = stackCard
    expect(
      analyzeMatchContext(
        b,
        makeGameState({
          myHeroId: '22',
          pickedAugmentIds: [stackCard.id],
          enemyHeroIds: meleeEnemies
        }),
        '22'
      ).selfHpStackEligible
    ).toBe(true)
    // Symmetric heavy poke lobby suppresses Heartsteel and boosts Warmog's + snowball engage.
    const pokeState = makeGameState({ myHeroId: '54', enemyHeroIds: ['101', '115', '99', '126'] })
    const pokeCtx = analyzeMatchContext(b, pokeState, '54')
    expect(pokeCtx.heavyPokeLobby).toBe(true)
    expect(pokeCtx.threatRadar.heavyPokeLobby).toBe(true)
    const warmog = scoreDynamicItemPool({
      bundle: b,
      state: pokeState,
      context: pokeCtx,
      style: 'TANK',
      candidateIds: ['3083', '3084'],
      contextualIds: ['3083'],
      take: 2
    })
    expect(warmog.find((row) => row.itemId === '3083')!.weights.matchup).toBeGreaterThan(
      warmog.find((row) => row.itemId === '3084')!.weights.matchup
    )
    const snowball = {
      ...template,
      id: '900098',
      name: '史上最大雪球',
      rarity: 'gold' as const,
      desc: '雪球',
      tags: ['mobility']
    }
    expect(evaluateAugmentFunSignal(b, pokeState, pokeCtx, snowball).signal?.label).toContain(
      '长手消耗'
    )
  })
})
