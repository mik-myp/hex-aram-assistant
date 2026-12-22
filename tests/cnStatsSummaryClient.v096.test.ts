import { stubLegacyCnFetch } from './helpers/legacyCnServer'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CnOverlayClient } from '../src/main/data/cnOverlayClient'
import { CnOverlayCoordinator } from '../src/main/data/cnOverlayCoordinator'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { cnSummary } from './helpers/phase2Fixtures'
import { cnOverlay, seedPatch } from './helpers/cnStatsFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

const endpoint = 'https://stats.example.com'
let directory = ''
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (directory) await rm(directory, { recursive: true, force: true })
})
function client() {
  return new CnOverlayClient('', vi.fn())
}

describe('v0.9.6 optional summary client', () => {
  it('fetches validated public counters, sends ETag, and retains them on 304', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout'),
      c = client()
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(cnSummary()), { headers: { ETag: '"s1"' } })
      )
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
    stubLegacyCnFetch(fetcher)
    expect(await c.refreshSummary(endpoint, () => true, false, true)).toBe(true)
    expect(c.remoteSummary).toEqual(cnSummary())
    expect(await c.refreshSummary(endpoint, () => true, false, true)).toBe(false)
    expect(c.remoteSummary?.matchesCount).toBe(30)
    expect(fetcher.mock.calls[0][0]).toBe(`${endpoint}/api/v1/stats/summary.json`)
    expect(fetcher.mock.calls[1][1]?.headers).toEqual({ 'If-None-Match': '"s1"' })
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('error')
    expect(timeout).toHaveBeenCalledWith(8000)
    console.log('SUMMARY_MATRIX=success:30matches;304:retained;deadline:8000ms')
  })
  it('starts no network when canSync is false or endpoint is invalid', async () => {
    const c = client(),
      fetcher = vi.fn()
    stubLegacyCnFetch(fetcher)
    for (const url of [
      endpoint,
      'http://example.com',
      'https://user:secret@example.com',
      'https://placeholder.invalid'
    ]) {
      expect(await c.refreshSummary(url, () => false, false, true)).toBe(false)
    }
    expect(await c.refreshSummary('http://example.com', () => true, false, true)).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
    expect(c.remoteSummary).toBeNull()
    console.log('SUMMARY_MATRIX=canSync(false):0requests')
  })
  it('coalesces concurrent requests and aborts a response when entering a game', async () => {
    const c = client()
    let allowed = true
    const fetcher = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        })
    )
    stubLegacyCnFetch(fetcher)
    const first = c.refreshSummary(endpoint, () => allowed, false, true)
    expect(c.refreshSummary(endpoint, () => allowed, false, true)).toBe(first)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    allowed = false
    c.cancel()
    expect(await first).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(c.remoteSummary).toBeNull()
  })
  it('keeps a previous valid summary on network failure but clears stale counters at a different endpoint or 404', async () => {
    const c = client(),
      fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(JSON.stringify(cnSummary()), { headers: { ETag: '"old"' } })
        )
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(cnSummary())))
    stubLegacyCnFetch(fetcher)
    await c.refreshSummary(endpoint, () => true, false, true)
    await c.refreshSummary(endpoint, () => true, false, true)
    expect(c.remoteSummary?.matchesCount).toBe(30)
    await c.refreshSummary(endpoint, () => true, false, true)
    expect(c.remoteSummary).toBeNull()
    await c.refreshSummary('https://other.example.com', () => true, false, true)
    expect(fetcher.mock.calls[3][1]?.headers).toEqual({})
  })
  it.each(['header', 'stream', 'invalid', 'extra-field', 'malformed'])(
    'rejects untrusted %s summary without touching overlay',
    async (kind) => {
      const c = client()
      c.overlay = cnOverlay()
      const body =
        kind === 'stream'
          ? ' '.repeat(16 * 1024 + 1)
          : kind === 'invalid'
            ? JSON.stringify({ ...cnSummary(), matchesCount: -1 })
            : kind === 'extra-field'
              ? JSON.stringify({ ...cnSummary(), nickname: 'private' })
              : kind === 'malformed'
                ? '{ broken'
                : JSON.stringify(cnSummary())
      stubLegacyCnFetch(
        vi.fn(
          async () =>
            new Response(body, { headers: kind === 'header' ? { 'Content-Length': '16385' } : {} })
        )
      )
      expect(await c.refreshSummary(endpoint, () => true, false, true)).toBe(false)
      expect(c.remoteSummary).toBeNull()
      expect(c.overlay?.matchesCount).toBe(cnOverlay().matchesCount)
    }
  )
  it('still fuses a good overlay when summary returns 404', async () => {
    directory = await mkdtemp(join(tmpdir(), 'hb-summary-'))
    const onBundle = vi.fn(),
      log = vi.fn(),
      coordinator = new CnOverlayCoordinator(onBundle)
    coordinator.configure({
      directory,
      canSync: () => true,
      development: false,
      log,
      onUpdated: vi.fn(),
      preferences: () => ({ ...DEFAULT_USER_PREFERENCES, cnStatsEndpoint: endpoint })
    })
    const fetcher = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('summary.json')
        ? new Response(null, { status: 404 })
        : new Response(JSON.stringify(cnOverlay()))
    )
    stubLegacyCnFetch(fetcher)
    await coordinator.applyBase(readSeedBundle())
    await coordinator.refresh()
    expect(coordinator.status()).toMatchObject({ overlayPatch: seedPatch, remoteSummary: null })
    expect(
      onBundle.mock.calls
        .at(-1)?.[0]
        .extensionSources?.some((s: { scope: string }) => s.scope === 'cn-stats/normal/all')
    ).toBe(true)
    expect(log).not.toHaveBeenCalled()
    console.log('SUMMARY_MATRIX=404:null;overlay:fused;logs:0')
  })
})
