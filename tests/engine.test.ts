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
import { readSeedBundle } from './helpers/regressionFixtures'

describe('HexBuddy Spatial HUD & Global Tactical Engine', () => {
  it('evaluates Malphite globally with gold affordability, team tank needs, and fed-boss counter items', () => {
    const bundle = createMockBundle()
    const baseState: GameLiveState = {
      connectionMode: 'live-in-game', modeSupport: verifiedMayhemMode(),
      myHeroId: '54',
      allyHeroIds: ['54', '10', '238', '10'], // 0 other tanks!
      benchHeroIds: [],
      enemyHeroIds: ['238', '36'],
      enemyPlayers: [
        { heroId: '238', kills: 12, deaths: 2, assists: 5, itemIds: [], isFedBoss: true },
        { heroId: '36', kills: 2, deaths: 5, assists: 4, itemIds: ['3084'], isFedBoss: false }
      ],
      currentLevel: 7,
      currentGold: 2900,
      isDead: true,
      isAugmentMilestone: true,
      currentItemIds: [],
      pickedAugmentIds: [],
      candidateAugmentIds: ['1002', '1006'], // 歌利亚巨人 vs 玻璃大炮
      cardSlots: [
        { slotIndex: 0, augmentId: '1002', xRatio: 0.285, yRatio: 0.24 },
        { slotIndex: 1, augmentId: '1006', xRatio: 0.5, yRatio: 0.24 }
      ],
      lastUpdatedAt: Date.now()
    }

    // Open offers provide a plan preview, but cannot issue a purchase until the choice is confirmed.
    const advice = computeLocalTacticalAdvice(bundle, baseState, '54')
    const winner = advice.situationalCandidates.find((c) => c.isRecommendedPick)
    expect(winner?.augmentId).toBe('1002')
    expect(advice.immediateNextItem).toBeNull()
    expect(advice.dynamicBuildPlan[0].itemId).toBe('3084')
    expect(advice.dynamicBuildPlan[0].affordableNow).toBe(false)
    expect(advice.dynamicBuildPlan[0].goldRemaining).toBe(100)
    expect(advice.dynamicBuildPlan.find(row => row.itemId === '3075')).toMatchObject({
      sourceTag: '防秒抗性', goldRemaining: 0, affordableNow: false
    })

    // 2. Once Malphite owns 1 item against 12-kill AD assassin Zed, Randuin's ('3143') triggers as anti-boss counter!
    const midGameAdvice = computeLocalTacticalAdvice(
      bundle,
      { ...baseState, currentItemIds: ['3084'] },
      '54'
    )
    expect(midGameAdvice.dynamicBuildPlan.some((s) => s.itemId === '3075' && s.reason.includes('12 杀') && s.reason.includes('物理爆发'))).toBe(true)
  })

  it('flags hard mechanic conflicts (e.g. Back to Basics sealing R vs Ultimate Awakening)', () => {
    const bundle = createMockBundle()
    const state: GameLiveState = {
      connectionMode: 'live-in-game', modeSupport: verifiedMayhemMode(),
      myHeroId: '10',
      allyHeroIds: ['10'],
      benchHeroIds: [],
      enemyHeroIds: ['36'],
      enemyPlayers: [],
      currentLevel: 7,
      currentGold: 1500,
      isDead: true,
      isAugmentMilestone: true,
      currentItemIds: [],
      pickedAugmentIds: ['1005'], // Already picked Back to Basics (seals R!)
      candidateAugmentIds: ['1007', '1001'], // Ultimate Awakening ('1007') conflicts!
      cardSlots: [],
      lastUpdatedAt: Date.now()
    }
    const advice = computeLocalTacticalAdvice(bundle, state, '10')
    const conflictEval = advice.situationalCandidates.find((c) => c.augmentId === '1007')
    expect(conflictEval?.hasConflict).toBe(true)
    expect(conflictEval?.verdict).toBe('TRAP')
  })

  it('preserves exact LCU bench slot indices for spatial portrait badges and validates the shipped seed', () => {
    const bundle = createMockBundle()
    const bench = computeBenchSuggestions(
      bundle,
      '54',
      ['54'],
      ['36', '10'],
      sanitizeUserPreferences({ favoriteHeroIds: ['10'] })
    )
    expect(bench[0].benchIndex).toBe(0)
    expect(bench[0].heroId).toBe('36')
    expect(bench[1].benchIndex).toBe(1)
    expect(bench[1].heroId).toBe('10')
    expect(bench[1].shortTag).toContain('本命')

    const seedPath = resolve(__dirname, '../resources/seed-data/seed-bundle.json')
    const realBundle = JSON.parse(readFileSync(seedPath, 'utf-8')) as SeedBundle
    expect(Object.keys(realBundle.heroes).length).toBeGreaterThanOrEqual(170)
    expect(smoothWinRate(50, 100, 0.5, 300)).toBe(0.5)
    expect(classifyAugmentVerdict(-0.05, 500, 10).verdict).toBe('TRAP')
    expect(
      matchAugmentsFromOcrText(['珠光护乎'], realBundle.augments, 1).matchedIds.length
    ).toBe(1)
    expect(buildHeroDetailGuide(realBundle, '1')).not.toBeNull()
    expect(buildAugmentReverseDetail(realBundle, '1001')?.bestHeroes.length).toBe(10)
  })

  it('aligns 10-slot ARAM bench & 3-pick cards accurately across 720p, 1080p, 16:10, and 21:9 ultrawide', () => {
    // 1. Verify all 10 ARAM Bench slots never overlap at 1280×720, 1600×900, and 1920×1080
    for (const [w, h] of [
      [1280, 720],
      [1600, 900],
      [1920, 1080]
    ] as const) {
      const slots = Array.from({ length: CLIENT_BENCH_MAX_SLOTS }, (_, i) =>
        computeClientBenchSlotLayout(w, h, i)
      )
      // Slot 0 starts at left-aligned ARAM bench (x ≈ 29.38% of clientW, NOT 50%!)
      expect(slots[0].centerX / w).toBeCloseTo(564 / 1920, 3)
      for (let i = 0; i < slots.length - 1; i++) {
        const rightEdge = slots[i].centerX + slots[i].badgeWidth / 2
        const nextLeftEdge = slots[i + 1].centerX - slots[i + 1].badgeWidth / 2
        expect(rightEdge).toBeLessThanOrEqual(nextLeftEdge)
      }
    }

    // 2. Verify RCLIENT 16:9 inscribing when fallback runs on 3440×1440 (21:9)
    const inscribed = resolveClientEffectiveRect(3440, 1440)
    expect(inscribed.width).toBe(2560)
    expect(inscribed.x).toBe(440)

    // 3. Verify In-Game 3-Pick cards scale by H around W/2 across 16:9, 16:10, and 21:9
    const boxes1080 = computeGameAugmentCardBoxes(1920, 1080)
    expect(boxes1080[0].centerXRatio).toBeCloseTo(0.3078, 3)
    expect(boxes1080[1].centerXRatio).toBeCloseTo(0.5, 3)
    expect(boxes1080[2].centerXRatio).toBeCloseTo(0.6922, 3)

    const boxes1610 = computeGameAugmentCardBoxes(2560, 1600)
    expect(boxes1610[0].centerXRatio).toBeCloseTo((1280 - 0.3417 * 1600) / 2560, 3)

    const boxes219 = computeGameAugmentCardBoxes(3440, 1440)
    expect(boxes219[0].centerX).toBeCloseTo(1720 - 0.3417 * 1440, 1) // ~1228px (35.7%, NOT 28.5% = 980px!)
    expect(boxes219[2].centerX).toBeCloseTo(1720 + 0.3417 * 1440, 1) // ~2212px (64.3%)

    // 4. Verify OCR narrow title crop NEVER overlaps top or bottom HUD badges (0% self-reading)
    const ocrCrop = computeOcrTitleStripCropRect(2560, 1440)
    expect(boxes219[0].badgeTopModeBottomY).toBeLessThan(ocrCrop.y - 120)
    expect(boxes219[0].badgeBottomModeTopY).toBeGreaterThan(ocrCrop.y + ocrCrop.height + 120)

    // 5. Verify cursor column tracking on 3440×1440 (21:9) accurately resolves x=1380 (rx=0.401) as Slot 0!
    expect(resolveHoveredAugmentSlot(1380, 700, 3440, 1440)).toBe(0)
    expect(resolveHoveredAugmentSlot(1720, 700, 3440, 1440)).toBe(1)
    expect(resolveHoveredAugmentSlot(2150, 700, 3440, 1440)).toBe(2)
  })

  it('compares semver versions and selects matching Setup vs Portable Windows assets', () => {
    expect(compareSemver('v0.3.1', '0.3.0')).toBe(1)
    expect(compareSemver('0.3.0', 'v0.3.0')).toBe(0)
    expect(compareSemver('0.2.9', '0.3.0')).toBe(-1)
    expect(compareSemver('v1.0.0', '0.9.9')).toBe(1)

    const assets = [
      {
        name: 'HexBuddy-Portable-0.3.1.exe',
        size: 91000000,
        digest: 'sha256:aaa',
        browser_download_url: 'https://example.com/portable.exe'
      },
      {
        name: 'HexBuddy-Setup-0.3.1.exe',
        size: 104000000,
        digest: 'sha256:bbb',
        browser_download_url: 'https://example.com/setup.exe'
      }
    ]
    expect(selectMatchingReleaseAsset(assets, false)?.name).toBe('HexBuddy-Setup-0.3.1.exe')
    expect(selectMatchingReleaseAsset(assets, true)?.name).toBe('HexBuddy-Portable-0.3.1.exe')
  })

  it('builds desensitized diagnostic summary with elevation & OCR status', async () => {
    logDiag('TEST', 'Simulated diagnostic check ok')
    const summary = await buildDiagnosticSummary({
      isSelfElevated: false,
      leagueElevatedMismatch: true,
      connectionMode: 'live-in-game',
      trackedWindowSummary: 'game 2560x1440 @(0,0)',
      ocrEngineSummary: 'Windows原生WinRT优先(0MB常驻)',
      datasetSummary: `${readSeedBundle().meta.patch} (常规 · bundled)`
    })
    expect(summary.leagueElevatedMismatch).toBe(true)
    expect(summary.formattedReport).toContain('2560x1440')
    expect(summary.formattedReport).toContain('Simulated diagnostic check ok')
  })

  it('sanitizes legacy preferences, clamps scales, and backs up shortcut settings', () => {
    const migrated = sanitizeUserPreferences({
      favoriteHeroIds: ['10', '10', '  54 '],
      preferredRoles: ['mage', 'invalid_role', 'mage'],
      hudScale: 9.9,
      hudOffsetX: -25,
      hudOffsetY: 12.4,
      overlayOpacity: 'unknown'
    })
    expect(migrated.schemaVersion).toBe(CURRENT_CONFIG_SCHEMA_VERSION)
    expect(migrated.favoriteHeroIds).toEqual(['10', '54'])
    expect(migrated).not.toHaveProperty('preferredRoles')
    expect(migrated.hudScale).toBe(1.3)
    expect(migrated.hudOffsetX).toBe(-8)
    expect(migrated.hudOffsetY).toBe(8)
    expect(migrated.overlayOpacity).toBe('solid')
    expect(migrated.enableBenchBadges).toBe(true)

    const settings = sanitizeAppSettings({ shortcutOverlay: 'Ctrl+H' })
    const exported = buildConfigBackupJson(migrated, settings)
    const restored = parseConfigBackupJson(exported)
    expect(restored.settings.shortcutOverlay).toBe('Ctrl+H')
    expect(restored.prefs.favoriteHeroIds).toEqual(['10', '54'])
  })

  it('extracts Chinese CHANGELOG sections and parses structured release notes cards', () => {
    const changelogMd = readFileSync(resolve(__dirname, '../CHANGELOG.md'), 'utf-8')
    const v032Body = extractChangelogSection(changelogMd, 'v0.3.2')
    expect(v032Body).toContain('WeGame 管理员权限对等检测')
    expect(v032Body).not.toContain('v0.3.1')

    const v040Body = extractChangelogSection(changelogMd, 'v0.4.0')
    expect(v040Body).toContain('独立设置中心')

    const parsed = parseReleaseNotesMarkdown(v032Body)
    expect(parsed.summaryLine).toContain('版本核心')
    expect(parsed.sections.some((s) => s.tone === 'added')).toBe(true)
    expect(parsed.sections.some((s) => s.tone === 'improved')).toBe(true)
    expect(parsed.sections.some((s) => s.tone === 'fixed')).toBe(true)
  })

  it('normalizes fractional DPI bounds safely, rejects degenerate rects, and hit-tests HUD interactive rects', () => {
    expect(
      normalizeIntegerBounds({ x: 10.6, y: 20.4, width: 1066.6667, height: 600.25 })
    ).toEqual({ x: 11, y: 20, width: 1067, height: 600 })
    expect(normalizeIntegerBounds({ x: 0, y: 0, width: 100, height: 100 })).toBeNull()
    expect(normalizeIntegerBounds({ x: Number.NaN, y: 0, width: 1280, height: 720 })).toBeNull()

    const hudRects = [
      { x: 760, y: 8, width: 400, height: 34 },
      { x: 600, y: 50, width: 720, height: 180 }
    ]
    expect(isPointInsideInteractiveRects(960, 20, hudRects)).toBe(true) // inside top pill
    expect(isPointInsideInteractiveRects(800, 120, hudRects)).toBe(true) // inside expanded fountain drawer
    expect(isPointInsideInteractiveRects(400, 20, hudRects)).toBe(false) // transparent margin next to top pill -> click-through!
    expect(isPointInsideInteractiveRects(960, 500, hudRects)).toBe(false) // center gameplay area -> click-through!
  })
})
