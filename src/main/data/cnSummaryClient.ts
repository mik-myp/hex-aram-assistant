import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import { parseCnStatsIndex, parseCnStatsSummary } from '@shared/cnStatsSchema'
import type { CnStatsIndex, CnStatsSummary } from '@shared/cnStatsTypes'
import { fetchCnJson } from './cnStatsHttp'

/** Optional public counters, isolated from recommendation evidence and anonymous uploads. */
export class CnSummaryClient {
  value: CnStatsSummary | null = null
  index: CnStatsIndex | null = null
  private endpoint = ''
  private etags = { index: '', summary: '' }
  private legacyValue: CnStatsSummary | null = null
  private lastAttempt = 0
  private controller: AbortController | null = null
  private inFlight: Promise<boolean> | null = null

  cancel(): void {
    this.controller?.abort()
    this.controller = null
  }
  clear(): void {
    this.cancel()
    this.endpoint = ''
    this.etags = { index: '', summary: '' }
    this.value = null
    this.index = null
    this.legacyValue = null
    this.lastAttempt = 0
    this.inFlight = null
  }
  refresh(
    endpoint: string,
    canSync: () => boolean,
    development: boolean,
    force = false
  ): Promise<boolean> {
    const origin = parseCnStatsEndpoint(endpoint, development)
    if (this.endpoint !== (origin ?? '')) {
      this.clear()
      this.endpoint = origin ?? ''
    }
    if (!origin || new URL(origin).hostname.endsWith('.invalid') || !canSync())
      return Promise.resolve(false)
    if (this.inFlight) return this.inFlight
    if (!force && Date.now() - this.lastAttempt < 1_800_000) return Promise.resolve(false)
    this.lastAttempt = Date.now()
    const request = this.download(origin, canSync)
      .catch(() => {
        if (this.endpoint === origin) this.lastAttempt = Date.now() - 1_500_000
        return false
      })
      .finally(() => {
        if (this.inFlight === request) this.inFlight = null
      })
    this.inFlight = request
    return request
  }
  private async download(origin: string, canSync: () => boolean): Promise<boolean> {
    const controller = (this.controller = new AbortController())
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    const allowed = () =>
      !signal.aborted && this.controller === controller && this.endpoint === origin && canSync()
    const before = JSON.stringify([this.value, this.index])
    const response = await fetchCnJson(
      `${origin}/api/v1/stats/index.json`,
      16 * 1024,
      signal,
      allowed,
      this.etags.index
    )
    if (!allowed()) return false
    if (response.status === 304) {
      if (!this.index) throw new Error('Unexpected index 304')
      return false
    }
    if (response.status !== 404) {
      const index = parseCnStatsIndex(response.raw)
      if (!index) throw new Error('Invalid stats index')
      const active = index.patches.find((row) => row.patch === index.activePatch)!
      this.index = index
      this.value = { schemaVersion: 1, ...active }
      this.etags.index = response.etag
    } else {
      const legacy = await fetchCnJson(
        `${origin}/api/v1/stats/summary.json`,
        16 * 1024,
        signal,
        allowed,
        this.etags.summary
      )
      if (!allowed()) return false
      if (legacy.status === 304) {
        if (!this.legacyValue) throw new Error('Unexpected summary 304')
        this.value = this.legacyValue
        this.index = null
        this.etags.index = ''
        return before !== JSON.stringify([this.value, this.index])
      }
      if (legacy.status === 404) {
        this.value = null
        this.legacyValue = null
        this.etags.summary = ''
        this.lastAttempt = Date.now() - 1_500_000
      } else {
        const summary = parseCnStatsSummary(legacy.raw)
        if (!summary) throw new Error('Invalid stats summary')
        this.value = summary
        this.legacyValue = summary
        this.etags.summary = legacy.etag
      }
      this.index = null
      this.etags.index = ''
    }
    return before !== JSON.stringify([this.value, this.index])
  }
}
