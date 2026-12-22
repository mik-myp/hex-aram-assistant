export const UPDATE_PROBE = {
  bytes: 128 * 1024,
  timeoutMs: 4000,
  settleGraceMs: 600,
  minimumAssetSize: 1024 * 1024
} as const

export interface OrderedUpdateSource {
  url: string
  supportsRange: boolean
}

interface SourceOptions {
  expectedSize: number
  userAgent: string
  signal: AbortSignal
}

async function probeSource(url: string, options: SourceOptions): Promise<number | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPDATE_PROBE.timeoutMs)
  const signal = AbortSignal.any([options.signal, controller.signal])
  const startedAt = performance.now()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const response = await fetch(url, {
      headers: {
        Range: `bytes=0-${UPDATE_PROBE.bytes - 1}`,
        'Accept-Encoding': 'identity',
        'User-Agent': options.userAgent
      },
      signal,
      redirect: 'follow',
      credentials: 'omit'
    })
    if (
      response.status !== 206 ||
      response.headers.get('content-range') !==
        `bytes 0-${UPDATE_PROBE.bytes - 1}/${options.expectedSize}` ||
      !response.body
    ) {
      await response.body?.cancel()
      return null
    }
    reader = response.body.getReader()
    let received = 0
    while (received < UPDATE_PROBE.bytes) {
      const chunk = await reader.read()
      if (chunk.done) break
      received += chunk.value.byteLength
    }
    return received === UPDATE_PROBE.bytes ? performance.now() - startedAt : null
  } catch {
    return null
  } finally {
    controller.abort()
    clearTimeout(timer)
    if (reader) {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}

/**
 * Probes candidate sources in parallel and cuts off slow/blocked stragglers shortly after the
 * first healthy Range source responds, avoiding 4s stalls when GitHub is unreachable.
 */
export async function orderUpdateDownloadSources(
  urls: readonly string[],
  options: SourceOptions
): Promise<OrderedUpdateSource[]> {
  options.signal.throwIfAborted()
  const candidates = [...new Set(urls)]
  if (options.expectedSize < UPDATE_PROBE.minimumAssetSize || candidates.length < 2) {
    return candidates.map((url) => ({ url, supportsRange: true }))
  }
  const raceCutoff = new AbortController()
  const probeSignal = AbortSignal.any([options.signal, raceCutoff.signal])
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  try {
    const probes = await Promise.all(
      candidates.map(async (url, index) => {
        const elapsed = await probeSource(url, { ...options, signal: probeSignal })
        if (elapsed !== null && settleTimer === undefined && !raceCutoff.signal.aborted) {
          settleTimer = setTimeout(() => raceCutoff.abort(), UPDATE_PROBE.settleGraceMs)
        }
        return { url, index, elapsed }
      })
    )
    options.signal.throwIfAborted()
    return probes
      .sort(
        (left, right) =>
          (left.elapsed ?? Infinity) - (right.elapsed ?? Infinity) || left.index - right.index
      )
      .map((probe) => ({ url: probe.url, supportsRange: probe.elapsed !== null }))
  } finally {
    clearTimeout(settleTimer)
    raceCutoff.abort()
  }
}

export async function orderUpdateDownloadUrls(
  urls: readonly string[],
  options: SourceOptions
): Promise<string[]> {
  return (await orderUpdateDownloadSources(urls, options)).map((source) => source.url)
}

export function updateDownloadSourceLabel(url: string, mirrorEndpoint: string): string {
  let source: URL
  try {
    source = new URL(url)
  } catch {
    return '下载源'
  }
  if ((source.protocol !== 'https:' && source.protocol !== 'http:') || !source.hostname)
    return '下载源'
  const fallback = source.hostname === 'github.com' ? 'GitHub' : source.hostname
  try {
    return source.origin === new URL(mirrorEndpoint).origin ? '官方镜像' : fallback
  } catch {
    return fallback
  }
}
