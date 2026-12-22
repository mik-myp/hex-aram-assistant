import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mergeActiveKiwiAugmentRows, resolveSeedOutputDir } from '../scripts/fetch-seed-data.mjs'
import { fetchJsonWithFallback } from '../scripts/seedCatalogHelpers.mjs'

describe('Batch 5A build-time live catalog union', () => {
  const kiwi = (overrides = {}) => ({
    augmentID: 1337,
    name_cn: '尊我为王',
    mode: 'KIWI',
    level: 'kPrismatic',
    isPBE: 0,
    ...overrides
  })
  it('keeps the statistical master rows and adds only active valid KIWI metadata', () => {
    const master = { 1048: { name: '珠光护手', rarity: 'gold' } }
    const result = mergeActiveKiwiAugmentRows(master, [
      kiwi(),
      kiwi({ augmentID: 1048, name_cn: '不覆盖主表' }),
      kiwi({ augmentID: 2034, level: 'kGold' }),
      kiwi({ augmentID: 2137, level: 'kSilver' }),
      kiwi({ augmentID: 2078, level: 'kPrismatic' }),
      kiwi({ augmentID: 3176, name_cn: 'GoH_Generic_BlankName' }),
      kiwi({ augmentID: 9999, isPBE: 1 }),
      kiwi({ augmentID: 9998, isPBE: '1' }),
      kiwi({ augmentID: 9997, mode: 'CHERRY' }),
      kiwi({ augmentID: 0 }),
      kiwi({ augmentID: '01' }),
      kiwi({ augmentID: 9996, name_cn: '' })
    ])
    expect(Object.keys(result).sort()).toEqual(['1048', '1337', '2034', '2078', '2137'])
    expect(result['1048']).toBe(master['1048'])
    expect(result['1337']).toEqual({ name: '尊我为王', rarity: 'prismatic' })
    expect(result['2078'].rarity).toBe('gold')
    expect(master).not.toHaveProperty('1337')
  })
  it.each(['C:\\repo\\hex', '\\\\server\\games\\hex'])(
    'resolves seed outputs with path.win32 for %s',
    (root) => {
      const dir = resolveSeedOutputDir(path.win32.join(root, 'scripts'), path.win32)
      expect(dir).toBe(path.win32.join(root, 'resources', 'seed-data'))
      expect(path.win32.relative(root, dir).replace(/\\/g, '/')).toBe('resources/seed-data')
    }
  )

  it('retries transient connect timeouts and 5xx responses with backoff', async () => {
    const delays = []
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
    const data = await fetchJsonWithFallback(
      ['https://game.gtimg.cn/example.json'],
      {},
      {
        attemptsPerUrl: 4,
        retryDelayMs: (attempt) => attempt * 100,
        fetchImpl,
        sleep: async (ms) => {
          delays.push(ms)
        },
        warn: () => {}
      }
    )
    expect(data).toEqual({ ok: true })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(delays).toEqual([100, 200])
  })

  it('fails fast on deterministic 404 without wasting retry delays', async () => {
    const sleep = vi.fn()
    const fetchImpl = vi.fn().mockResolvedValue(new Response('', { status: 404 }))
    await expect(
      fetchJsonWithFallback(
        ['https://example.invalid/missing.json'],
        {},
        { attemptsPerUrl: 4, fetchImpl, sleep, warn: () => {} }
      )
    ).rejects.toThrow('HTTP 404')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('tries fallback mirrors within the same attempt before backing off', async () => {
    const sleep = vi.fn()
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ source: 'mirror' }))
    const data = await fetchJsonWithFallback(
      ['https://primary.invalid/data.json', 'https://mirror.invalid/data.json'],
      {},
      { attemptsPerUrl: 3, fetchImpl, sleep, warn: () => {} }
    )
    expect(data).toEqual({ source: 'mirror' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(sleep).not.toHaveBeenCalled()
  })
})
