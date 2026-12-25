import { describe, expect, it } from 'vitest'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { buildHeroItemSetPayloads } from '../src/main/game/experimentalPrepService'
import { liveItemIds, readLiveRoster } from '../src/main/game/liveApiData'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { routeId } from '../src/main/ai/buildProfiles'
import { itemFitsStyle } from '../src/main/data/boundItemSelection'
import { itemToAugmentSynergy } from '../src/main/ai/itemToAugmentSynergy'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { parseCnStatsOverlay } from '../src/shared/cnStatsSchema'
import { mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import type { CnStatsOverlay } from '../src/shared/cnStatsTypes'

const seed = readSeedBundle()

describe('Unified archetypes, style-isolated shop sets, late-game HUD switching & CN style fusion', () => {
  it('ranks high-win-rate real styles first for Ashe and Malphite with clean non-template titles', () => {
    const asheGuide = buildHeroDetailGuide(seed, '22')!
    expect(asheGuide.archetypes.length).toBeGreaterThanOrEqual(2)
    expect(asheGuide.archetypes[0].style).toBe('AD_CRIT')
    expect(asheGuide.archetypes[0].badge).toBe('主力上分')
    expect(asheGuide.archetypes[0].winRate).toBeGreaterThan(0.45)
    expect(asheGuide.archetypes.some((a) => a.style === 'AP')).toBe(true)
    for (const card of asheGuide.archetypes) {
      expect(card.title).not.toMatch(/炼狱灼烧折磨流|雪球切入爆发流|永动机续航护盾流/)
    }

    const malphGuide = buildHeroDetailGuide(seed, '54')!
    expect(malphGuide.archetypes.length).toBeGreaterThanOrEqual(2)
    expect(malphGuide.archetypes[0].style).toBe('TANK')
    expect(malphGuide.archetypes[0].badge).toBe('主力上分')
    expect(malphGuide.archetypes.some((a) => a.style === 'AP')).toBe(true)
  })

  it('builds strictly style-isolated 4-block shop item sets with starters, style boots, and counters', () => {
    for (const heroId of ['22', '54', '145', '222', '37']) {
      const sets = buildHeroItemSetPayloads(seed, heroId)
      expect(sets.length, heroId).toBeGreaterThanOrEqual(1)
      for (const set of sets) {
        expect(set.blocks.map((b) => b.type)).toEqual([
          '开局出门（1400金）',
          expect.stringContaining('核心出装 · '),
          '推荐鞋靴',
          '局势针对与保命（重伤 / 穿透 / 防秒）'
        ])
        const allItemIds = set.blocks.flatMap((b) => b.items.map((it) => it.id))
        expect(allItemIds, `${heroId}/${set.title}`).not.toContain('3026')
      }
    }

    // Ashe AD set must never be polluted by AP fallbackCore (Malignance 3118 / Imperial Mandate 4005)
    const asheSets = buildHeroItemSetPayloads(seed, '22')
    const asheAdSet = asheSets.find((s) => s.title.includes('暴击'))!
    expect(asheAdSet).toBeDefined()
    const asheAdCore = asheAdSet.blocks[1].items.map((i) => i.id)
    expect(asheAdCore).not.toContain('3118')
    expect(asheAdCore).not.toContain('4005')
    expect(asheAdSet.blocks[2].items[0].id).toBe('3006')

    // Malphite AP set must never be polluted by Tank Heartsteel (3084) / Unending Despair (2502)
    const malphSets = buildHeroItemSetPayloads(seed, '54')
    const malphApSet = malphSets.find((s) => s.title.includes('AP'))!
    expect(malphApSet).toBeDefined()
    const malphApCore = malphApSet.blocks[1].items.map((i) => i.id)
    expect(malphApCore).not.toContain('3084')
    expect(malphApCore).not.toContain('2502')
    expect(malphApSet.blocks[2].items[0].id).toBe('3020')
  })

  it('keeps distinct remaining builds in late game when switching styles in HUD (no collapse into one set)', () => {
    const tankAdvice = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '54',
        isDead: true,
        currentGold: 1800,
        currentItemIds: ['3084', '3083'],
        selectedArchetypeId: routeId('54', 'TANK')
      }),
      '54',
      { forHud: true, drawerOpen: true }
    )
    const apAdvice = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '54',
        isDead: true,
        currentGold: 1800,
        currentItemIds: ['3084', '3083'],
        selectedArchetypeId: routeId('54', 'AP')
      }),
      '54',
      { forHud: true, drawerOpen: true }
    )
    const tankUnowned = tankAdvice.dynamicBuildPlan.filter((s) => !s.owned).map((s) => s.itemId)
    const apUnowned = apAdvice.dynamicBuildPlan.filter((s) => !s.owned).map((s) => s.itemId)
    expect(tankUnowned).toHaveLength(3)
    expect(apUnowned).toHaveLength(3)
    expect(tankUnowned).not.toEqual(apUnowned)
    expect(apUnowned.every((id) => itemFitsStyle(seed, id, 'AP', false))).toBe(true)
    expect(tankUnowned.every((id) => itemFitsStyle(seed, id, 'TANK', false))).toBe(true)

    const kaisaOnhit = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '145',
        isDead: true,
        currentGold: 1500,
        currentItemIds: ['6672', '3124'],
        selectedArchetypeId: routeId('145', 'AD_ONHIT')
      }),
      '145',
      { forHud: true, drawerOpen: true }
    )
    const kaisaAp = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '145',
        isDead: true,
        currentGold: 1500,
        currentItemIds: ['6672', '3124'],
        selectedArchetypeId: routeId('145', 'AP')
      }),
      '145',
      { forHud: true, drawerOpen: true }
    )
    const kaisaOnhitNext = kaisaOnhit.dynamicBuildPlan.filter((s) => !s.owned).map((s) => s.itemId)
    const kaisaApNext = kaisaAp.dynamicBuildPlan.filter((s) => !s.owned).map((s) => s.itemId)
    expect(kaisaOnhitNext).not.toEqual(kaisaApNext)
    expect(kaisaApNext.every((id) => itemFitsStyle(seed, id, 'AP', false))).toBe(true)
    expect(kaisaOnhit.fountainShopping).toBeDefined()
  })

  it('validates and fuses CN heroStyleBuilds into heroBuildPaths for style-specific boots and late items', () => {
    const overlay: CnStatsOverlay = {
      schemaVersion: 1,
      patch: seed.meta.patch,
      generatedAt: '2026-12-25T00:00:00.000Z',
      matchesCount: 400,
      playerSamples: 4000,
      heroes: { '54': [120, 68] },
      heroAugments: { '54': [] },
      heroAugmentStages: { '54': {} },
      heroAugmentCombos: { '54': [] },
      heroBoots: { '54': [['3047', 80, 45]] },
      heroItems: { '54': [['3084', 100, 58]] },
      heroSpells: { '54': [['4_32', 110, 62]] },
      coreBuilds: { '54': [] },
      heroStyleBuilds: {
        '54': {
          TANK: {
            games: 60,
            wins: 36,
            boots: [['3047', 40, 24]],
            items: [
              ['3084', 50, 30],
              ['6665', 32, 20],
              ['3065', 28, 18]
            ],
            coreBuilds: [{ items: ['3084', '6665', '3065'], games: 24, wins: 15 }]
          }
        }
      }
    }
    expect(parseCnStatsOverlay(overlay)).not.toBeNull()
    const fused = mergeCnOverlayIntoBundle(seed, overlay)
    const tankPaths = (fused.heroBuildPaths?.['54'] ?? []).filter(
      (p) => !p.id.endsWith('-derived') && p.style === 'TANK'
    )
    expect(tankPaths.some((p) => p.boots.includes('3047'))).toBe(true)
    expect(tankPaths.some((p) => p.laterItems.some((it) => it.itemId === '6665'))).toBe(true)
    expect(tankPaths.some((p) => p.source === 'cn-crowdsourced')).toBe(true)
  })

  it('infers zero-click playstyle intent from unambiguous starter components while ignoring universal pieces', () => {
    // Ashe buys Lost Chapter (3802) at 0 completed items -> auto-follows AP without clicking HUD
    const asheApStarter = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '22',
        isDead: true,
        currentItemIds: ['3802', '2003']
      }),
      '22'
    )
    expect(asheApStarter.route).toMatchObject({ style: 'AP', source: 'items' })
    expect(asheApStarter.recommendedShoe?.itemId).toBe('3158')

    // Malphite buys Guardian's Orb (3112) at 0 completed items -> auto-follows AP + Sorcerer's Shoes
    const malphApStarter = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '54',
        isDead: true,
        currentItemIds: ['3112', '1001']
      }),
      '54'
    )
    expect(malphApStarter.route).toMatchObject({ style: 'AP', source: 'items' })
    expect(malphApStarter.recommendedShoe?.itemId).toBe('3020')

    // Universal pieces (Tear, Sheen, Ruby Crystal, Boots, Executioner's) must NEVER trigger a false switch
    const universalOnly = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '22',
        isDead: true,
        currentItemIds: ['3070', '3057', '1028', '1001', '3123']
      }),
      '22'
    )
    expect(universalOnly.route).toMatchObject({ style: 'AD_CRIT', source: 'hero-default' })
  })

  it('activates reverse vector item-to-augment synergy, Option B mid-match pivots, and random transmute hints', () => {
    const findAug = (name: string) => Object.values(seed.augments).find((a) => a.name === name)!

    // Crit items -> Big Spender / crit augment
    const critAug = findAug('大腕')
    const critSyn = itemToAugmentSynergy(
      seed,
      makeGameState({ myHeroId: '222', currentItemIds: ['3031', '6676'] }),
      critAug
    )
    expect(critSyn).toBeDefined()
    expect(critSyn!.label).toContain('暴击')
    expect(critSyn!.score).toBeGreaterThanOrEqual(0.9)

    // On-hit items -> Dual Wield
    const onHitAug = findAug('双刀流')
    const onHitSyn = itemToAugmentSynergy(
      seed,
      makeGameState({ myHeroId: '145', currentItemIds: ['3153', '3124'] }),
      onHitAug
    )
    expect(onHitSyn).toBeDefined()
    expect(onHitSyn!.label).toContain('特效')

    // High HP tank items -> Goliath
    const hpAug = findAug('歌利亚巨人')
    const hpSyn = itemToAugmentSynergy(
      seed,
      makeGameState({ myHeroId: '54', currentItemIds: ['3084', '3083'] }),
      hpAug
    )
    expect(hpSyn).toBeDefined()
    expect(hpSyn!.label).toContain('高血')

    // Random transmute hint + Option B non-suppressed mid-match pivot on 2 completed items
    const transmute = findAug('质变：棱彩阶')
    const physToMagic = findAug('物理转魔法')
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '54',
      currentLevel: 11,
      currentItemIds: ['3084', '3083'],
      candidateAugmentIds: [transmute.id, physToMagic.id]
    })
    const evals = evaluateSituationalAugments(
      seed,
      state,
      '54',
      computeLocalTacticalAdvice(seed, state, '54').threatRadar,
      [transmute.id, physToMagic.id]
    )
    const transmuteEval = evals.find((e) => e.augmentId === transmute.id)!
    expect(transmuteEval.situationReasons.some((r) => r.includes('盲盒'))).toBe(true)

    const pivotEval = evals.find((e) => e.augmentId === physToMagic.id)!
    expect(pivotEval.hasConflict).toBe(false)
    expect(pivotEval.situationReasons.some((r) => r.includes('中途转型'))).toBe(true)

    // Back to Basics (even if paired with Ultimate Revolution from a random transmute) blocks ultimate items and explains why
    const backToBasics = findAug('回归基本功')
    const ultRefresh = findAug('终极刷新')
    const sealedAdvice = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '54',
        isDead: true,
        pickedAugmentIds: [ultRefresh.id, backToBasics.id],
        selectedArchetypeId: routeId('54', 'AP')
      }),
      '54'
    )
    expect(sealedAdvice.dynamicBuildPlan.map((s) => s.itemId)).not.toContain('3118')
    expect(sealedAdvice.dynamicBuildPlan.map((s) => s.itemId)).not.toContain('6696')
    expect(sealedAdvice.fountainRationale?.text).toContain('回归基本功')
  })

  it('handles bootless Cassiopeia (6 items, no boots), manaless starters, and AD starter filtering', () => {
    // 1. Cassiopeia (69): no shoes in HUD or shop sets, 6 completed items planned
    const cassSets = buildHeroItemSetPayloads(seed, '69')
    expect(cassSets.length).toBeGreaterThanOrEqual(1)
    for (const set of cassSets) {
      expect(set.blocks.some((b) => b.type === '推荐鞋靴')).toBe(false)
      expect(set.blocks[0].items.map((i) => i.id)).not.toContain('1001')
    }
    const cassAdvice = computeLocalTacticalAdvice(
      seed,
      makeGameState({ connectionMode: 'live-in-game', myHeroId: '69', isDead: true }),
      '69'
    )
    expect(cassAdvice.recommendedShoe).toBeNull()
    expect(cassAdvice.dynamicBuildPlan).toHaveLength(6)

    // 2. Manaless AP champions never receive Lost Chapter (3802) or Tear (3070) in shop starters
    for (const hid of ['8', '82', '68', '84', '85']) {
      const sets = buildHeroItemSetPayloads(seed, hid)
      for (const set of sets) {
        const starters = set.blocks[0].items.map((i) => i.id)
        expect(starters, `${hid}/${set.title}`).not.toContain('3802')
        expect(starters, `${hid}/${set.title}`).not.toContain('3070')
      }
    }

    // 3. Yasuo (AD_CRIT) shop starter never includes Fiendish Codex (3108) or Aether Wisp (3113)
    const yasuoSets = buildHeroItemSetPayloads(seed, '157')
    const yasuoStarters = yasuoSets[0].blocks[0].items.map((i) => i.id)
    expect(yasuoStarters).not.toContain('3108')
    expect(yasuoStarters).not.toContain('3113')
  })

  it('recognizes Ornn masterwork upgrades, defers early anti-heal upgrades when holding 800g piece, and plans 6th item after selling boots', () => {
    // Ornn masterwork Deathcap (7029 -> 3089) counts as owned and is never recommended again
    const ornnAdvice = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '99',
        currentItemIds: ['6655', '7029']
      }),
      '99'
    )
    const ownedIds = ornnAdvice.dynamicBuildPlan.filter((s) => s.owned).map((s) => s.itemId)
    const unownedIds = ornnAdvice.dynamicBuildPlan.filter((s) => !s.owned).map((s) => s.itemId)
    expect(ownedIds).toContain('3089')
    expect(unownedIds).not.toContain('3089')

    // Holding Oblivion Orb (3916) at 0 completed items lets 1st core finish ahead of full Morello (3165)
    const antiHealDefer = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '99',
        isDead: true,
        currentItemIds: ['3916'],
        enemyHeroIds: ['16', '266', '36', '8', '37']
      }),
      '99'
    )
    expect(antiHealDefer.dynamicBuildPlan[0]?.itemId).not.toBe('3165')

    // Late game (level 17) with 5 completed items and boots sold -> recommends 6th item and omits shoe
    const sixthItemAdvice = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '222',
        currentLevel: 17,
        isDead: true,
        currentItemIds: ['6676', '3085', '3031', '3036', '3072']
      }),
      '222'
    )
    expect(sixthItemAdvice.recommendedShoe).toBeNull()
    expect(sixthItemAdvice.dynamicBuildPlan).toHaveLength(6)
    expect(sixthItemAdvice.dynamicBuildPlan.filter((s) => !s.owned)).toHaveLength(1)
  })

  it('resolves unknown future Ornn 7xxx masterwork items by Live Client displayName fallback', () => {
    const ids = liveItemIds(
      {
        items: [
          { itemID: 7029, displayName: '灭世者的死亡之帽', slot: 0 },
          { itemID: 7098, displayName: '杰作：无尽之刃', slot: 1 },
          { itemID: 7099, displayName: '奥恩杰作：卢登的回声', slot: 2 },
          { itemID: 2003, displayName: '生命药水', slot: 3, consumable: true }
        ]
      },
      seed.items
    )
    expect(ids).toContain('3089')
    expect(ids).toContain('3031')
    expect(ids).toContain('6655')
    expect(ids).not.toContain('2003')

    const roster = readLiveRoster(
      {
        allPlayers: [
          {
            summonerName: 'Me',
            rawChampionName: 'game_character_displayname_Jinx',
            team: 'ORDER',
            items: [{ itemID: 7098, displayName: '杰作：无尽之刃', slot: 0 }]
          },
          {
            summonerName: 'EnemyTank',
            rawChampionName: 'game_character_displayname_Malphite',
            team: 'CHAOS',
            items: [{ itemID: 7003, displayName: '日炎圣盾', slot: 0 }]
          }
        ]
      },
      { summonerName: 'Me', team: 'ORDER' },
      seed.heroes,
      seed.items
    )
    expect(roster.allyPlayers[0]?.itemIds).toContain('3031')
    expect(roster.enemyPlayers[0]?.itemIds).toContain('3068')
  })

  it('triggers anti-heal, anti-shield, and penetration dynamically from enemy live purchased items', () => {
    // Non-healer enemies buying Bloodthirster (3072) + Sundered Sky (6610) trigger enemyHealThreat >= 2
    const healFromItems = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '99',
        isDead: true,
        currentItemIds: ['6655', '4645'],
        enemyHeroIds: ['222', '86', '99', '101', '51'],
        enemyPlayers: [
          {
            heroId: '222',
            kills: 5,
            deaths: 2,
            assists: 4,
            itemIds: ['6676', '3072'],
            isFedBoss: false
          },
          {
            heroId: '86',
            kills: 4,
            deaths: 3,
            assists: 5,
            itemIds: ['3078', '6610'],
            isFedBoss: false
          },
          { heroId: '99', kills: 2, deaths: 3, assists: 6, itemIds: ['6655'], isFedBoss: false },
          { heroId: '101', kills: 2, deaths: 4, assists: 5, itemIds: ['6655'], isFedBoss: false },
          { heroId: '51', kills: 1, deaths: 4, assists: 4, itemIds: ['6676'], isFedBoss: false }
        ]
      }),
      '99'
    )
    expect(healFromItems.threatRadar.enemyHealThreat).toBeGreaterThanOrEqual(2)

    // Non-shielder enemies buying Eclipse (6692) + Sterak's (3053) trigger enemyShieldThreat >= 2 and Serpent's Fang
    const shieldFromItems = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '238',
        isDead: true,
        currentItemIds: ['3142', '6692'],
        enemyHeroIds: ['222', '86', '99', '101', '51'],
        enemyPlayers: [
          { heroId: '86', kills: 4, deaths: 2, assists: 4, itemIds: ['3053'], isFedBoss: false },
          { heroId: '51', kills: 4, deaths: 3, assists: 4, itemIds: ['6692'], isFedBoss: false },
          { heroId: '222', kills: 3, deaths: 3, assists: 4, itemIds: ['6676'], isFedBoss: false },
          { heroId: '99', kills: 2, deaths: 3, assists: 4, itemIds: ['6655'], isFedBoss: false },
          { heroId: '101', kills: 1, deaths: 4, assists: 4, itemIds: ['6655'], isFedBoss: false }
        ]
      }),
      '238'
    )
    expect(shieldFromItems.threatRadar.enemyShieldThreat).toBeGreaterThanOrEqual(2)
    expect(shieldFromItems.dynamicBuildPlan.some((s) => s.itemId === '6695')).toBe(true)

    // Single enemy stacking 2+ armor items triggers AD armor penetration early
    const heavyArmorCounter = computeLocalTacticalAdvice(
      seed,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '222',
        isDead: true,
        currentItemIds: ['6676'],
        enemyHeroIds: ['54', '222', '99', '101', '51'],
        enemyPlayers: [
          {
            heroId: '54',
            kills: 4,
            deaths: 1,
            assists: 8,
            itemIds: ['3075', '3110'],
            isFedBoss: false
          },
          { heroId: '222', kills: 2, deaths: 3, assists: 4, itemIds: ['6676'], isFedBoss: false },
          { heroId: '99', kills: 2, deaths: 3, assists: 4, itemIds: ['6655'], isFedBoss: false },
          { heroId: '101', kills: 1, deaths: 3, assists: 4, itemIds: ['6655'], isFedBoss: false },
          { heroId: '51', kills: 1, deaths: 4, assists: 4, itemIds: ['6676'], isFedBoss: false }
        ]
      }),
      '222'
    )
    expect(
      heavyArmorCounter.dynamicBuildPlan.some((s) => ['3036', '3033', '6694'].includes(s.itemId))
    ).toBe(true)
  })
})
