import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { verifiedMayhemMode } from './helpers/regressionFixtures'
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
import { normalizeIntegerBounds } from '../src/main/window/windowManager'
import { isPointInsideInteractiveRects } from '../src/main/window/hudInteraction'
import { buildDiagnosticSummary, logDiag } from '../src/main/logger/diagLogger'
import { compareSemver, selectMatchingReleaseAsset } from '../src/main/updater/updateService'
import {
  buildConfigBackupJson,
  CURRENT_CONFIG_SCHEMA_VERSION,
  parseConfigBackupJson,
  sanitizeAppSettings,
  sanitizeUserPreferences
} from '../src/shared/configSchema'
import { extractChangelogSection, parseReleaseNotesMarkdown } from '../src/shared/changelogParser'
import type { AugmentMeta, GameLiveState, SeedBundle } from '../src/shared/types'

import { createMockBundle } from './helpers/engineFixtures'

describe('HexBuddy Spatial HUD & Global Tactical Engine', () => {
  it('adapts steady-mode recommendations globally to purchased AP items, enemy dive/tanks, and post-swap bench comp', () => {
    const bundle = createMockBundle()
    // AP Malphite already bought Malignance ('3118') -> steady mode recognizes AP build trajectory & recommends AP follow-up ('4645') and favors burn/haste over tank!
    const apMalphiteState: GameLiveState = {
      connectionMode: 'live-in-game',
      modeSupport: verifiedMayhemMode(),
      myHeroId: '54',
      allyHeroIds: ['54', '36', '10', '238'],
      benchHeroIds: [],
      enemyHeroIds: ['36', '36', '238'],
      enemyPlayers: [
        { heroId: '36', kills: 4, deaths: 2, assists: 5, itemIds: ['3084'], isFedBoss: false },
        { heroId: '36', kills: 3, deaths: 3, assists: 4, itemIds: ['2502'], isFedBoss: false },
        { heroId: '238', kills: 9, deaths: 2, assists: 1, itemIds: [], isFedBoss: true }
      ],
      currentLevel: 11,
      currentGold: 3300,
      isDead: true,
      isAugmentMilestone: true,
      currentItemIds: ['3118'],
      pickedAugmentIds: ['1003'],
      candidateAugmentIds: ['1003', '1006'], // 炼狱导管 vs 玻璃大炮 against tanks + fed assassin
      cardSlots: [],
      lastUpdatedAt: Date.now()
    }

    bundle.heroItems['54'] = [['4645', 2000, 1100]] // Observed hero pool, never a universal AP template.
    const steadyAdvice = computeLocalTacticalAdvice(bundle, apMalphiteState, '54')
    expect(steadyAdvice.dynamicBuildPlan[0]).toMatchObject({ itemId: '3118', owned: true })
    expect(steadyAdvice.dynamicBuildPlan.find((row) => !row.owned)?.itemId).toBe('4645')
    expect(steadyAdvice.dynamicBuildPlan.filter((row) => !row.owned).length).toBeLessThanOrEqual(4)
    const winner = steadyAdvice.situationalCandidates.find((c) => c.isRecommendedPick)
    expect(winner?.augmentId).toBe('1003')
    const fragile = steadyAdvice.situationalCandidates.find((c) => c.augmentId === '1006')
    expect(fragile?.ruleAdjustment).toBeLessThan(0)

    // Post-swap bench check: when Malphite ('54') is the team's SOLE tank, swapping to non-tank warns "换后无前排"
    const benchWhenSoleTank = computeBenchSuggestions(
      bundle,
      '54',
      ['54', '10', '238', '10', '238'],
      ['10', '36']
    )
    expect(benchWhenSoleTank[0].reason).toContain('换后无前排')
    expect(benchWhenSoleTank[1].reason).toContain('换后补前排')
  })

  it('matches the shipped offline augment icon fingerprints under rarity tint & micro-shift and fuses with OCR', () => {
    const fpPath = resolve(__dirname, '../resources/seed-data/augment-icon-fingerprints.json')
    const fpFile = JSON.parse(readFileSync(fpPath, 'utf-8')) as SerializedIconFingerprintMap
    const seedPath = resolve(__dirname, '../resources/seed-data/seed-bundle.json')
    const realBundle = JSON.parse(readFileSync(seedPath, 'utf-8')) as SeedBundle

    const templates = Object.entries(fpFile.entries)
      .map(([id, b64]) =>
        compileIconTemplate(id, decodeFingerprintBytesBase64(b64), realBundle.augments[id]?.rarity)
      )
      .filter((t): t is NonNullable<typeof t> => t !== null)
    expect(templates.length).toBeGreaterThanOrEqual(230)

    // Render 3 real augment icons onto a simulated 1920x1080 card band with different tints (Gold/Prismatic/Silver) & slight pixel jitter
    const gameW = 1920
    const gameH = 1080
    const band = computeOcrCardBandCropRect(gameW, gameH)
    const boxes = computeGameAugmentCardBoxes(gameW, gameH)
    // Verify card band encloses all 3 icon rects & title bands without touching HUD badges
    expect(band.y).toBeLessThanOrEqual(boxes[0].iconRect.y)
    expect(band.y + band.height).toBeGreaterThanOrEqual(
      boxes[0].titleBand.y + boxes[0].titleBand.height
    )
    expect(boxes[0].badgeTopModeBottomY).toBeLessThan(band.y)

    const bgra = new Uint8Array(band.width * band.height * 4)
    // Fill dark textured card background
    for (let y = 0; y < band.height; y++) {
      for (let x = 0; x < band.width; x++) {
        const i = (y * band.width + x) * 4
        bgra[i] = 28 + ((x + y) % 9)
        bgra[i + 1] = 22 + (y % 7)
        bgra[i + 2] = 18 + (x % 5)
        bgra[i + 3] = 255
      }
    }

    const targets: Array<{
      slot: 0 | 1 | 2
      id: string
      tint: [number, number, number]
      dx: number
      dy: number
    }> = [
      { slot: 0, id: '1001', tint: [0.95, 0.78, 0.42], dx: 2, dy: -2 }, // Gold tint
      { slot: 1, id: '1004', tint: [0.85, 0.65, 1.0], dx: -2, dy: 2 }, // Prismatic tint
      { slot: 2, id: '1005', tint: [0.82, 0.88, 0.96], dx: 1, dy: 1 } // Silver tint
    ]

    for (const t of targets) {
      const fpBytes = decodeFingerprintBytesBase64(fpFile.entries[t.id])
      const rect = boxes[t.slot].iconRect
      const localX = rect.x - band.x + t.dx
      const localY = rect.y - band.y + t.dy
      for (let py = 0; py < rect.height; py++) {
        const gy = Math.min(ICON_FP_SIZE - 1, Math.floor((py / rect.height) * ICON_FP_SIZE))
        for (let px = 0; px < rect.width; px++) {
          const gx = Math.min(ICON_FP_SIZE - 1, Math.floor((px / rect.width) * ICON_FP_SIZE))
          const val = fpBytes[gy * ICON_FP_SIZE + gx]
          const dstX = localX + px
          const dstY = localY + py
          if (dstX < 0 || dstY < 0 || dstX >= band.width || dstY >= band.height) continue
          const idx = (dstY * band.width + dstX) * 4
          const alpha = val / 255
          // BGRA order
          bgra[idx] = Math.min(255, Math.round(bgra[idx] * (1 - alpha) + 255 * t.tint[2] * alpha))
          bgra[idx + 1] = Math.min(
            255,
            Math.round(bgra[idx + 1] * (1 - alpha) + 255 * t.tint[1] * alpha)
          )
          bgra[idx + 2] = Math.min(
            255,
            Math.round(bgra[idx + 2] * (1 - alpha) + 255 * t.tint[0] * alpha)
          )
        }
      }
    }

    const start = Date.now()
    for (const t of targets) {
      const rect = boxes[t.slot].iconRect
      const hit = matchIconSlotFromBuffer(
        bgra,
        band.width,
        band.height,
        { x: rect.x - band.x, y: rect.y - band.y, width: rect.width, height: rect.height },
        templates,
        true
      )
      expect(hit?.augmentId).toBe(t.id)
      expect(hit?.confident).toBe(true)
    }
    expect(Date.now() - start).toBeLessThan(400)

    // Verify dual-channel fusion prioritizes OCR title over conflicting icon and drops non-confident icon noise
    const fused = mergeIconAndOcrPasses(
      {
        slotMatches: new Map([
          [0, { augmentId: '9999', score: 0.79, margin: 0.14, confident: true }], // icon guessed wrong card '9999' under hover glow
          [1, { augmentId: '1008', score: 0.65, margin: 0.04, confident: false }], // weak non-confident icon noise -> dropped!
          [2, { augmentId: '1006', score: 0.88, margin: 0.25, confident: true }]
        ]),
        totalSlots: 3,
        confidentCount: 2,
        matchedIds: ['9999', '1008', '1006'],
        avgScore: 0.77,
        bestScore: 0.88,
        hasCardEvidence: true,
        elapsedMs: 3
      },
      {
        matchedIds: ['1001', '1004'],
        slotMap: new Map([
          [0, '1001'], // exact OCR title beats icon guess '9999'
          [1, '1004']
        ]),
        totalSlots: 3,
        rawLines: ['泰坦的坚决', '回归基本功'],
        avgConf: 0.92
      }
    )
    expect(fused.matchedIds).toEqual(['1001', '1004', '1006'])
    expect(fused.slotMap.get(0)).toBe('1001')
    expect(fused.slotMap.get(1)).toBe('1004')

    // Non-confident icon-only noise produces 0 cards (no mid-combat false-positive popups!)
    const noiseOnly = mergeIconAndOcrPasses(
      {
        slotMatches: new Map([
          [0, { augmentId: '1001', score: 0.66, margin: 0.05, confident: false }],
          [1, { augmentId: '1004', score: 0.64, margin: 0.03, confident: false }]
        ]),
        totalSlots: 3,
        confidentCount: 0,
        matchedIds: ['1001', '1004'],
        avgScore: 0.65,
        bestScore: 0.66,
        hasCardEvidence: false,
        elapsedMs: 3
      },
      null
    )
    expect(noiseOnly.matchedIds).toEqual([])
  })

  it('detects golden augment combos, melee/scope conflicts, sample confidence, and stat anvil focus', () => {
    const seedPath = resolve(__dirname, '../resources/seed-data/seed-bundle.json')
    const realBundle = JSON.parse(readFileSync(seedPath, 'utf-8')) as SeedBundle

    // 1. Already picked 炼狱导管 (1045), offered 尤里卡 (1030) vs 大力 (1007) -> triggers golden combo 炼狱无限火链!
    const comboState: GameLiveState = {
      connectionMode: 'live-in-game',
      modeSupport: verifiedMayhemMode(),
      myHeroId: '1', // Annie (AP)
      allyHeroIds: ['1', '54', '10', '238', '36'],
      benchHeroIds: [],
      enemyHeroIds: ['36', '54', '238'],
      enemyPlayers: [
        { heroId: '36', kills: 3, deaths: 2, assists: 4, itemIds: ['3065'], isFedBoss: false },
        { heroId: '54', kills: 2, deaths: 3, assists: 6, itemIds: ['2504'], isFedBoss: false },
        { heroId: '238', kills: 4, deaths: 3, assists: 2, itemIds: [], isFedBoss: false }
      ],
      currentLevel: 7,
      currentGold: 2200,
      isDead: true,
      isAugmentMilestone: true,
      currentItemIds: ['6653'],
      pickedAugmentIds: ['1045'], // 炼狱导管
      candidateAugmentIds: ['1030', '1007'], // 尤里卡 vs 大力
      cardSlots: [],
      lastUpdatedAt: Date.now()
    }

    const advice = computeLocalTacticalAdvice(realBundle, comboState, '1')
    const eureka = advice.situationalCandidates.find((c) => c.augmentId === '1030')
    expect(eureka?.comboName).toBe('炼狱无限火链')
    expect(eureka?.isRecommendedPick).toBe(true)
    expect(eureka?.statistics?.lowSample).toBeDefined()
    expect(eureka?.statistics?.games).toBeGreaterThan(0)
    // Enemy stacked 2 MR items ('3065', '2504') -> AP Stat Anvil prioritizes 法术穿透!
    expect(advice.anvilFocus?.primary).toContain('法术穿透')

    // 2. Hard conflict: 物理转魔法 (1205) vs 魔法转物理 (1206); while 亮出你的剑 (1134) + 最万用的瞄准镜 (1115) is NOT a hard conflict.
    const conflictAdvice = computeLocalTacticalAdvice(
      realBundle,
      {
        ...comboState,
        pickedAugmentIds: ['1205'],
        candidateAugmentIds: ['1206', '1030']
      },
      '10'
    )
    const inverse = conflictAdvice.situationalCandidates.find((c) => c.augmentId === '1206')
    expect(inverse?.hasConflict).toBe(true)
    expect(inverse?.verdict).toBe('TRAP')

    const swordScopeAdvice = computeLocalTacticalAdvice(
      realBundle,
      {
        ...comboState,
        pickedAugmentIds: ['1134'],
        candidateAugmentIds: ['1115', '1030']
      },
      '10'
    )
    const scope = swordScopeAdvice.situationalCandidates.find((c) => c.augmentId === '1115')
    expect(scope?.hasConflict).toBe(false)

    // 3. Retired user preferences are stripped before reaching the runtime.
    expect(sanitizeUserPreferences({ excludeHudFromCapture: true })).not.toHaveProperty(
      'excludeHudFromCapture'
    )
  })
})
