import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => process.cwd(), getVersion: () => '0.6.2' },
  shell: { openExternal: vi.fn() }
}))

import { isSafeReleaseAssetName, sanitizeReleasePageUrl } from '../src/main/updater/changelogFallback'
import { isSafeDatasetPath } from '../src/main/data/syncService'
import { quoteWin32Arg } from '../src/main/game/windowTracker'
import { matchWordsAdaptiveColumns } from '../src/main/ocr/ocrColumnMatcher'
import { mergeIconAndOcrPasses } from '../src/main/ocr/iconFusionPass'
import { matchAugmentsFromOcrText } from '../src/shared/pinyin'
import { itemFitsStyle } from '../src/main/data/boundItemSelection'
import { defaultBuildStyle } from '../src/main/ai/buildProfiles'
import { inferBuildRoute, inferItemCommitment } from '../src/main/ai/playstyleEngine'
import { evaluateSpecialConflicts } from '../src/main/ai/augmentCombos'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { analyzeMatchContext, HEAL_ITEMS, MR_ITEMS } from '../src/main/ai/matchContext'
import { parseConfigBackupJson, sanitizeUserPreferences } from '../src/shared/configSchema'
import { computeClientBenchSlotLayout } from '../src/shared/layoutGeometry'
import { keyboardEventToAccelerator } from '../src/shared/shortcutKeys'
import { parseReleaseNotesMarkdown } from '../src/shared/changelogParser'
import type { GameLiveState, SeedBundle } from '../src/shared/types'

const seedBundle = JSON.parse(
  readFileSync(resolve(process.cwd(), 'resources/seed-data/seed-bundle.json'), 'utf-8')
) as SeedBundle

function baseLiveState(overrides: Partial<GameLiveState> = {}): GameLiveState {
  return {
    connectionMode: 'live-in-game',
    myHeroId: '16',
    allyHeroIds: ['16'],
    benchHeroIds: [],
    enemyHeroIds: ['86', '54'],
    enemyPlayers: [],
    currentLevel: 7,
    currentGold: 1500,
    isDead: false,
    isAugmentMilestone: false,
    currentItemIds: [],
    pickedAugmentIds: [],
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: Date.now(),
    ...overrides
  }
}

describe('P0 security and validation regressions', () => {
  it('validates GitHub release asset names and release page URLs strictly', () => {
    expect(isSafeReleaseAssetName('HexBuddy-Portable-0.6.2.exe')).toBe(true)
    expect(isSafeReleaseAssetName('HexBuddy-Setup-0.6.2.exe')).toBe(true)
    expect(isSafeReleaseAssetName('../evil.exe')).toBe(false)
    expect(isSafeReleaseAssetName('dir/HexBuddy.exe')).toBe(false)
    expect(isSafeReleaseAssetName('HexBuddy & calc.exe')).toBe(false)
    expect(isSafeReleaseAssetName('HexBuddy.msi')).toBe(false)

    const fallback = 'https://github.com/mik-myp/hex-aram-assistant/releases'
    expect(
      sanitizeReleasePageUrl('https://github.com/mik-myp/hex-aram-assistant/releases/tag/v0.6.2', fallback)
    ).toBe('https://github.com/mik-myp/hex-aram-assistant/releases/tag/v0.6.2')
    expect(sanitizeReleasePageUrl('javascript:alert(1)', fallback)).toBe(fallback)
    expect(sanitizeReleasePageUrl('https://evil.example/releases', fallback)).toBe(fallback)
  })

  it('rejects path traversal and arbitrary URLs in dataset paths', () => {
    expect(isSafeDatasetPath('patches/26.7/normal')).toBe(true)
    expect(isSafeDatasetPath('patches/26.7/aram_chaos')).toBe(true)
    expect(isSafeDatasetPath('patches/../secret')).toBe(false)
    expect(isSafeDatasetPath('patches/26.7/normal/../../x')).toBe(false)
    expect(isSafeDatasetPath('https://evil.example/data')).toBe(false)
  })

  it('quotes Windows CommandLineToArgvW arguments safely', () => {
    expect(quoteWin32Arg('--hidden')).toBe('--hidden')
    expect(quoteWin32Arg('C:\\Program Files\\HexBuddy\\')).toBe('"C:\\Program Files\\HexBuddy\\\\"')
    expect(quoteWin32Arg('a "quoted" arg')).toBe('"a \\"quoted\\" arg"')
  })
})

