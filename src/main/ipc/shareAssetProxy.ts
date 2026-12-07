const ALLOWED_ASSET_HOSTS = new Set(['game.gtimg.cn', 'raw.communitydragon.org', 'ddragon.leagueoflegends.com'])
const MAX_ASSET_BYTES = 512 * 1024
const MAX_CACHE_BYTES = 16 * 1024 * 1024
const MAX_URLS = 16
const REDIRECTS = new Set([301, 302, 303, 307, 308])

export function allowedShareAssetUrl(raw: string): URL | null {
  try {
    if (raw.length > 2048) return null
    const url = new URL(raw)
    return url.protocol === 'https:' && ALLOWED_ASSET_HOSTS.has(url.hostname) &&
      !url.username && !url.password && !url.port && !url.hash ? url : null
  } catch { return null }
}

/** Only public, exact-host HTTPS GETs; redirects share one deadline and pass the same allowlist. */
export class ShareAssetProxy {
  private cache = new Map<string, string>()
  private cacheBytes = 0
  private pending = new Map<string, Promise<string | null>>()

  async fetchDataUrls(input: unknown): Promise<Record<string, string | null>> {
    if (!Array.isArray(input) || input.length > 256 || !input.every((url): url is string => typeof url === 'string' && url.length <= 2048)) return {}
    const urls = [...new Set(input)]
    if (urls.length > MAX_URLS) return Object.fromEntries(urls.map(url => [url, null]))
    return Object.fromEntries(await Promise.all(urls.map(async url => [url, await this.get(url)])))
  }

  private async get(raw: string): Promise<string | null> {
    const url = allowedShareAssetUrl(raw)
    if (!url) return null
    const key = url.href
    const hit = this.cache.get(key)
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit }
    const pending = this.pending.get(key)
    if (pending) return pending
    if (this.pending.size >= MAX_URLS) return null
    const download = this.download(url).catch(() => null).then(data => {
      if (data) this.remember(key, data)
      return data
    }).finally(() => { this.pending.delete(key) })
    this.pending.set(key, download)
    return download
  }

  private remember(key: string, data: string): void {
    this.cache.set(key, data)
    this.cacheBytes += data.length * 2
    while (this.cache.size > 120 || this.cacheBytes > MAX_CACHE_BYTES) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cacheBytes -= this.cache.get(oldest)!.length * 2
      this.cache.delete(oldest)
    }
  }

  private async download(initial: URL): Promise<string | null> {
    const signal = AbortSignal.timeout(4000)
    let url = initial
    for (let hop = 0; hop <= 2; hop++) {
      const response = await fetch(url.href, { redirect: 'manual', signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.get('Location')
        await response.body?.cancel()
        if (!location || hop === 2) return null
        const next = allowedShareAssetUrl(new URL(location, url).href)
        if (!next) return null
        url = next
        continue
      }
      const mime = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
      if (!response.ok || !mime || !/^image\/(png|jpeg|webp)$/.test(mime) ||
          Number(response.headers.get('Content-Length') ?? 0) > MAX_ASSET_BYTES) {
        await response.body?.cancel()
        return null
      }
      const reader = response.body?.getReader()
      if (!reader) return null
      const chunks: Uint8Array[] = []
      let bytes = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > MAX_ASSET_BYTES || signal.aborted) { await reader.cancel(); return null }
          chunks.push(value)
        }
        return bytes && !signal.aborted ? `data:${mime};base64,${Buffer.concat(chunks).toString('base64')}` : null
      } finally { reader.releaseLock() }
    }
    return null
  }
}
