import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseCnStatsIndex, parseCnStatsOverlay } from '../src/shared/cnStatsSchema'
import { cnStatsPoolText } from '../src/shared/cnStatsPresentation'
import { CnOverlayClient } from '../src/main/data/cnOverlayClient'
import { CnOverlayCoordinator } from '../src/main/data/cnOverlayCoordinator'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { CnSummaryClient } from '../src/main/data/cnSummaryClient'
import { CnOverlayCache } from '../src/main/data/cnOverlayCache'
import { cnIndex } from './helpers/cnIndexFixtures'
import { cnOverlay } from './helpers/cnStatsFixtures'
import { cnSummary } from './helpers/phase2Fixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

const endpoint = 'https://stats.example.com'
let directory = ''
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (directory) await rm(directory, { recursive: true, force: true })
})
async function client() {
  directory = await mkdtemp(join(tmpdir(), 'hb-index-'))
  return new CnOverlayClient(directory, vi.fn())
}
function snapshot(patch: string, matches: number) {
  return { ...cnOverlay(patch), matchesCount: matches, playerSamples: matches * 10 }
}

describe('v1.0.1 untrusted index and double-snapshot client', () => {
  it('rejects private or unknown overlay fields at the root and nested evidence boundaries, preserving the legacy optional table', () => {
    const overlay = cnOverlay()
    expect(parseCnStatsOverlay(overlay)).toEqual(overlay)
    const { heroAugmentItems: _optional, ...legacy } = overlay
    expect(parseCnStatsOverlay(legacy)).toEqual(legacy)
    expect(parseCnStatsOverlay({ ...overlay, puuid: 'private' })).toBeNull()
    expect(
      parseCnStatsOverlay({
        ...overlay,
        heroAugmentCombos: {
          '22': [{ augmentIds: ['1001', '1002'], games: 20, wins: 10, nickname: 'private' }]
        }
      })
    ).toBeNull()
    expect(
      parseCnStatsOverlay({
        ...overlay,
        coreBuilds: {
          '22': [{ items: ['3031', '3085', '6672'], games: 20, wins: 10, matchId: 'private' }]
        }
      })
    ).toBeNull()
  })
  it('whitelists fields and rejects ordering, duplicates, impossible counts/timestamps and private fields', () => {
    const good = cnIndex()
    expect(parseCnStatsIndex(good)).toEqual(good)
    const invalid: unknown[] = [
      { ...good, schemaVersion: 2 },
      { ...good, totalMatchesCount: 141 },
      { ...good, activePatch: '16.22' },
      { ...good, latestPatch: '16.23' },
      { ...good, nickname: 'private' },
      { ...good, patches: [] },
      { ...good, patches: [...good.patches, ...good.patches] },
      { ...good, patches: [...good.patches].reverse() },
      { ...good, patches: [good.patches[0], good.patches[0]] },
      { ...good, generatedAt: '2026-02-30T00:00:00.000Z' },
      { ...good, generatedAt: 'x'.repeat(20000) }
    ]
    for (const [field, value] of Object.entries({
      patch: '16.024',
      playerSamples: 41,
      matchesCount: -1,
      coveredHeroes: 41,
      qualifiedAugmentStages: 6,
      qualifiedAugmentCombos: 31,
      qualifiedAugmentItems: 289,
      schemaVersion: 1,
      puuid: 'private',
      generatedAt: '2026-12-11'
    })) {
      invalid.push({ ...good, patches: [{ ...good.patches[0], [field]: value }, good.patches[1]] })
    }
    for (const raw of invalid)
      expect(parseCnStatsIndex(raw), JSON.stringify(raw).slice(0, 150)).toBeNull()
    const numeric = {
      ...good,
      latestPatch: '16.10',
      activePatch: '16.9',
      patches: [
        { ...good.patches[0], patch: '16.10' },
        { ...good.patches[1], patch: '16.9' }
      ]
    }
    expect(parseCnStatsIndex(numeric)).not.toBeNull()
  })
  it('selects seed patch plus preceding patch, caches each ETag separately and reloads without compounding', async () => {
    const c = await client(),
      index = cnIndex(150)
    let cached = false
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      const path = String(url)
      if (path.endsWith('index.json')) return Response.json(index)
      const patch = path.includes('16.24') ? '16.24' : '16.23',
        tag = `"${patch}"`
      expect(init?.headers).toEqual({
        'X-HexBuddy-Stats-Features': 'styleAugmentItems',
        'X-HexBuddy-Stats-Features-V2': 'heroSkillOrders',
        'X-HexBuddy-Stats-Features-V3': 'heroStyleBuilds',
        'X-HexBuddy-Stats-Features-V4': 'heroDecisions',
        ...(cached ? { 'If-None-Match': tag } : {})
      })
      return cached
        ? new Response(null, { status: 304 })
        : Response.json(snapshot(patch, patch === '16.24' ? 150 : 136), { headers: { ETag: tag } })
    })
    vi.stubGlobal('fetch', fetcher)
    expect(await c.refresh(endpoint, () => true, false, true, '16.24')).toBe(true)
    expect(fetcher.mock.calls.map(([url]) => String(url).slice(endpoint.length))).toEqual([
      '/api/v1/stats/index.json',
      '/api/v1/stats/16.24/cn-overlay.json',
      '/api/v1/stats/16.23/cn-overlay.json'
    ])
    expect(c.overlay?.patch).toBe('16.24')
    expect(c.fallbackOverlay?.patch).toBe('16.23')
    for (const slot of ['primary', 'fallback'])
      expect(
        JSON.parse(await readFile(join(directory, `cn-overlay-${slot}-meta.json`), 'utf8'))
      ).toMatchObject({ endpoint, targetPatch: '16.24' })
    const fresh = new CnOverlayClient(directory, vi.fn())
    await fresh.load(endpoint, '16.24')
    expect(fresh.overlay).toEqual(c.overlay)
    expect(fresh.fallbackOverlay).toEqual(c.fallbackOverlay)
    cached = true
    expect(await fresh.refresh(endpoint, () => true, false, true, '16.24')).toBe(false)
    await fresh.clear()
    await expect(readFile(join(directory, 'cn-overlay-fallback.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })
  it('uses only fallback below 10, disables it at 300 and refuses wrong-patch responses', async () => {
    const c = await client()
    let matches = 4,
      wrong = false
    const fetcher = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('index.json')
        ? Response.json(cnIndex(matches))
        : Response.json(
            snapshot(
              wrong ? '16.22' : String(url).includes('16.24') ? '16.24' : '16.23',
              matches >= 10 ? matches : 136
            )
          )
    )
    vi.stubGlobal('fetch', fetcher)
    expect(await c.refresh(endpoint, () => true, false, true, '16.24')).toBe(true)
    expect(c.overlay).toBeNull()
    expect(c.fallbackOverlay?.patch).toBe('16.23')
    expect(fetcher.mock.calls).toHaveLength(2)
    matches = 300
    expect(await c.refresh(endpoint, () => true, false, true, '16.24')).toBe(true)
    expect(c.overlay?.matchesCount).toBe(300)
    expect(c.fallbackOverlay).toBeNull()
    expect(fetcher.mock.calls.slice(2).map(([url]) => String(url))).toEqual([
      `${endpoint}/api/v1/stats/index.json`,
      `${endpoint}/api/v1/stats/16.24/cn-overlay.json`
    ])
    const reloaded = new CnOverlayClient(directory, vi.fn())
    await reloaded.load(endpoint, '16.24')
    expect(reloaded.fallbackOverlay).toBeNull()
    wrong = true
    expect(await c.refresh(endpoint, () => true, false, true, '16.24')).toBe(false)
    expect(c.overlay?.patch).toBe('16.24')
  })
  it('rejects a cache body paired with stale metadata after a partial atomic replacement', async () => {
    await client()
    const cache = new CnOverlayCache(directory)
    await cache.save(
      'primary',
      endpoint,
      '16.24',
      { overlay: snapshot('16.24', 150), path: '16.24/cn-overlay.json', etag: '"150"' },
      () => true
    )
    expect((await cache.load('primary', endpoint, '16.24'))?.etag).toBe('"150"')
    await writeFile(
      join(directory, 'cn-overlay-primary.json'),
      JSON.stringify(snapshot('16.24', 300))
    )
    expect(await cache.load('primary', endpoint, '16.24')).toBeNull()
  })
  it('falls back only on index 404, handles a missing versioned snapshot and never trusts an invalid index', async () => {
    const c = await client(),
      fetcher = vi.fn<typeof fetch>(async (url) =>
        String(url).endsWith('index.json')
          ? new Response(null, { status: 404 })
          : Response.json(cnOverlay('16.23'))
      )
    vi.stubGlobal('fetch', fetcher)
    expect(await c.refresh(endpoint, () => true, false, true, '16.23')).toBe(true)
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      `${endpoint}/api/v1/stats/index.json`,
      `${endpoint}/api/v1/stats/latest.json`
    ])
    fetcher.mockImplementation(async () => Response.json({ ...cnIndex(), puuid: 'private' }))
    expect(await c.refresh(endpoint, () => true, false, true, '16.24')).toBe(false)
    // A malformed index retains the independently validated adjacent legacy cache.
    expect(c.overlay?.patch).toBe('16.23')
    fetcher.mockImplementation(async (url) =>
      String(url).endsWith('index.json')
        ? Response.json(cnIndex(150))
        : new Response(null, { status: 404 })
    )
    expect(await c.refresh(endpoint, () => true, false, true, '16.24')).toBe(true)
    expect(c.fallbackOverlay).toBeNull()
  })
  it('does not share ETags across seed patches/endpoints or accept oversized caches and network bodies', async () => {
    const c = await client()
    let second = false
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('index.json')) return Response.json(cnIndex(150))
      expect(init?.headers).toEqual({
        'X-HexBuddy-Stats-Features': 'styleAugmentItems',
        'X-HexBuddy-Stats-Features-V2': 'heroSkillOrders',
        'X-HexBuddy-Stats-Features-V3': 'heroStyleBuilds',
        'X-HexBuddy-Stats-Features-V4': 'heroDecisions'
      })
      return Response.json(snapshot('16.24', 150), { headers: { ETag: '"old"' } })
    })
    vi.stubGlobal('fetch', fetcher)
    // Target 16.25 only has the old 16.24 fallback; target 16.24 requests that path as primary.
    expect(await c.refresh(endpoint, () => true, false, true, '16.25')).toBe(true)
    fetcher.mockImplementation(async (url, init) => {
      expect(init?.headers).toEqual(
        String(url).endsWith('index.json')
          ? {}
          : {
              'X-HexBuddy-Stats-Features': 'styleAugmentItems',
              'X-HexBuddy-Stats-Features-V2': 'heroSkillOrders',
              'X-HexBuddy-Stats-Features-V3': 'heroStyleBuilds',
              'X-HexBuddy-Stats-Features-V4': 'heroDecisions'
            }
      )
      if (String(url).endsWith('index.json')) return Response.json(cnIndex(300))
      if (second) return new Response(' '.repeat(8 * 1024 * 1024 + 1))
      return Response.json(snapshot('16.24', 300))
    })
    expect(await c.refresh(endpoint, () => true, false, true, '16.24')).toBe(true)
    second = true
    expect(await c.refresh('https://other.example.com', () => true, false, true, '16.24')).toBe(
      false
    )
    expect(c.overlay).toBeNull()
    await writeFile(
      join(directory, 'cn-overlay-primary-meta.json'),
      JSON.stringify({ endpoint, targetPatch: '16.24', path: '16.24/cn-overlay.json' })
    )
    await writeFile(join(directory, 'cn-overlay-primary.json'), ' '.repeat(8 * 1024 * 1024 + 1))
    const fresh = new CnOverlayClient(directory, vi.fn())
    await fresh.load(endpoint, '16.24')
    expect(fresh.overlay).toBeNull()
  })
  it('suspends all requests when blocked and aborts a coalesced request on entering a game', async () => {
    const c = await client()
    const fetcher = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        })
    )
    vi.stubGlobal('fetch', fetcher)
    expect(await c.refresh(endpoint, () => false, false, true, '16.24')).toBe(false)
    const first = c.refresh(endpoint, () => true, false, true, '16.24')
    expect(c.refresh(endpoint, () => true, false, true, '16.24')).toBe(first)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    c.cancel()
    expect(await first).toBe(false)
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit' })
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(c.overlay).toBeNull()
  })
  it('prefers the public index, keeps ETags isolated on 404 fallback and presents the accumulation honestly', async () => {
    const c = new CnSummaryClient()
    let legacy = false
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      const isIndex = String(url).endsWith('index.json')
      if (isIndex && legacy) return new Response(null, { status: 404 })
      expect(init?.headers).toEqual({})
      return Response.json(isIndex ? cnIndex() : cnSummary(), {
        headers: { ETag: isIndex ? '"index"' : '"summary"' }
      })
    })
    vi.stubGlobal('fetch', fetcher)
    expect(await c.refresh(endpoint, () => true, false, true)).toBe(true)
    expect(
      cnStatsPoolText({
        totalContributedMatches: 0,
        overlayPatch: null,
        overlayMatchesCount: 0,
        lastPreviewMatch: null,
        remoteSummary: c.value,
        remoteIndex: c.index
      })
    ).toContain('Patch 16.23 · 136 局（16.24 积累中 4 局 · 近3版本共 140 局）')
    legacy = true
    expect(await c.refresh(endpoint, () => true, false, true)).toBe(true)
    expect(c.index).toBeNull()
    expect(c.value).toEqual(cnSummary())
    fetcher.mockImplementation(async (_url, init) => {
      expect(init?.headers).toEqual({})
      return Response.json({ ...cnIndex(), totalMatchesCount: 141 })
    })
    expect(await c.refresh(endpoint, () => true, false, true)).toBe(false)
    expect(c.value).toEqual(cnSummary())
  })
  it('restores the matching legacy summary on 304 after index activation and rollback', async () => {
    const c = new CnSummaryClient()
    let step = 0
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('index.json')) {
        expect(init?.headers).toEqual(step >= 2 ? { 'If-None-Match': '"index"' } : {})
        return step === 1
          ? Response.json(cnIndex(), { headers: { ETag: '"index"' } })
          : new Response(null, { status: step === 2 ? 304 : 404 })
      }
      expect(init?.headers).toEqual(step ? { 'If-None-Match': '"legacy"' } : {})
      return step
        ? new Response(null, { status: 304 })
        : Response.json(cnSummary(), { headers: { ETag: '"legacy"' } })
    })
    vi.stubGlobal('fetch', fetcher)
    expect(await c.refresh(endpoint, () => true, false, true)).toBe(true)
    expect(c.value).toEqual(cnSummary())
    step = 1
    expect(await c.refresh(endpoint, () => true, false, true)).toBe(true)
    expect(c.value?.matchesCount).toBe(136)
    step = 2
    expect(await c.refresh(endpoint, () => true, false, true)).toBe(false)
    step = 3
    expect(await c.refresh(endpoint, () => true, false, true)).toBe(true)
    expect(c.index).toBeNull()
    expect(c.value).toEqual(cnSummary())
  })
  it('passes the seed patch through the coordinator and publishes both snapshots with separate provenance', async () => {
    await client()
    const onBundle = vi.fn(),
      coordinator = new CnOverlayCoordinator(onBundle)
    coordinator.configure({
      directory,
      canSync: () => true,
      development: false,
      log: vi.fn(),
      onUpdated: vi.fn(),
      preferences: () => ({ ...DEFAULT_USER_PREFERENCES, cnStatsEndpoint: endpoint })
    })
    const previous = snapshot('16.23', 136)
    previous.heroes = { '22': [100, 60] }
    previous.heroAugments = { '22': [['1048', 100, 60]] }
    previous.heroAugmentStages = { '22': { '1': [['1048', 40, 30]] } }
    const fetcher = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('index.json')
        ? Response.json(cnIndex(150))
        : Response.json(String(url).includes('16.24') ? snapshot('16.24', 150) : previous)
    )
    vi.stubGlobal('fetch', fetcher)
    const base = readSeedBundle()
    base.meta.patch = '16.24'
    await coordinator.applyBase(base)
    await coordinator.refresh()
    const result = onBundle.mock.calls.at(-1)![0]
    expect(
      result.extensionSources.slice(-2).map((row: { version: string }) => row.version)
    ).toEqual(['16.24', '16.23'])
    expect(coordinator.status().remoteIndex?.latestPatch).toBe('16.24')
    expect(fetcher.mock.calls.map(([url]) => String(url))).not.toContain(
      `${endpoint}/api/v1/stats/latest.json`
    )
  })
})
