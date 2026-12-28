import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_USER_PREFERENCES } from '@shared/configSchema'
import { DEFAULT_EXPERIMENTAL_CLIENT_WRITE } from '@shared/experimentalTypes'
import {
  bucketHudScale,
  bucketRefreshRate,
  bucketResolution,
  buildUsageTelemetryProfile,
  type UsageTelemetryBatch
} from '@shared/usageTelemetry'
import { UsageTelemetryService } from '../src/main/telemetry/usageTelemetry'
import { remoteExtensions } from '../src/main/data/remoteDataset'
import { readSeedBundle } from './helpers/regressionFixtures'

const tempDirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('UsageTelemetryService (zero in-match I/O, always-on anonymous metrics)', () => {
  it('buckets display metrics and builds a strict PII-free profile snapshot', () => {
    expect(bucketResolution(1920, 1440)).toBe('1920x1440')
    expect(bucketResolution(1366, 768)).toBe('other')
    expect(bucketRefreshRate(380)).toBe('300+')
    expect(bucketRefreshRate(144)).toBe('120-165')
    expect(bucketRefreshRate(60)).toBe('60')
    expect(bucketHudScale(0.85)).toBe('small')
    expect(bucketHudScale(1)).toBe('normal')
    expect(bucketHudScale(1.2)).toBe('large')

    const profile = buildUsageTelemetryProfile(
      {
        ...DEFAULT_USER_PREFERENCES,
        hudDensity: 'detailed',
        experimentalClientWrite: {
          ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
          enabled: true,
          riskAcknowledged: true,
          enableItemSets: true,
          focusItemSetByDefault: false
        }
      },
      { width: 2560, height: 1440, refreshHz: 240 }
    )
    expect(profile.resolutionBucket).toBe('2560x1440')
    expect(profile.refreshBucket).toBe('180-240')
    expect(profile.hudDensity).toBe('detailed')
    expect(profile.expEnabled).toBe(true)
    expect(profile.expItemSets).toBe(true)
    expect(profile.expItemOrder).toBe('wegame')
  })

  it('never sends requests during matches and batches counters + daily profile after match end', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-usage-telemetry-'))
    tempDirs.push(dir)

    let blocked = true
    let ocr = {
      iconFastHit: 0,
      iconFusionHit: 0,
      winrtAttempts: 0,
      winrtHits: 0,
      winrtEmpty: 0,
      winrtErrors: 0,
      tesseractTriggers: 0,
      tesseractHits: 0,
      tesseractEmpty: 0,
      tesseractFailures: 0,
      tesseractTimeouts: 0,
      tesseractLangSource: 'unused' as const
    }
    const sent: UsageTelemetryBatch[] = []
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as UsageTelemetryBatch)
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })

    const svc = new UsageTelemetryService({
      statePath: join(dir, 'usage-telemetry-state.json'),
      version: () => '1.1.5-beta.2',
      preferences: () => ({
        ...DEFAULT_USER_PREFERENCES,
        cnStatsEndpoint: 'https://hex.vectio.cc'
      }),
      displayInfo: () => ({ width: 1920, height: 1440, refreshHz: 380 }),
      ocrStats: () => ocr,
      networkBlocked: () => blocked,
      fetch: mockFetch as unknown as typeof fetch,
      now: () => Date.UTC(2026, 11, 25, 3, 0, 0)
    })

    // Simulate active match: recording is pure in-memory and flush is hard-blocked
    svc.onPhase('InProgress')
    svc.recordHud('drawerOpenCount')
    svc.recordHud('manualRouteSwitchCount')
    svc.recordAugmentPickRank('1001', ['1001', '1002', '1003'])
    svc.recordAugmentPickRank('1002', ['1001', '1002', '1003'])
    svc.recordAugment('rerollCount', 2)
    svc.recordUiEvent('shopCopy')
    svc.recordUiEvent('tabAugmentDex')
    ocr = { ...ocr, iconFastHit: 3, iconFusionHit: 2, winrtHits: 4 }

    expect(await svc.flush()).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()

    // Match ends -> lobby -> safe to flush once
    blocked = false
    svc.onPhase('EndOfGame')
    expect(await svc.flush()).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].hud).toEqual({
      drawerOpenCount: 1,
      manualRouteSwitchCount: 1,
      shopCopyCount: 1
    })
    expect(sent[0].augments).toEqual({
      pickRank1Count: 1,
      pickRank2Count: 1,
      rerollCount: 2,
      ocrIconFastHitCount: 3,
      ocrIconFusionHitCount: 2,
      ocrWinrtHitCount: 4
    })
    expect(sent[0].app).toEqual({
      matchCompletedCount: 1,
      tabAugmentDexCount: 1
    })
    expect(sent[0].profile?.resolutionBucket).toBe('1920x1440')

    // Second flush on same day sends only new deltas and omits duplicate daily profile
    svc.recordHud('drawerOpenCount', 2)
    ocr = { ...ocr, iconFastHit: 4 }
    expect(await svc.flush()).toBe(true)
    expect(sent).toHaveLength(2)
    expect(sent[1].profile).toBeUndefined()
    expect(sent[1].hud).toEqual({ drawerOpenCount: 2 })
    expect(sent[1].augments).toEqual({ ocrIconFastHitCount: 1 })
    svc.stop()
  })

  it('deduplicates matchCompletedCount when LCU InProgress lags behind Live GameEnd', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-usage-dedupe-'))
    tempDirs.push(dir)

    const sent: UsageTelemetryBatch[] = []
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as UsageTelemetryBatch)
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })

    const svc = new UsageTelemetryService({
      statePath: join(dir, 'usage-telemetry-state.json'),
      version: () => '1.1.9',
      preferences: () => ({
        ...DEFAULT_USER_PREFERENCES,
        cnStatsEndpoint: 'https://hex.vectio.cc'
      }),
      displayInfo: () => ({ width: 1920, height: 1080, refreshHz: 144 }),
      ocrStats: () => ({
        iconFastHit: 0,
        iconFusionHit: 0,
        winrtAttempts: 0,
        winrtHits: 0,
        winrtEmpty: 0,
        winrtErrors: 0,
        tesseractTriggers: 0,
        tesseractHits: 0,
        tesseractEmpty: 0,
        tesseractFailures: 0,
        tesseractTimeouts: 0,
        tesseractLangSource: 'unused' as const
      }),
      networkBlocked: () => false,
      fetch: mockFetch as unknown as typeof fetch,
      now: () => Date.UTC(2026, 11, 28, 3, 0, 0)
    })

    svc.onPhase('InProgress')
    svc.onLiveMatchEnded()
    // LCU lags and still reports InProgress before transitioning to EndOfGame
    svc.onPhase('InProgress')
    svc.onPhase('EndOfGame')

    expect(await svc.flush()).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].app).toEqual({ matchCompletedCount: 1 })
    svc.stop()
  })
})

