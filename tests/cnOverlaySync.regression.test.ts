import { stubLegacyCnFetch } from './helpers/legacyCnServer'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
const paths = vi.hoisted(() => ({ directory: '' }))
vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd(), getPath: () => paths.directory }
}))
import { DataSyncService } from '../src/main/data/syncService'
import { CnOverlayClient } from '../src/main/data/cnOverlayClient'
import { DEFAULT_USER_PREFERENCES, parseConfigBackupJson } from '../src/shared/configSchema'
import { parseCnStatsEndpoint } from '../src/shared/cnStatsEndpoint'
import { cnOverlay, seedPatch } from './helpers/cnStatsFixtures'

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  if (paths.directory) await rm(paths.directory, { recursive: true, force: true })
})
async function setup() {
  paths.directory = await mkdtemp(join(tmpdir(), 'cn-sync-'))
  const prefs = { ...DEFAULT_USER_PREFERENCES, cnStatsEndpoint: 'https://stats.example.com' }
  const log = vi.fn(),
    updated = vi.fn(),
    service = new DataSyncService()
  let blocked = false
  service.configureCnStats({
    directory: paths.directory,
    preferences: () => prefs,
    canSync: () => !blocked,
    development: false,
    onUpdated: updated,
    log
  })
  return {
    service,
    prefs,
    log,
    updated,
    block: () => {
      blocked = true
      service.suspendCnStats()
    }
  }
}
describe('background overlay cache, startup and consent boundaries', () => {
  it('starts from seeds and silently tolerates unreachable and timed-out overlays', async () => {
    const s = await setup()
    stubLegacyCnFetch(
      vi.fn(async () => {
        throw new DOMException('Timed out', 'TimeoutError')
      })
    )
    const bundle = await s.service.init()
    await s.service.refreshCnStats()
    expect(Object.keys(bundle.heroes).length).toBeGreaterThan(100)
    expect(s.service.getBundle()).toBe(bundle)
    expect(s.log).toHaveBeenCalledTimes(1)
  })
  it('loads the local cache, never compounds it, and restores the base immediately when disabled', async () => {
    const s = await setup(),
      overlay = cnOverlay()
    overlay.heroAugments = { '22': [['1048', 100, 80]] }
    await writeFile(join(paths.directory, 'cn-overlay.json'), JSON.stringify(overlay))
    await writeFile(
      join(paths.directory, 'cn-overlay-meta.json'),
      JSON.stringify({ endpoint: s.prefs.cnStatsEndpoint, etag: '"cached"' })
    )
    stubLegacyCnFetch(vi.fn(async () => new Response(null, { status: 304 })))
    const bundle = await s.service.init(),
      counts = structuredClone(bundle.heroAugments['22'])
    await s.service.refreshCnStats()
    await s.service.cnPreferencesChanged()
    expect(s.service.getBundle().heroAugments['22']).toEqual(counts)
    s.prefs.enableCnStatsOverlay = false
    await s.service.cnPreferencesChanged()
    expect(s.service.getBundle().heroAugments['22']).not.toEqual(counts)
    expect(
      s.service
        .getBundle()
        .extensionSources?.some((source) => source.scope === 'cn-stats/normal/all')
    ).toBe(false)
  })
  it('sends ETag, accepts 304 with a bounded abort signal, and skips all network during games', async () => {
    await setup()
    const client = new CnOverlayClient(paths.directory, vi.fn()),
      fetcher = vi.fn<typeof fetch>()
    fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify(cnOverlay()), { headers: { ETag: '"first"' } })
    )
    fetcher.mockResolvedValueOnce(new Response(null, { status: 304 }))
    stubLegacyCnFetch(fetcher)
    expect(await client.refresh('https://stats.example.com', () => true, false, true)).toBe(true)
    expect(await client.refresh('https://stats.example.com', () => true, false, true)).toBe(false)
    expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({
      'If-None-Match': '"first"',
      'X-HexBuddy-Stats-Features': 'styleAugmentItems'
    })
    expect(fetcher.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
    await client.refresh('https://stats.example.com', () => false, false, true)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(JSON.parse(await readFile(join(paths.directory, 'cn-overlay.json'), 'utf8')).patch).toBe(
      seedPatch
    )
    const temporary = join(paths.directory, 'cn-overlay.json.tmp')
    await writeFile(temporary, 'incomplete cache')
    await client.clear()
    await expect(readFile(temporary)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('classifies DNS failures without logging host or other request details', async () => {
    const s = await setup(),
      client = new CnOverlayClient(paths.directory, (reason) => s.log(reason))
    stubLegacyCnFetch(
      vi.fn(async () => {
        throw new Error('getaddrinfo ENOTFOUND private.example')
      })
    )
    expect(await client.refresh(s.prefs.cnStatsEndpoint, () => true, false, true)).toBe(false)
    expect(s.log).toHaveBeenCalledWith('dns')
    expect(JSON.stringify(s.log.mock.calls)).not.toContain('private.example')
  })
  it('retains the adjacent cached prior below ten new-patch matches, then switches at ten', async () => {
    await setup()
    const client = new CnOverlayClient(paths.directory, vi.fn()),
      previous = cnOverlay('16.23')
    previous.matchesCount = 100
    previous.playerSamples = 1000
    const incoming = cnOverlay('16.24')
    incoming.matchesCount = 9
    incoming.playerSamples = 90
    incoming.heroes = {}
    incoming.heroAugments = {}
    incoming.heroItems = {}
    incoming.heroBoots = {}
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(previous), { headers: { ETag: '"old"' } }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(incoming), { headers: { ETag: '"new-nine"' } })
      )
    stubLegacyCnFetch(fetcher)
    expect(await client.refresh('https://stats.example.com', () => true, false, true)).toBe(true)
    expect(await client.refresh('https://stats.example.com', () => true, false, true)).toBe(false)
    expect(client.overlay?.patch).toBe('16.23')
    expect(JSON.parse(await readFile(join(paths.directory, 'cn-overlay.json'), 'utf8')).patch).toBe(
      '16.23'
    )
    incoming.matchesCount = 10
    incoming.playerSamples = 100
    fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify(incoming), { headers: { ETag: '"new-ten"' } })
    )
    expect(await client.refresh('https://stats.example.com', () => true, false, true)).toBe(true)
    expect(client.overlay?.patch).toBe('16.24')
    expect(fetcher.mock.calls[2][1]?.headers).toMatchObject({ 'If-None-Match': '"old"' })
    expect(
      JSON.parse(await readFile(join(paths.directory, 'cn-overlay-meta.json'), 'utf8')).etag
    ).toBe('"new-ten"')
  })
  it('retries a failed overlay after five minutes instead of applying the normal thirty-minute interval', async () => {
    const s = await setup(),
      client = new CnOverlayClient(paths.directory, () => {})
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T00:00:00Z'))
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
    stubLegacyCnFetch(fetcher)
    expect(await client.refresh(s.prefs.cnStatsEndpoint, () => true, false)).toBe(false)
    await vi.advanceTimersByTimeAsync(299_999)
    expect(await client.refresh(s.prefs.cnStatsEndpoint, () => true, false)).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await client.refresh(s.prefs.cnStatsEndpoint, () => true, false)).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
  it('restricts endpoints and never imports opt-in consent from backups', () => {
    expect(parseCnStatsEndpoint('http://127.0.0.1:8787', false)).toBeNull()
    expect(parseCnStatsEndpoint('http://127.0.0.1:8787', true)).toBe('http://127.0.0.1:8787')
    for (const url of [
      'http://example.com',
      'https://user:secret@example.com',
      'https://example.com/a',
      'https://example.com/?key=x'
    ])
      expect(parseCnStatsEndpoint(url, true)).toBeNull()
    expect(
      parseConfigBackupJson(JSON.stringify({ prefs: { enableCnStatsContribution: true } })).prefs
        .enableCnStatsContribution
    ).toBe(false)
  })
  it('aborts an ongoing base sync on entering a game and starts no further mirror requests', async () => {
    const s = await setup()
    s.prefs.enableCnStatsOverlay = false
    await s.service.init()
    const fetcher = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        })
    )
    stubLegacyCnFetch(fetcher)
    const sync = s.service.checkAndSync()
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    s.block()
    await sync
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await s.service.checkAndSync(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
