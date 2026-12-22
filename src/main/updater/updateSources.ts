export const UPDATE_PROBE = {
  bytes: 64 * 1024,
  timeoutMs: 4000,
  minimumAssetSize: 1024 * 1024
} as const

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

export async function orderUpdateDownloadUrls(
  urls: readonly string[],
  options: SourceOptions
): Promise<string[]> {
  options.signal.throwIfAborted()
  const candidates = [...new Set(urls)]
  if (options.expectedSize < UPDATE_PROBE.minimumAssetSize || candidates.length < 2)
    return candidates
  const probes = await Promise.all(
    candidates.map(async (url, index) => ({ url, index, elapsed: await probeSource(url, options) }))
  )
  options.signal.throwIfAborted()
  return probes
    .sort(
      (left, right) =>
        (left.elapsed ?? Infinity) - (right.elapsed ?? Infinity) || left.index - right.index
    )
    .map((probe) => probe.url)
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
