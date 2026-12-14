import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeGameState, readSeedBundle, verifiedMayhemMode } from './helpers/regressionFixtures'
import {
  buildResolutionAwareCardSlots,
  CLIENT_BENCH_MAX_SLOTS,
  computeClientBenchSlotLayout,
  computeGameAugmentCardBoxes,
  computeGameAugmentCardBoxesForCount,
  computeOcrCardBandCropRect,
  computeOcrTitleStripCropRect,
  fitAugmentColumnsToLayout,
  GAME_CARD_STEP_BY_H,
  resolveClientEffectiveRect,
  resolveHoveredAugmentSlot
} from '../src/shared/layoutGeometry'
import {
  compileIconTemplate,
  decodeFingerprintBytesBase64,
  ICON_FP_SIZE,
  matchIconSlotFromBuffer,
  type SerializedIconFingerprintMap
} from '../src/shared/iconMatcher'
import { mergeIconAndOcrPasses } from '../src/main/ocr/iconFusionPass'
import { hasVisualFrameChanged } from '../src/main/ocr/tesseractOcrAdapter'
import { matchWordsAdaptiveColumns } from '../src/main/ocr/winrtOcrAdapter'
import { matchAugmentsFromOcrText, toPinyinIndex } from '../src/shared/pinyin'
import {
  buildAugmentReverseDetail,
  buildHeroDetailGuide,
  classifyAugmentVerdict,
  computeBenchSuggestions,
  smoothWinRate
} from '../src/main/data/synergyEngine'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { summarizeMatchHistoryRecords } from '../src/main/data/matchHistoryStore'
import { normalizeIntegerBounds } from '../src/main/window/windowManager'
import { isPointInsideInteractiveRects } from '../src/main/window/hudInteraction'
import { buildDiagnosticSummary, logDiag } from '../src/main/logger/diagLogger'
import {
  compareSemver,
  selectMatchingReleaseAsset
} from '../src/main/updater/updateService'
import {
  buildConfigBackupJson,
  CURRENT_CONFIG_SCHEMA_VERSION,
  parseConfigBackupJson,
  sanitizeAppSettings,
  sanitizeUserPreferences
} from '../src/shared/configSchema'
import {
  extractChangelogSection,
  parseReleaseNotesMarkdown
} from '../src/shared/changelogParser'
import type { AugmentMeta, GameLiveState, SeedBundle } from '../src/shared/types'

import { createMockBundle } from './helpers/engineFixtures'

