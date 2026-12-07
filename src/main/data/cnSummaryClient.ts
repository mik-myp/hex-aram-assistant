import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import { parseCnStatsSummary } from '@shared/cnStatsSchema'
import type { CnStatsSummary } from '@shared/cnStatsTypes'

const MAX_BYTES = 16 * 1024

/** Optional public counters, isolated from recommendation evidence and anonymous uploads. */
export class CnSummaryClient {
  value: CnStatsSummary | null = null
  private endpoint = ''
  private etag = ''
  private lastAttempt = 0
  private controller: AbortController | null = null
  private inFlight: Promise<boolean> | null = null

  cancel(): void { this.controller?.abort(); this.controller = null }
  clear(): void {
    this.cancel()
    this.endpoint = ''; this.etag = ''; this.value = null; this.lastAttempt = 0; this.inFlight = null
  }
  refresh(endpoint: string, canSync: () => boolean, development: boolean, force = false): Promise<boolean> {
    const origin = parseCnStatsEndpoint(endpoint, development)
    if (this.endpoint !== (origin ?? '')) { this.clear(); this.endpoint = origin ?? '' }
    if (!origin || new URL(origin).hostname.endsWith('.invalid') || !canSync()) return Promise.resolve(false)
    if (this.inFlight) return this.inFlight
    if (!force && Date.now() - this.lastAttempt < 1_800_000) return Promise.resolve(false)
    this.lastAttempt = Date.now()
    const request = this.download(origin, canSync).catch(() => {
      // Optional public progress stays quiet and retries after five minutes on failure.
      if (this.endpoint === origin) this.lastAttempt = Date.now() - 1_500_000
      return false
    }).finally(() => { if (this.inFlight === request) this.inFlight = null })
    this.inFlight = request
    return request
  }
  private async download(origin: string, canSync: () => boolean): Promise<boolean> {
    const controller = this.controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    const allowed = () => !signal.aborted && this.controller === controller && this.endpoint === origin && canSync()
    const response = await fetch(`${origin}/api/v1/stats/summary.json`, {
      headers: this.etag ? { 'If-None-Match': this.etag } : {}, signal, redirect: 'error', credentials: 'omit'
    })
    if (!allowed() || response.status === 304) { await response.body?.cancel(); return false }
    if (response.status === 404) {
      await response.body?.cancel()
      const changed = this.value !== null
      this.value = null; this.etag = ''
      this.lastAttempt = Date.now() - 1_500_000
      return changed
    }
    if (!response.ok || Number(response.headers.get('Content-Length') ?? 0) > MAX_BYTES) {
      await response.body?.cancel()
      throw new Error('Summary unavailable')
    }
    const reader = response.body?.getReader()
    if (!reader) return false
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > MAX_BYTES || !allowed()) { await reader.cancel(); return false }
        chunks.push(value)
      }
    } finally { reader.releaseLock() }
    const summary = parseCnStatsSummary(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    if (!summary || !allowed()) return false
    const changed = JSON.stringify(this.value) !== JSON.stringify(summary)
    this.value = summary
    const etag = response.headers.get('ETag') ?? ''
    this.etag = etag.length <= 256 ? etag : ''
    return changed
  }
}