describe('OCR matching, clustering, and fusion regressions', () => {
  it('requires exact whole-line matches for two-character augment titles', () => {
    expect(matchAugmentsFromOcrText(['当前出现属性变化'], seedBundle.augments).matchedIds).not.toContain('1404')
    expect(matchAugmentsFromOcrText(['属性！'], seedBundle.augments, 1).matchedIds).toContain('1404')
    expect(matchAugmentsFromOcrText(['力量'], seedBundle.augments, 1).matchedIds).toContain('3171')
    expect(matchAugmentsFromOcrText(['技能力量增强'], seedBundle.augments).matchedIds).not.toContain('3171')
  })
  it('distinguishes 罪恶快感 vs 罪恶快感！ and matches 1-char+punct 邦！', () => {
    const bangRes = matchAugmentsFromOcrText(['邦！'], seedBundle.augments, 1)
    expect(bangRes.matchedIds[0]).toBe('2111')

    const exclRes = matchAugmentsFromOcrText(['罪恶快感！'], seedBundle.augments, 1)
    expect(exclRes.matchedIds[0]).toBe('3004')

    const plainRes = matchAugmentsFromOcrText(['罪恶快感'], seedBundle.augments, 1)
    expect(plainRes.matchedIds[0]).toBe('1322')
  })

  it('clusters multi-word Chinese titles using right-edge gap and true span center', () => {
    // Three cards at 1920x1080: centers at ~591, 960, 1329
    const words = [
      { t: '珠', x0: 550, x1: 572 },
      { t: '光', x0: 574, x1: 596 },
      { t: '护', x0: 598, x1: 620 },
      { t: '手', x0: 622, x1: 644 },
      { t: '炼', x0: 920, x1: 942 },
      { t: '狱', x0: 944, x1: 966 },
      { t: '导', x0: 968, x1: 990 },
      { t: '管', x0: 992, x1: 1014 },
      { t: '歌', x0: 1280, x1: 1302 },
      { t: '利', x0: 1304, x1: 1326 },
      { t: '亚', x0: 1328, x1: 1350 },
      { t: '巨', x0: 1352, x1: 1374 },
      { t: '人', x0: 1376, x1: 1398 }
    ]
    const pass = matchWordsAdaptiveColumns(words, 1920, [], seedBundle.augments, {
      stripOriginX: 0,
      stripScale: 1,
      gameW: 1920,
      gameH: 1080
    })
    expect(pass.matchedIds).toHaveLength(3)
    expect(pass.slotMap.size).toBe(3)
  })

  it('gives OCR slots first priority across all slots before icon fallback fills empty slots', () => {
    const iconPass = {
      slotMatches: new Map([
        [0 as const, { augmentId: '1001', score: 0.91, secondScore: 0.5, margin: 0.41, confident: true }],
        [1 as const, { augmentId: '1002', score: 0.85, secondScore: 0.5, margin: 0.35, confident: true }],
        [2 as const, { augmentId: '1003', score: 0.88, secondScore: 0.5, margin: 0.38, confident: true }]
      ]),
      totalSlots: 3 as const,
      confidentCount: 3,
      matchedIds: ['1001', '1002', '1003'],
      avgScore: 0.88,
      elapsedMs: 2
    }
    // OCR is silent on slot 0, but definitively reads '1001' on slot 1 and '1003' on slot 2
    const ocrPass = {
      matchedIds: ['1001', '1003'],
      slotMap: new Map<0 | 1 | 2, string>([
        [1, '1001'],
        [2, '1003']
      ]),
      totalSlots: 3 as const,
      rawLines: [],
      avgConf: 0.96
    }
    const merged = mergeIconAndOcrPasses(iconPass, ocrPass)
    expect(merged.slotMap.get(1)).toBe('1001')
    expect(merged.slotMap.get(2)).toBe('1003')
    expect(merged.slotMap.has(0)).toBe(false)
  })
})

