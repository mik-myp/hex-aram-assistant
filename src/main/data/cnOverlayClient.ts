import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import { parseCnStatsIndex, parseCnStatsOverlay } from '@shared/cnStatsSchema'
import type { CnStatsOverlay } from '@shared/cnStatsTypes'
import { isAdjacentMinorPatch } from './cnOverlayFusion'
import {
  CnOverlayCache,
  CN_OVERLAY_MAX_BYTES,
  type CnSnapshot,
  type SnapshotSlot
} from './cnOverlayCache'
import { fetchCnJson } from './cnStatsHttp'
import { classifyNetworkError } from './networkError'
import { CnSummaryClient } from './cnSummaryClient'

export class CnOverlayClient {
  overlay: CnStatsOverlay | null = null
  fallbackOverlay: CnStatsOverlay | null = null
  private summary = new CnSummaryClient()
  get remoteSummary() {
    return this.summary.value
  }
  get remoteIndex() {
    return this.summary.index
  }
  refreshSummary(
    endpoint: string,
    canSync: () => boolean,
    development: boolean,
    force = false
  ): Promise<boolean> {
    return this.summary.refresh(endpoint, canSync, development, force)
  }
  private controller: AbortController | null = null
  private endpoint = ''
  private targetPatch = ''
  private inFlight: Promise<boolean> | null = null
  private requestKey = ''
  private lastAttempt = 0
  private snapshots: Partial<Record<SnapshotSlot, CnSnapshot>> = {}
  private cache: CnOverlayCache
  constructor(
    directory: string,
    private log: (reason: string) => void
  ) {
    this.cache = new CnOverlayCache(directory)
  }
  async load(endpoint: string, targetPatch = ''): Promise<void> {
    if (this.endpoint === endpoint && this.targetPatch === targetPatch) return
    this.cancel()
    this.summary.clear()
    this.endpoint = endpoint
    this.targetPatch = targetPatch
    this.overlay = null
    this.fallbackOverlay = null
    this.snapshots = {}
    this.lastAttempt = 0
    const cached = await Promise.all(
      (['legacy', 'primary', 'fallback'] as const).map(
        async (slot) => [slot, await this.cache.load(slot, endpoint, targetPatch)] as const
      )
    )
    if (this.endpoint !== endpoint || this.targetPatch !== targetPatch) return
    for (const [slot, snapshot] of cached) if (snapshot) this.snapshots[slot] = snapshot
    const primary = this.snapshots.primary?.overlay,
      fallback = this.snapshots.fallback?.overlay
    const legacy = this.snapshots.legacy?.overlay
    this.overlay = targetPatch
      ? primary?.patch === targetPatch && primary.matchesCount >= 10
        ? primary
        : legacy &&
            (legacy.patch === targetPatch || isAdjacentMinorPatch(legacy.patch, targetPatch))
          ? legacy
          : null
      : (legacy ?? null)
    this.fallbackOverlay =
      targetPatch &&
      fallback &&
      isAdjacentMinorPatch(fallback.patch, targetPatch) &&
      fallback.matchesCount >= 50
        ? fallback
        : null
  }
  cancel(): void {
    this.controller?.abort()
    this.controller = null
    this.summary.cancel()
  }
  async clear(): Promise<void> {
    this.cancel()
    this.summary.clear()
    await this.inFlight
    this.overlay = null
    this.fallbackOverlay = null
    this.snapshots = {}
    this.endpoint = ''
    this.targetPatch = ''
    this.lastAttempt = 0
    await this.cache.clear()
  }
  refresh(
    endpoint: string,
    canSync: () => boolean,
    development: boolean,
    force = false,
    targetPatch = ''
  ): Promise<boolean> {
    const origin = parseCnStatsEndpoint(endpoint, development)
    if (!origin || new URL(origin).hostname.endsWith('.invalid') || !canSync())
      return Promise.resolve(false)
    if (this.inFlight) {
      if (this.requestKey === `${origin}|${targetPatch}`) return this.inFlight
      this.cancel()
      return this.inFlight.then(() =>
        this.refresh(origin, canSync, development, force, targetPatch)
      )
    }
    if (
      this.endpoint === origin &&
      this.targetPatch === targetPatch &&
      !force &&
      Date.now() - this.lastAttempt < 1_800_000
    )
      return Promise.resolve(false)
    this.requestKey = `${origin}|${targetPatch}`
    const work = this.download(origin, targetPatch, canSync)
      .catch((error: unknown) => {
        this.lastAttempt = Date.now() - 1_500_000
        if (canSync() && this.endpoint === origin && this.targetPatch === targetPatch)
          this.log(classifyNetworkError(error))
        return false
      })
      .finally(() => {
        if (this.inFlight === work) this.inFlight = null
      })
    this.inFlight = work
    return work
  }
  private async download(
    endpoint: string,
    targetPatch: string,
    canSync: () => boolean
  ): Promise<boolean> {
    await this.load(endpoint, targetPatch)
    this.lastAttempt = Date.now()
    if (!canSync() || this.endpoint !== endpoint || this.targetPatch !== targetPatch) return false
    const controller = (this.controller = new AbortController())
    const allowed = () =>
      !controller.signal.aborted &&
      this.controller === controller &&
      canSync() &&
      this.endpoint === endpoint &&
      this.targetPatch === targetPatch
    const request = (path: string, max: number, etag = '') =>
      fetchCnJson(
        `${endpoint}/api/v1/stats/${path}`,
        max,
        AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        allowed,
        etag
      )
    const snapshot = async (
      slot: SnapshotSlot,
      path: string,
      expectedPatch?: string
    ): Promise<CnStatsOverlay | null> => {
      const prior = this.snapshots[slot]
      const response = await request(
        path,
        CN_OVERLAY_MAX_BYTES,
        prior?.path === path ? prior.etag : ''
      )
      if (response.status === 304) {
        if (!prior || prior.path !== path) throw new Error('Unexpected overlay 304')
        return prior.overlay
      }
      if (response.status === 404) return null
      const overlay = parseCnStatsOverlay(response.raw)
      if (!overlay || (expectedPatch && overlay.patch !== expectedPatch))
        throw new Error('Invalid overlay schema or patch')
      if (
        slot === 'legacy' &&
        overlay.matchesCount < 10 &&
        this.overlay &&
        this.overlay.matchesCount >= 100 &&
        isAdjacentMinorPatch(this.overlay.patch, overlay.patch)
      )
        return this.overlay
      const next = { overlay, path, etag: response.etag }
      await this.cache.save(slot, endpoint, targetPatch, next, allowed)
      if (!allowed()) return null
      this.snapshots[slot] = next
      return overlay
    }
    const response = await request('index.json', 16 * 1024)
    let primary: CnStatsOverlay | null,
      fallback: CnStatsOverlay | null = null
    if (response.status === 404) primary = await snapshot('legacy', 'latest.json')
    else {
      const index = parseCnStatsIndex(response.raw)
      if (!index) throw new Error('Invalid stats index')
      const patch = targetPatch || index.activePatch
      const current = index.patches.find((row) => row.patch === patch)
      const previous = index.patches.find((row) => isAdjacentMinorPatch(row.patch, patch))
      primary =
        current && current.matchesCount >= 10
          ? await snapshot('primary', `${patch}/cn-overlay.json`, patch)
          : null
      if (previous && previous.matchesCount >= 50 && (current?.matchesCount ?? 0) < 300) {
        fallback = await snapshot('fallback', `${previous.patch}/cn-overlay.json`, previous.patch)
      }
    }
    if (!allowed()) return false
    // Retired snapshots must also retire on disk, so a restart cannot resurrect their old ETags.
    const retired: SnapshotSlot[] = response.status === 404 ? ['primary', 'fallback'] : ['legacy']
    if (response.status !== 404) {
      if (!primary) retired.push('primary')
      if (!fallback) retired.push('fallback')
    }
    for (const slot of retired) {
      await this.cache.remove(slot)
      if (!allowed()) return false
      delete this.snapshots[slot]
    }
    const changed =
      JSON.stringify([this.overlay, this.fallbackOverlay]) !== JSON.stringify([primary, fallback])
    this.overlay = primary
    this.fallbackOverlay = fallback
    return changed
  }
}
