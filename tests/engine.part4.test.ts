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

describe('HexBuddy Spatial HUD & Global Tactical Engine', () => {

  it('supports in-game archetype quick-switch overrides and personal augment wishlist/blacklist markers', () => {
    const seedPath = resolve(__dirname, '../resources/seed-data/seed-bundle.json')
    const realBundle = JSON.parse(readFileSync(seedPath, 'utf-8')) as SeedBundle
    const guide = buildHeroDetailGuide(realBundle, '1')!
    const targetArch = guide.archetypes[0]
    expect(targetArch).toBeDefined()

    // 1. Sanitizer enforces mutual exclusion between favoriteAugmentIds and blacklistedAugmentIds
    const cleanPrefs = sanitizeUserPreferences({
      favoriteAugmentIds: ['1045', ' 1045 ', '1030'],
      blacklistedAugmentIds: ['1045', '1007'] // '1045' already in favorites -> stripped from blacklist
    })
    expect(cleanPrefs.favoriteAugmentIds).toEqual(['1045', '1030'])
    expect(cleanPrefs.blacklistedAugmentIds).toEqual(['1007'])

    // 2. Selecting different archetypes actually changes the dynamicBuildPlan items!
    const coreAugId = targetArch.coreAugmentIds[0]
    const baseArchState: GameLiveState = {
      connectionMode: 'live-in-game', modeSupport: verifiedMayhemMode(),
      selectedArchetypeId: targetArch.id,
      myHeroId: '1',
      allyHeroIds: ['1'],
      benchHeroIds: [],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 7,
      currentGold: 3000,
      isDead: true,
      isAugmentMilestone: true,
      currentItemIds: [],
      pickedAugmentIds: [],
      candidateAugmentIds: [coreAugId, '1030', '1007'].filter((v, i, a) => a.indexOf(v) === i),
      cardSlots: [],
      lastUpdatedAt: Date.now()
    }
    const advice = computeLocalTacticalAdvice(realBundle, baseArchState, '1', cleanPrefs)
    expect(advice.activeArchetypeId).toBe(targetArch.id)
    expect(advice.availableArchetypes?.length).toBeGreaterThanOrEqual(2)
    expect(advice.dynamicBuildPlan.some((s) => s.sourceTag === '流派定制')).toBe(true)

    const secondArch = guide.archetypes[1]
    const advice2 = computeLocalTacticalAdvice(
      realBundle,
      { ...baseArchState, selectedArchetypeId: secondArch.id },
      '1',
      cleanPrefs
    )
    expect(advice.dynamicBuildPlan.slice(0, 3).map((s) => s.itemId)).not.toEqual(
      advice2.dynamicBuildPlan.slice(0, 3).map((s) => s.itemId)
    )

    const favEval = advice.situationalCandidates.find((c) => c.augmentId === '1030')
    expect(favEval?.userPreference).toBe('favorite')
    expect(favEval?.rerollAction).toBe('keep')

    const banEval = advice.situationalCandidates.find((c) => c.augmentId === '1007')
    expect(banEval?.userPreference).toBe('blacklisted')
    expect(banEval?.rerollAction).toBe('reroll')
  })
})