describe('AI build style, item classification, and augment conflict regressions', () => {
  it('classifies support and on-hit items accurately and assigns enchanter default styles', () => {
    expect(itemFitsStyle(seedBundle, '6617', 'SUPPORT')).toBe(true)
    expect(itemFitsStyle(seedBundle, '6617', 'AP')).toBe(false)
    expect(itemFitsStyle(seedBundle, '3091', 'TANK')).toBe(false)
    expect(itemFitsStyle(seedBundle, '3091', 'AD_ONHIT')).toBe(true)
    expect(itemFitsStyle(seedBundle, '3124', 'AP')).toBe(false)
    expect(itemFitsStyle(seedBundle, '3124', 'AD_ONHIT')).toBe(true)

    const counts = inferItemCommitment(seedBundle, ['6617', '3107'])
    expect(counts.builtSupportCount).toBe(2)
    expect(counts.builtApCount).toBe(0)

    expect(defaultBuildStyle(seedBundle.heroes['16'])).toBe('SUPPORT') // Soraka
    expect(defaultBuildStyle(seedBundle.heroes['235'])).toBe('AD_CRIT') // Senna

    // Pure tank picking mobility stays TANK rather than flipping to AD_CRIT
    const ornn = seedBundle.heroes['516']
    const tankDecision = inferBuildRoute(
      seedBundle,
      baseLiveState({ myHeroId: '516', selectedArchetypeId: '516-mobility' }),
      ornn
    )
    expect(tankDecision.style).toBe('TANK')
  })

  it('fixes false Back-to-Basics conflicts, manaless precedence, and item threat sets', () => {
    const hero = seedBundle.heroes['157'] // Yasuo (manaless)
    const backToBasics = seedBundle.augments['1004']
    const skilledSniper = seedBundle.augments['1113']
    const ultHydra = seedBundle.augments['2141']
    const mindToMatter = seedBundle.augments['1056']
    const overflow = seedBundle.augments['1311']

    expect(evaluateSpecialConflicts([backToBasics], skilledSniper, hero, true)).toBeNull()
    expect(evaluateSpecialConflicts([backToBasics], ultHydra, hero, true)).toBeNull()
    expect(evaluateSpecialConflicts([], mindToMatter, hero, true)?.penaltyPoints).toBe(-5)
    expect(evaluateSpecialConflicts([], overflow, hero, true)?.penaltyPoints).toBe(-5)

    // Hard conflict sets verdictLabel explicitly
    const ultRefresh = Object.values(seedBundle.augments).find((a) => a.name.includes('终极刷新'))
    expect(ultRefresh).toBeDefined()
    const st = baseLiveState({ myHeroId: '81', pickedAugmentIds: ['1004'] })
    const ctx = analyzeMatchContext(seedBundle, st, '81')
    const evals = evaluateSituationalAugments(
      seedBundle,
      st,
      '81',
      ctx.threatRadar,
      [ultRefresh!.id],
      undefined,
      ctx
    )
    expect(evals[0]?.hasConflict).toBe(true)
    expect(evals[0]?.verdictLabel).toBe('避坑 · 机制冲突')

    expect(HEAL_ITEMS.has('3147')).toBe(false)
    expect(HEAL_ITEMS.has('3084')).toBe(false)
    expect(MR_ITEMS.has('3119')).toBe(false)
  })
})

describe('Shared schema, geometry, shortcut, and changelog regressions', () => {
  it('hardens clampFinite and rejects unrelated or malformed config backups', () => {
    const sanitized = sanitizeUserPreferences({ hudScale: null, hudOffsetX: '', hudOffsetY: false })
    expect(sanitized.hudScale).toBe(1)
    expect(sanitized.hudOffsetX).toBe(0)
    expect(sanitized.hudOffsetY).toBe(0)

    expect(() => parseConfigBackupJson('[]')).toThrow()
    expect(() => parseConfigBackupJson('{"app":"OtherApp","prefs":{}}')).toThrow()
    expect(() => parseConfigBackupJson('{"foo":"bar"}')).toThrow()
  })

  it('caps bench badge width below slot pitch at 1024x576', () => {
    const slot0 = computeClientBenchSlotLayout(1024, 576, 0)
    const slot1 = computeClientBenchSlotLayout(1024, 576, 1)
    expect(slot0.badgeWidth).toBeLessThan(slot1.centerX - slot0.centerX)
  })

  it('ignores non-bindable lock/modifier keys and preserves multi-line blockquote summaries', () => {
    for (const key of ['AltGraph', 'CapsLock', 'ContextMenu']) {
      expect(
        keyboardEventToAccelerator({
          key,
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: false
        })
      ).toBeNull()
    }

    const parsed = parseReleaseNotesMarkdown('> 第一行摘要\n> 第二行摘要\n\n### 修复\n- 某项修复')
    expect(parsed.summaryLine).toBe('第一行摘要 第二行摘要')
  })
})
