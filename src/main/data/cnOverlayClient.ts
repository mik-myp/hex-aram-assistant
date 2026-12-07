import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import { cnRecord, parseCnStatsOverlay } from '@shared/cnStatsSchema'
import type { CnStatsOverlay } from '@shared/cnStatsTypes'
import { isAdjacentMinorPatch } from './cnOverlayFusion'
import { classifyNetworkError } from './networkError'
import { CnSummaryClient } from './cnSummaryClient'

const MAX_BYTES = 8 * 1024 * 1024
export class CnOverlayClient {
  overlay: CnStatsOverlay | null = null
  private summary = new CnSummaryClient()
  get remoteSummary() { return this.summary.value }
  refreshSummary(endpoint: string, canSync: () => boolean, development: boolean, force = false): Promise<boolean> {
    return this.summary.refresh(endpoint, canSync, development, force)
  }
  private etag = ''
  private controller: AbortController | null = null
  private endpoint = ''
  private inFlight: Promise<boolean> | null = null
  private lastAttempt = 0
  constructor(private directory: string, private log: (reason: string) => void) {}
  async load(endpoint: string): Promise<void> {
    if (this.endpoint === endpoint) return
    this.cancel()
    this.summary.clear()
    this.endpoint = endpoint
    this.overlay = null
    this.etag = ''
    this.lastAttempt = 0
    try {
      const meta: unknown = JSON.parse(await readFile(join(this.directory, 'cn-overlay-meta.json'), 'utf-8'))
      if (!cnRecord(meta) || meta.endpoint !== endpoint) return
      const path = join(this.directory, 'cn-overlay.json')
      if ((await stat(path)).size > MAX_BYTES) return
      const overlay = parseCnStatsOverlay(JSON.parse(await readFile(path, 'utf-8')))
      if (this.endpoint !== endpoint) return
      this.overlay = overlay
      if (this.overlay && typeof meta.etag === 'string' && meta.etag.length < 256) this.etag = meta.etag
    } catch { /* A cache is optional; seed data remains available. */ }
  }
  cancel(): void { this.controller?.abort(); this.controller = null; this.summary.cancel() }
  async clear(): Promise<void> {
    this.cancel()
    this.summary.clear()
    await this.inFlight
    this.overlay = null
    this.etag = ''
    this.endpoint = ''
    await Promise.all(['cn-overlay.json', 'cn-overlay-meta.json'].flatMap(name => [name, `${name}.tmp`])
      .map(name => rm(join(this.directory, name), { force: true })))
  }
  refresh(endpoint: string, canSync: () => boolean, development: boolean, force = false): Promise<boolean> {
    if (this.inFlight) return this.inFlight
    if (!canSync() || (!force && Date.now() - this.lastAttempt < 1_800_000)) return Promise.resolve(false)
    const origin = parseCnStatsEndpoint(endpoint, development)
    if (!origin || new URL(origin).hostname.endsWith('.invalid')) return Promise.resolve(false)
    this.lastAttempt = Date.now()
    this.inFlight = this.download(origin, canSync).catch((error: unknown) => {
      this.lastAttempt = Date.now() - 1_500_000
      if (canSync()) this.log(classifyNetworkError(error))
      return false
    }).finally(() => { this.inFlight = null })
    return this.inFlight
  }
  private async download(endpoint: string, canSync: () => boolean): Promise<boolean> {
    await this.load(endpoint)
    if (!canSync()) return false
    const controller = this.controller = new AbortController()
    const allowed = () => !controller.signal.aborted && canSync() && this.endpoint === endpoint
    const res = await fetch(`${endpoint}/api/v1/stats/latest.json`, { headers: this.etag ? { 'If-None-Match': this.etag } : {},
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]), redirect: 'error' })
    if (!allowed() || res.status === 304) return false
    if (!res.ok) throw Object.assign(new Error('Overlay unavailable'), { status: res.status })
    if (Number(res.headers.get('Content-Length') ?? 0) > MAX_BYTES) throw new Error('Overlay too large')
    const reader = res.body?.getReader()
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
    const overlay = parseCnStatsOverlay(JSON.parse(Buffer.concat(chunks).toString('utf-8')))
    if (!overlay || !allowed()) return false
    // Keep the usable previous-patch prior until the new snapshot reaches its activation threshold.
    if (overlay.matchesCount < 10 && this.overlay && this.overlay.matchesCount >= 100 &&
      isAdjacentMinorPatch(this.overlay.patch, overlay.patch)) return false
    const etag = res.headers.get('ETag') ?? ''
    await mkdir(this.directory, { recursive: true })
    await writeFile(join(this.directory, 'cn-overlay.json.tmp'), JSON.stringify(overlay))
    if (!allowed()) return false
    await rename(join(this.directory, 'cn-overlay.json.tmp'), join(this.directory, 'cn-overlay.json'))
    await writeFile(join(this.directory, 'cn-overlay-meta.json.tmp'), JSON.stringify({ endpoint, etag }))
    if (!allowed()) return false
    await rename(join(this.directory, 'cn-overlay-meta.json.tmp'), join(this.directory, 'cn-overlay-meta.json'))
    this.overlay = overlay
    this.etag = etag
    return true
  }
}
