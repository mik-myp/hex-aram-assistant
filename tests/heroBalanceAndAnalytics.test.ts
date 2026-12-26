import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractChampionModeBalanceOverrides } from '../src/shared/heroBalance'
import {
  buildHeroItemAnalytics,
  matchesItemAttributeCategory
} from '../src/shared/heroItemAnalytics'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { sanitizeUserPreferences } from '../src/shared/configSchema'
import { buildAugmentReverseDetail, buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { findGoldenPartnersForAugment } from '../src/main/ai/augmentCombos'
import { scoringBaseline } from '../src/main/ai/scoringBaseline'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import type { GameLiveState, SeedBundle } from '../src/shared/types'

function readSeedBundle(): SeedBundle {
  const raw = JSON.parse(
    readFileSync(resolve(process.cwd(), 'resources/seed-data/seed-bundle.json'), 'utf8')
  )
  const parsed = parseSeedBundle(raw)
  if (!parsed) throw new Error('Failed to parse bundled seed-bundle.json')
  return parsed
}

function makeLiveState(overrides: Partial<GameLiveState> = {}): GameLiveState {
  return {
    connectionMode: 'live-in-game',
    myHeroId: '157',
    allyHeroIds: ['157', '37', '22', '54', '103'],
    benchHeroIds: [],
    enemyHeroIds: ['36', '14', '16', '238', '67'],
    enemyPlayers: [],
    currentLevel: 3,
    currentGold: 1400,
    isDead: false,
    isAugmentMilestone: true,
    currentItemIds: [],
    pickedAugmentIds: [],
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: Date.now(),
    ...overrides
  }
}

describe('extractChampionModeBalanceOverrides', () => {
  it('extracts Kiwi and ARAM skill cooldown & data value overrides with clean diffs', () => {
    const mockBin = {
      'Characters/Sona/CharacterRecords/Root': {
        mCharacterPassiveSpell: 'Characters/Sona/Spells/SonaPassiveAbility/SonaPassive',
        spellNames: ['SonaQ', 'SonaW', 'SonaE', 'SonaR']
      },
      'Characters/Sona/Spells/SonaPassiveAbility/SonaPassive': {
        mSpell: {
          DataValues: [{ name: 'AccelerandoCap', values: [0, 60, 60, 60, 60, 60] }],
          DataValuesModeOverride: {
            Kiwi: {
              SpellDataValues: [{ name: 'AccelerandoCap', values: [0, 30, 30, 30, 30, 30] }]
            }
          }
        }
      },
      'Characters/Sona/Spells/SonaQAbility/SonaQ': {
        mSpell: {
          Cooldown: { values: [8, 8, 8, 8, 8] },
          '{f9c2333e}': { ARAM: { value: [10, 10, 10, 10, 10, 10] } }
        }
      },
      'Characters/Sona/Spells/SonaWAbility/SonaW': {
        mSpell: {
          DataValues: [
            { name: 'BaseShield', values: [0, 25, 45, 65, 85, 105] },
            { name: 'HealRatio', values: [0, 0.3, 0.3, 0.3, 0.3, 0.3] },
            { name: '{internalHash}', values: [0, 1, 1, 1, 1, 1] }
          ],
          DataValuesModeOverride: {
            ARAM: {
              SpellDataValues: [
                { name: 'BaseShield', values: [0, 65, 75, 85, 95, 105] },
                { name: 'HealRatio', values: [0, 0.2, 0.2, 0.2, 0.2, 0.2] },
                { name: '{internalHash}', values: [0, 2, 2, 2, 2, 2] }
              ]
            }
          }
        }
      }
    }
    const detail = {
      passive: { name: '能量和弦' },
      spells: [
        { spellKey: 'q', name: '英勇赞美诗', maxLevel: 5, cooldownCoefficients: [8, 8, 8, 8, 8] },
        {
          spellKey: 'w',
          name: '坚毅咏叹调',
          maxLevel: 5,
          cooldownCoefficients: [10, 10, 10, 10, 10]
        }
      ]
    }
    const overrides = extractChampionModeBalanceOverrides(mockBin, detail)
    expect(overrides).toHaveLength(4)
    expect(overrides[0]).toMatchObject({
      slot: 'P',
      skillName: '能量和弦',
      metric: '渐快层数上限',
      value: '30',
      baseValue: '60',
      direction: 'nerf',
      mode: 'Kiwi'
    })
    expect(overrides[1]).toMatchObject({
      slot: 'Q',
      metric: '冷却时间',
      value: '10秒',
      baseValue: '8秒',
      direction: 'nerf',
      mode: 'ARAM'
    })
    expect(overrides[2]).toMatchObject({
      slot: 'W',
      metric: '基础护盾',
      value: '65 / 75 / 85 / 95 / 105',
      direction: 'buff'
    })
    expect(overrides[3]).toMatchObject({
      slot: 'W',
      metric: '治疗倍率',
      value: '20%',
      baseValue: '30%',
      direction: 'nerf'
    })
  })

  it('ships valid Riot 16.24 Mayhem skill balance data in bundled seed-bundle.json', () => {
    const bundle = readSeedBundle()
    expect(Object.keys(bundle.heroSkillBalance ?? {}).length).toBeGreaterThanOrEqual(40)
    const yasuoGuide = buildHeroDetailGuide(bundle, '157')
    expect(
      yasuoGuide?.skillBalance?.some((row) => row.slot === 'W' && row.metric === '冷却时间')
    ).toBe(true)
    const sonaGuide = buildHeroDetailGuide(bundle, '37')
    expect(sonaGuide?.skillBalance?.length).toBeGreaterThanOrEqual(3)
  })
})

describe('buildHeroItemAnalytics', () => {
  it('separates ordered 1st/2nd/3rd slots, filters augment-linked items, and enforces minSample', () => {
    const bundle = readSeedBundle()
    const guide = buildHeroDetailGuide(bundle, '157')!
    expect(guide.allItems?.length).toBeGreaterThan(8)

    const allView = buildHeroItemAnalytics(guide, bundle.items, bundle.augments, {
      slot: 'all',
      scope: 'all',
      minSample: 0
    })
    expect(allView.rows.some((r) => r.slot === '1' || r.slot === '2' || r.slot === '3')).toBe(true)

    const slot1 = buildHeroItemAnalytics(guide, bundle.items, bundle.augments, {
      slot: '1',
      scope: 'all',
      minSample: 0
    })
    expect(slot1.rows.length).toBeGreaterThan(0)
    expect(slot1.rows.every((r) => r.slot === '1' && r.source === 'ordered-core')).toBe(true)

    const slot4Plus = buildHeroItemAnalytics(guide, bundle.items, bundle.augments, {
      slot: '4+',
      scope: 'all',
      minSample: 0
    })
    expect(slot4Plus.rows.every((r) => r.slot === '4+')).toBe(true)

    const strictSample = buildHeroItemAnalytics(guide, bundle.items, bundle.augments, {
      slot: 'all',
      scope: 'all',
      minSample: 100000000
    })
    expect(strictSample.rows).toHaveLength(0)
    expect(strictSample.hiddenLowSampleCount).toBeGreaterThan(0)

    const byAug = buildHeroItemAnalytics(guide, bundle.items, bundle.augments, {
      slot: 'all',
      scope: 'by-augment',
      augmentId: '3081',
      minSample: 0
    })
    expect(byAug.selectableAugmentIds.length).toBeGreaterThan(0)
    expect(byAug.rows.length).toBeGreaterThan(0)
    expect(byAug.rows.every((r) => r.linkedAugmentIds.includes('3081'))).toBe(true)

    const tankItems = buildHeroItemAnalytics(guide, bundle.items, bundle.augments, {
      slot: 'all',
      scope: 'all',
      attribute: 'tank',
      minSample: 0
    })
    expect(tankItems.rows.length).toBeGreaterThan(0)
    expect(
      tankItems.rows.every((r) => matchesItemAttributeCategory(bundle.items[r.itemId], 'tank'))
    ).toBe(true)
  })
})

describe('augment combos & reverse dex enrichment', () => {
  it('surfaces golden mechanic partners, linked items and hero combo cards', () => {
    const bundle = readSeedBundle()
    const jeweled = Object.values(bundle.augments).find((a) => a.name.includes('珠光护手'))
    expect(jeweled).toBeDefined()
    const partners = findGoldenPartnersForAugment(jeweled!, bundle.augments)
    expect(partners.length).toBeGreaterThan(0)
    expect(partners[0].comboName).toBe('技能暴击核弹')

    const reverse = buildAugmentReverseDetail(bundle, jeweled!.id)
    expect(reverse?.partnerAugments?.length).toBeGreaterThan(0)

    const destiny = bundle.augments['3081']
    if (destiny) {
      const destinyReverse = buildAugmentReverseDetail(bundle, '3081')
      expect(destinyReverse?.linkedItemIds?.length).toBeGreaterThan(0)
    }

    const yasuoGuide = buildHeroDetailGuide(bundle, '157')
    expect(yasuoGuide?.augmentCombos?.length).toBeGreaterThan(0)
  })
})

describe('stage-aware augment scoring & persisted filter prefs', () => {
  it('applies cross-hero global stage lift when per-hero stage samples are missing', () => {
    const bundle = readSeedBundle()
    const targetAugId = bundle.heroAugments['157'][0][0]
    const guide = buildHeroDetailGuide(bundle, '157')!
    const stat = guide.augments.find((a) => a.augmentId === targetAugId)!
    const stateStage1 = makeLiveState({ currentLevel: 3, pickedAugmentIds: [] })
    const withoutGlobal = scoringBaseline(bundle, stateStage1, '157', targetAugId, guide, stat)

    const withStagesBundle: SeedBundle = {
      ...bundle,
      heroAugmentStages: {
        '22': {
          '1': [[targetAugId, 200, 140]], // 70% WR at stage 1
          '4': [[targetAugId, 200, 80]] // 40% WR at stage 4
        }
      }
    }
    const withGlobal = scoringBaseline(
      withStagesBundle,
      stateStage1,
      '157',
      targetAugId,
      guide,
      stat
    )
    expect(withGlobal.hasStage).toBe(true)
    expect(withGlobal.baseline).toBeGreaterThan(withoutGlobal.baseline)
  })

  it('penalizes scaling/quest augments at Stage 4 and rewards them at Stage 1', () => {
    const bundle = readSeedBundle()
    const excluded = new Set(bundle.excludedAugmentIds ?? [])
    const questAug = Object.values(bundle.augments).find(
      (a) => !excluded.has(a.id) && /心之钢|任务/.test(`${a.name} ${a.desc}`)
    )
    expect(questAug).toBeDefined()
    const guide = buildHeroDetailGuide(bundle, '157')!
    const s1 = makeLiveState({ currentLevel: 3, pickedAugmentIds: [] })
    const s4 = makeLiveState({ currentLevel: 15, pickedAugmentIds: [] })
    const ctx1 = analyzeMatchContext(bundle, s1, '157')
    const ctx4 = analyzeMatchContext(bundle, s4, '157')
    const [eval1] = evaluateSituationalAugments(
      bundle,
      s1,
      '157',
      ctx1.threatRadar,
      [questAug!.id],
      guide,
      ctx1
    )
    const [eval4] = evaluateSituationalAugments(
      bundle,
      s4,
      '157',
      ctx4.threatRadar,
      [questAug!.id],
      guide,
      ctx4
    )
    expect(eval1.adjustmentBuckets?.timing ?? 0).toBeGreaterThan(0)
    expect(eval4.adjustmentBuckets?.timing ?? 0).toBeLessThan(0)
    expect(eval1.rankingScore).toBeGreaterThan(eval4.rankingScore)
  })

  it('classifies early and late stage biases and populates cross-hero empirical stageStats', () => {
    const bundle = readSeedBundle()
    const ahriGuide = buildHeroDetailGuide(bundle, '103')!
    expect(ahriGuide.augments.some((a) => a.stageBias === 'early')).toBe(true)
    expect(ahriGuide.augments.some((a) => a.stageBias === 'late')).toBe(true)

    const targetAugId = ahriGuide.augments[0].augmentId
    const withGlobalStages: SeedBundle = {
      ...bundle,
      heroAugmentStages: {
        '22': {
          '1': [[targetAugId, 120, 84]],
          '4': [[targetAugId, 120, 48]]
        }
      }
    }
    const enrichedGuide = buildHeroDetailGuide(withGlobalStages, '103')!
    const enrichedAug = enrichedGuide.augments.find((a) => a.augmentId === targetAugId)!
    expect(enrichedAug.stageStats?.['1']?.empirical).toBe(true)
    expect(enrichedAug.stageStats?.['4']?.empirical).toBe(true)
    expect(enrichedAug.stageStats!['1']!.winRate).toBeGreaterThan(
      enrichedAug.stageStats!['4']!.winRate
    )
  })

  it('sanitizes minSampleThreshold and defaultItemStatScope in UserPreferences', () => {
    expect(
      sanitizeUserPreferences({
        minSampleThreshold: 10000,
        defaultItemStatScope: 'exclude-augment'
      })
    ).toMatchObject({
      minSampleThreshold: 10000,
      defaultItemStatScope: 'exclude-augment'
    })
    expect(
      sanitizeUserPreferences({
        minSampleThreshold: 30000
      })
    ).toMatchObject({
      minSampleThreshold: 30000
    })
    expect(
      sanitizeUserPreferences({
        minSampleThreshold: 999,
        defaultItemStatScope: 'invalid'
      })
    ).toMatchObject({
      minSampleThreshold: 0,
      defaultItemStatScope: 'all'
    })
  })
})
