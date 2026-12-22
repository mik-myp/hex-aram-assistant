import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  orderUpdateDownloadSources,
  orderUpdateDownloadUrls,
  UPDATE_PROBE,
  updateDownloadSourceLabel
} from '../src/main/updater/updateSources'

const options = () => ({
  expectedSize: 2 * 1024 * 1024,
  userAgent: 'HexBuddy-test',
  signal: new AbortController().signal
})
const rangeHeaders = {
  'content-range': `bytes 0-${UPDATE_PROBE.bytes - 1}/${options().expectedSize}`
}
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('update source selection', () => {
  it('orders complete range probes by elapsed transfer time and keeps unavailable sources as fallbacks', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async (url: string, request: RequestInit) => {
      expect(request.headers).toMatchObject({
        Range: `bytes=0-${UPDATE_PROBE.bytes - 1}`,
        'Accept-Encoding': 'identity'
      })
      await new Promise((resolve) => setTimeout(resolve, url.includes('fast') ? 20 : 100))
      return new Response(new Uint8Array(UPDATE_PROBE.bytes), {
        status: url.includes('unsupported') ? 200 : 206,
        headers: rangeHeaders
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const pending = orderUpdateDownloadUrls(
      [
        'https://slow.test/file',
        'https://fast.test/file',
        'https://unsupported.test/file',
        'https://fast.test/file'
      ],
      options()
    )
    await vi.advanceTimersByTimeAsync(200)
    expect(await pending).toEqual([
      'https://fast.test/file',
      'https://slow.test/file',
      'https://unsupported.test/file'
    ])
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    [206, rangeHeaders, UPDATE_PROBE.bytes - 1],
    [206, rangeHeaders, UPDATE_PROBE.bytes + 1],
    [206, { 'content-range': 'bytes 0-65535/1' }, UPDATE_PROBE.bytes],
    [404, rangeHeaders, UPDATE_PROBE.bytes]
  ])(
    'keeps invalid probe responses in their original fallback order (%s, %s, %s)',
    async (status, headers, size) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(new Uint8Array(size), { status, headers }))
      )
      const urls = ['https://first.test/file', 'https://second.test/file']
      expect(await orderUpdateDownloadUrls(urls, options())).toEqual(urls)
    }
  )

  it('bounds stalled probe bodies and cleans timers and streams', async () => {
    vi.useFakeTimers()
    const cancel = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (_url: string, request: RequestInit) =>
          new Response(
            new ReadableStream({
              start(controller) {
                request.signal?.addEventListener('abort', () => controller.close(), { once: true })
              },
              cancel
            }),
            { status: 206, headers: rangeHeaders }
          )
      )
    )
    const urls = ['https://first.test/file', 'https://second.test/file']
    const pending = orderUpdateDownloadUrls(urls, options())
    await vi.advanceTimersByTimeAsync(UPDATE_PROBE.timeoutMs + 1)
    expect(await pending).toEqual(urls)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cuts off blocked stragglers after settleGraceMs once a fast Range mirror succeeds', async () => {
    vi.useFakeTimers()
    const stalledAborted = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, request: RequestInit) => {
        if (url.includes('fast')) {
          await new Promise((resolve) => setTimeout(resolve, 40))
          return new Response(new Uint8Array(UPDATE_PROBE.bytes), {
            status: 206,
            headers: rangeHeaders
          })
        }
        return new Promise<Response>((_resolve, reject) => {
          request.signal?.addEventListener(
            'abort',
            () => {
              stalledAborted()
              reject(new DOMException('Aborted', 'AbortError'))
            },
            { once: true }
          )
        })
      })
    )
    const pending = orderUpdateDownloadSources(
      ['https://blocked.test/file', 'https://fast.test/file'],
      options()
    )
    // Should finish well before full timeoutMs (4000ms): 40ms + settleGraceMs (600ms)
    await vi.advanceTimersByTimeAsync(40 + UPDATE_PROBE.settleGraceMs + 10)
    expect(await pending).toEqual([
      { url: 'https://fast.test/file', supportsRange: true },
      { url: 'https://blocked.test/file', supportsRange: false }
    ])
    expect(stalledAborted).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('propagates cancellation without starting probes even for a small or single-source download', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    await expect(
      orderUpdateDownloadUrls(['https://first.test/file'], {
        ...options(),
        expectedSize: 10,
        signal: controller.signal
      })
    ).rejects.toThrow('cancelled')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('skips probes for small assets and deduplicates a single source', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(
      await orderUpdateDownloadUrls(
        ['https://first.test/file', 'https://first.test/file'],
        options()
      )
    ).toEqual(['https://first.test/file'])
    const urls = ['https://first.test/file', 'https://second.test/file']
    expect(await orderUpdateDownloadUrls(urls, { ...options(), expectedSize: 10 })).toEqual(urls)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('names the official mirror consistently with normalized origins', () => {
    expect(
      updateDownloadSourceLabel(
        'https://hex.vectio.cc/downloads/setup.exe',
        'https://hex.vectio.cc/'
      )
    ).toBe('官方镜像')
    expect(
      updateDownloadSourceLabel('https://github.com/owner/repo/file.exe', 'https://hex.vectio.cc')
    ).toBe('GitHub')
    expect(updateDownloadSourceLabel('https://ghfast.top/file.exe', 'https://hex.vectio.cc')).toBe(
      'ghfast.top'
    )
  })

  it.each(['', 'not-a-url'])(
    'keeps fallback source labels when the mirror endpoint is %j',
    (mirrorEndpoint) => {
      expect(
        updateDownloadSourceLabel('https://github.com/owner/repo/file.exe', mirrorEndpoint)
      ).toBe('GitHub')
      expect(updateDownloadSourceLabel('https://fallback.test/file.exe', mirrorEndpoint)).toBe(
        'fallback.test'
      )
    }
  )

  it.each(['', 'not-a-url'])('safely labels an invalid download URL %j', (url) => {
    expect(updateDownloadSourceLabel(url, 'https://hex.vectio.cc')).toBe('下载源')
  })

  it('does not expose an empty source label for URLs without an HTTP host', () => {
    expect(updateDownloadSourceLabel('javascript:alert(1)', 'https://hex.vectio.cc')).toBe('下载源')
  })
})
