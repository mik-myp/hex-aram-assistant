import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
const paths = vi.hoisted(() => ({ directory: '' }))
vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd(), getPath: () => paths.directory } }))
import { DataSyncService } from '../src/main/data/syncService'
import { CnOverlayClient } from '../src/main/data/cnOverlayClient'
import { DEFAULT_USER_PREFERENCES, parseConfigBackupJson } from '../src/shared/configSchema'
import { parseCnStatsEndpoint } from '../src/shared/cnStatsEndpoint'
import { cnOverlay } from './helpers/cnStatsFixtures'

afterEach(async () => { vi.unstubAllGlobals(); if (paths.directory) await rm(paths.directory, { recursive: true, force: true }) })
async function setup() {
  paths.directory = await mkdtemp(join(tmpdir(), 'cn-sync-'))
  const prefs = { ...DEFAULT_USER_PREFERENCES, cnStatsEndpoint: 'https://stats.example.com' }
  const log = vi.fn(), updated = vi.fn(), service = new DataSyncService()
  let blocked = false
  service.configureCnStats({ directory: paths.directory, preferences: () => prefs, canSync: () => !blocked,
    development: false, onUpdated: updated, log })
  return { service, prefs, log, updated, block: () => { blocked = true; service.suspendCnStats() } }
}
describe('background overlay cache, startup and consent boundaries', () => {
  it('starts from seeds and silently tolerates unreachable and timed-out overlays', async () => {
    const s = await setup()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('Timed out', 'TimeoutError') }))
    const bundle = await s.service.init()
    await s.service.refreshCnStats()
    expect(Object.keys(bundle.heroes).length).toBeGreaterThan(100)
    expect(s.service.getBundle()).toBe(bundle)
    expect(s.log).toHaveBeenCalledTimes(1)
  })
  it('loads the local cache, never compounds it, and restores the base immediately when disabled', async () => {
    const s = await setup(), overlay = cnOverlay()
    overlay.heroAugments = { '22': [['1048', 100, 80]] }
    await writeFile(join(paths.directory, 'cn-overlay.json'), JSON.stringify(overlay))
    await writeFile(join(paths.directory, 'cn-overlay-meta.json'), JSON.stringify({ endpoint: s.prefs.cnStatsEndpoint, etag: '"cached"' }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 304 })))
    const bundle = await s.service.init(), counts = structuredClone(bundle.heroAugments['22'])
    await s.service.refreshCnStats()
    await s.service.cnPreferencesChanged()
    expect(s.service.getBundle().heroAugments['22']).toEqual(counts)
    s.prefs.enableCnStatsOverlay = false
    await s.service.cnPreferencesChanged()
    expect(s.service.getBundle().heroAugments['22']).not.toEqual(counts)
    expect(s.service.getBundle().extensionSources?.some(source => source.scope === 'cn-stats/normal/all')).toBe(false)
  })
  it('sends ETag, accepts 304 and an eight-second abort signal, and skips all network during games', async () => {
    await setup()
    const client = new CnOverlayClient(paths.directory, vi.fn()), fetcher = vi.fn<typeof fetch>()
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify(cnOverlay()), { headers: { ETag: '"first"' } }))
    fetcher.mockResolvedValueOnce(new Response(null, { status: 304 }))
    vi.stubGlobal('fetch', fetcher)
    expect(await client.refresh('https://stats.example.com', () => true, false, true)).toBe(true)
    expect(await client.refresh('https://stats.example.com', () => true, false, true)).toBe(false)
    expect(fetcher.mock.calls[1][1]?.headers).toEqual({ 'If-None-Match': '"first"' })
    expect(fetcher.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
    await client.refresh('https://stats.example.com', () => false, false, true)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(JSON.parse(await readFile(join(paths.directory, 'cn-overlay.json'), 'utf8')).patch).toBe('16.23')
    const temporary = join(paths.directory, 'cn-overlay.json.tmp')
    await writeFile(temporary, 'incomplete cache')
    await client.clear()
    await expect(readFile(temporary)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('restricts endpoints and never imports opt-in consent from backups', () => {
    expect(parseCnStatsEndpoint('http://127.0.0.1:8787', false)).toBeNull()
    expect(parseCnStatsEndpoint('http://127.0.0.1:8787', true)).toBe('http://127.0.0.1:8787')
    for (const url of ['http://example.com', 'https://user:secret@example.com', 'https://example.com/a', 'https://example.com/?key=x']) expect(parseCnStatsEndpoint(url, true)).toBeNull()
    expect(parseConfigBackupJson(JSON.stringify({ prefs: { enableCnStatsContribution: true } })).prefs.enableCnStatsContribution).toBe(false)
  })
  it('aborts an ongoing base sync on entering a game and starts no further mirror requests', async () => {
    const s = await setup()
    s.prefs.enableCnStatsOverlay = false
    await s.service.init()
    const fetcher = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    }))
    vi.stubGlobal('fetch', fetcher)
    const sync = s.service.checkAndSync()
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    s.block()
    await sync
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await s.service.checkAndSync(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