describe('HexBuddy Spatial HUD & Global Tactical Engine', () => {

  it('aggregates local match history top heroes/augments with W/L stats and flags suspected exclusive fullscreen in diagnostics', async () => {
    const summary = summarizeMatchHistoryRecords([
      {
        id: '1',
        endedAt: '2026-11-28T10:00:00Z',
        durationSec: 840,
        heroId: '1',
        playstyleMode: 'steady',
        finalLevel: 15,
        pickedAugmentIds: ['1045', '1030'],
        finalItemIds: ['6653', '2503'],
        kills: 14,
        deaths: 5,
        assists: 19,
        result: 'win'
      },
      {
        id: '2',
        endedAt: '2026-11-28T10:30:00Z',
        durationSec: 720,
        heroId: '1',
        playstyleMode: 'yolo',
        finalLevel: 14,
        pickedAugmentIds: ['1045', '1048'],
        finalItemIds: ['3118'],
        kills: 8,
        deaths: 9,
        assists: 11,
        result: 'loss'
      },
      {
        id: '3',
        endedAt: '2026-11-28T11:00:00Z',
        durationSec: 650,
        heroId: '54',
        playstyleMode: 'team',
        finalLevel: 12,
        pickedAugmentIds: ['1041'],
        finalItemIds: ['3084']
      }
    ])

    expect(summary.totalMatches).toBe(3)
    expect(summary.wins).toBe(1)
    expect(summary.losses).toBe(1)
    expect(summary.decidedMatches).toBe(2)
    expect(summary.topHeroes[0]).toEqual({ heroId: '1', count: 2, wins: 1, decided: 2 })
    expect(summary.topAugments[0]).toEqual({ augmentId: '1045', count: 2, wins: 1, decided: 2 })

    const diag = await buildDiagnosticSummary({
      isSelfElevated: false,
      leagueElevatedMismatch: false,
      exclusiveFullscreenSuspected: true,
      localMatchesRecorded: 3,
      connectionMode: 'live-in-game',
      trackedWindowSummary: 'game 1920x1080 @(0,0)',
      ocrEngineSummary: `GDI局部抓屏 + 图标指纹(${Object.keys(readSeedBundle().augments).length}张)`,
      winrtOcrBackend: 'native-helper',
      datasetSummary: readSeedBundle().meta.patch
    })
    expect(diag.exclusiveFullscreenSuspected).toBe(true)
    expect(diag.localMatchesRecorded).toBe(3)
    expect(diag.winrtOcrBackend).toBe('native-helper')
    expect(diag.formattedReport).toContain('WinRT后端: native-helper')
    expect(diag.formattedReport).toContain('疑似独占全屏')
  })

  it('supports 4-pick Hextech augment offers (geometry, adaptive 4-col OCR, hover tracking, and 4-card scoring)', () => {
    const seedPath = resolve(__dirname, '../resources/seed-data/seed-bundle.json')
    const realBundle = JSON.parse(readFileSync(seedPath, 'utf-8')) as SeedBundle

    // 1. Verify 4-card boxes never overlap horizontally on 1080p and 21:9, and are enclosed inside the widened OCR band
    for (const [w, h] of [
      [1920, 1080],
      [3440, 1440]
    ] as const) {
      const boxes4 = computeGameAugmentCardBoxesForCount(w, h, 4)
      expect(boxes4.length).toBe(4)
      const band = computeOcrCardBandCropRect(w, h)
      expect(band.x).toBeLessThanOrEqual(boxes4[0].titleBand.x)
      expect(band.x + band.width).toBeGreaterThanOrEqual(
        boxes4[3].titleBand.x + boxes4[3].titleBand.width
      )
      for (let i = 0; i < 3; i++) {
        const rightEdge = boxes4[i].centerX + boxes4[i].badgeWidth / 2
        const nextLeft = boxes4[i + 1].centerX - boxes4[i + 1].badgeWidth / 2
        expect(rightEdge).toBeLessThan(nextLeft)
      }
      expect(resolveHoveredAugmentSlot(boxes4[3].centerX, h * 0.5, w, h, 4)).toBe(3)
    }

    // 2. Real half-card shift test: even if only 3 out of 4 cards are detected at [-1.5, -0.5, +1.5]*spacing,
    // fitAugmentColumnsToLayout distinguishes 4-pick and maps them to slots [0, 1, 3]!
    const spacing1080 = GAME_CARD_STEP_BY_H * 1080
    const partial4 = fitAugmentColumnsToLayout(
      [960 - 1.5 * spacing1080, 960 - 0.5 * spacing1080, 960 + 1.5 * spacing1080],
      1920,
      1080
    )
    expect(partial4.totalSlots).toBe(4)
    expect(partial4.slotIndices).toEqual([0, 1, 3])

    // 3. Adaptive OCR column matcher with real 1080p strip coordinates detects all 4 cards accurately
    const titleStrip = computeOcrTitleStripCropRect(1920, 1080)
    const boxes4_1080 = computeGameAugmentCardBoxesForCount(1920, 1080, 4)
    const ocr4 = matchWordsAdaptiveColumns(
      [
        { t: '珠光护手', x0: boxes4_1080[0].centerX - titleStrip.x - 60, x1: boxes4_1080[0].centerX - titleStrip.x + 60 },
        { t: '炼狱导管', x0: boxes4_1080[1].centerX - titleStrip.x - 60, x1: boxes4_1080[1].centerX - titleStrip.x + 60 },
        { t: '尤里卡', x0: boxes4_1080[2].centerX - titleStrip.x - 50, x1: boxes4_1080[2].centerX - titleStrip.x + 50 },
        { t: '歌利亚巨人', x0: boxes4_1080[3].centerX - titleStrip.x - 70, x1: boxes4_1080[3].centerX - titleStrip.x + 70 }
      ],
      titleStrip.width,
      ['珠光护手 炼狱导管 尤里卡 歌利亚巨人'],
      realBundle.augments,
      { stripOriginX: titleStrip.x, stripScale: 1, gameW: 1920, gameH: 1080 }
    )
    expect(ocr4.totalSlots).toBe(4)
    expect(ocr4.matchedIds.length).toBe(4)
    expect(ocr4.slotMap.get(3)).toBe('1041')

    // 4. Single-card reroll frame change gate catches local pixel jump (>24) even when whole-strip mean barely moves
    const prevSig = new Uint8Array(144).fill(50)
    const rerollSig = new Uint8Array(prevSig)
    rerollSig[12] = 90 // single cell jumped +40, mean delta is only 40/144 = 0.28!
    expect(hasVisualFrameChanged(prevSig, rerollSig)).toBe(true)
    expect(hasVisualFrameChanged(prevSig, new Uint8Array(prevSig))).toBe(false)

    // 3. 4-card candidate slots & 5+ picked augments (e.g. Transmute Chaos / bonus round) evaluate cleanly
    const slots4 = buildResolutionAwareCardSlots(ocr4.matchedIds, 1920, 1080)
    expect(slots4.length).toBe(4)
    expect(slots4[3].slotIndex).toBe(3)
    expect(slots4[3].totalSlots).toBe(4)

    const advice4 = computeLocalTacticalAdvice(
      realBundle,
      {
        connectionMode: 'live-in-game', modeSupport: verifiedMayhemMode(),
        myHeroId: '1',
        allyHeroIds: ['1', '54', '10', '238', '36'],
        benchHeroIds: [],
        enemyHeroIds: ['36', '54', '238'],
        enemyPlayers: [],
        currentLevel: 15,
        currentGold: 3000,
        isDead: true,
        isAugmentMilestone: true,
        currentItemIds: ['6653'],
        pickedAugmentIds: ['1045', '1007', '1037', '1060', '1068'], // 5 already picked!
        candidateAugmentIds: ocr4.matchedIds,
        cardSlots: slots4,
        lastUpdatedAt: Date.now()
      },
      '1'
    )
    expect(advice4.situationalCandidates.length).toBe(4)
    expect(advice4.situationalCandidates.filter((c) => c.isRecommendedPick).length).toBe(1)
  })

  it('computes same-rarity heuristic reroll advice, extended threat radar, and recommended spells', () => {
    const seedPath = resolve(__dirname, '../resources/seed-data/seed-bundle.json')
    const realBundle = JSON.parse(readFileSync(seedPath, 'utf-8')) as SeedBundle
    const guide = buildHeroDetailGuide(realBundle, '1')!
    const prismaticStats = guide.augments
      .filter((a) => realBundle.augments[a.augmentId]?.rarity === 'prismatic' && a.games >= 1000)
      .sort((a, b) => a.smoothedWinRate - b.smoothedWinRate)

    // A low baseline alone cannot discard a high mechanism signal. Isolate an ordinary weak offer.
    const evaluated = computeLocalTacticalAdvice(realBundle, makeGameState({ myHeroId: '1', currentLevel: 7,
      candidateAugmentIds: prismaticStats.map(row => row.augmentId) }), '1').situationalCandidates
    const highSignals = new Set(evaluated.filter(row => row.funSignal?.level === 'high').map(row => row.augmentId))
    const weakOfferIds = prismaticStats.filter(row => !highSignals.has(row.augmentId)).slice(0, 3).map(row => row.augmentId)
    const weakAdvice = computeLocalTacticalAdvice(
      realBundle,
      {
        connectionMode: 'live-in-game', modeSupport: verifiedMayhemMode(),
        myHeroId: '1',
        allyHeroIds: ['1', '54', '10', '238', '36'],
        benchHeroIds: [],
        enemyHeroIds: ['101', '115', '36', '40', '43'], // 2 poke + 2 shield + 1 heavy heal/tank
        enemyPlayers: [
          { heroId: '36', kills: 6, deaths: 1, assists: 5, itemIds: ['3065', '2504'], isFedBoss: true }
        ],
        currentLevel: 7,
        currentGold: 2400,
        isDead: true,
        isAugmentMilestone: true,
        currentItemIds: [],
        pickedAugmentIds: [],
        candidateAugmentIds: weakOfferIds,
        cardSlots: buildResolutionAwareCardSlots(weakOfferIds, 1920, 1080),
        lastUpdatedAt: Date.now()
      },
      '1'
    )
    expect(weakAdvice.rerollAdvice?.shouldReroll).toBe(true)
    expect(weakAdvice.rerollAdvice?.higherScoreReferenceCount).toBeGreaterThanOrEqual(4)
    expect(weakAdvice.rerollAdvice?.summary).toContain('建议刷新')
    expect(weakAdvice.recommendedSpells).toBeTruthy()
    expect(weakAdvice.threatRadar.enemyPokeThreat).toBeGreaterThanOrEqual(2)
    expect(weakAdvice.threatRadar.enemyShieldThreat).toBeGreaterThanOrEqual(2)
    expect(weakAdvice.threatRadar.allyTankCount).toBeGreaterThanOrEqual(1)

    // Strong offer: include top prismatic card -> should advise keeping, not rerolling!
    const topCardId = prismaticStats[prismaticStats.length - 1].augmentId
    const strongOfferIds = [topCardId, weakOfferIds[0], weakOfferIds[1]]
    const strongAdvice = computeLocalTacticalAdvice(
      realBundle,
      {
        connectionMode: 'live-in-game', modeSupport: verifiedMayhemMode(),
        myHeroId: '1',
        allyHeroIds: ['1'],
        benchHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 7,
        currentGold: 2400,
        isDead: true,
        isAugmentMilestone: true,
        currentItemIds: [],
        pickedAugmentIds: [],
        candidateAugmentIds: strongOfferIds,
        cardSlots: buildResolutionAwareCardSlots(strongOfferIds, 1920, 1080),
        lastUpdatedAt: Date.now()
      },
      '1'
    )
    expect(strongAdvice.rerollAdvice?.shouldReroll).toBe(false)
    const bestEval = strongAdvice.situationalCandidates.find((c) => c.augmentId === topCardId)
    expect(bestEval?.rerollAction).toBe('keep')
  })
})