describe('Cross-patch domestic fallback in remoteExtensions', () => {
  it('synthesizes itemConstraints and heroBuildPaths for brand-new patch items when Data Dragon is unreachable', async () => {
    const seed = readSeedBundle()
    const newItemId = '999901'
    const nextItems = {
      ...seed.items,
      [newItemId]: {
        id: newItemId,
        name: '新版本星界法典',
        iconUrl: 'https://game.gtimg.cn/images/lol/act/img/item/999901.png',
        category: 'complete_equipment' as const,
        types: ['SpellDamage', 'AbilityHaste'],
        totalGold: 3000,
        brief: '+95 法术强度 +20 技能急速',
        fullDesc: '+95 法术强度 +20 技能急速'
      }
    }
    const nextHeroItems = {
      ...seed.heroItems,
      '99': [[newItemId, 50000, 26500] as [string, number, number], ...(seed.heroItems['99'] ?? [])]
    }
    const nextCoreBuilds = {
      ...seed.coreBuilds,
      '99': [
        {
          items: [newItemId, '4645', '3089'],
          ordered: true,
          games: 12000,
          winRate: 0.54,
          pickRate: 0.12
        },
        ...(seed.coreBuilds['99'] ?? [])
      ]
    }

    // Force Data Dragon network failure (simulating China direct network timeout)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ETIMEDOUT'))

    const ext = await remoteExtensions(
      seed,
      '16.25',
      'normal',
      {
        rawHeroes: {},
        rawAugments: {},
        rawHeroAugments: {},
        rawCoreBuilds: {},
        rawHeroItems: {},
        rawHeroAugmentItems: {},
        rawHeroSpells: {}
      },
      {
        heroes: seed.heroes,
        augments: seed.augments,
        items: nextItems,
        heroAugments: seed.heroAugments,
        coreBuilds: nextCoreBuilds,
        heroItems: nextHeroItems,
        heroAugmentItems: seed.heroAugmentItems,
        heroSpells: seed.heroSpells
      }
    )

    expect(ext.itemConstraints?.[newItemId]).toMatchObject({
      purchasable: true,
      ap: 95
    })
    const luxPaths = ext.heroBuildPaths?.['99'] ?? []
    expect(luxPaths.some((p) => p.style === 'AP' && p.coreItems.includes(newItemId))).toBe(true)
  })
})
