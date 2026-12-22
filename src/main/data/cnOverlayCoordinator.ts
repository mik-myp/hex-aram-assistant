import type { SeedBundle, UserPreferences } from '@shared/types'
import type { CnStatsIndex, CnStatsSummary } from '@shared/cnStatsTypes'
import { CnOverlayClient } from './cnOverlayClient'
import { mergeCnOverlayIntoBundle } from './cnOverlayFusion'

interface Options {
  directory: string
  preferences: () => UserPreferences
  canSync: () => boolean
  development: boolean
  onUpdated: () => void
  log: (reason: string) => void
}
/** Own the unfused prior separately so refreshes and toggles cannot count CN evidence twice. */
export class CnOverlayCoordinator {
  private base: SeedBundle | null = null
  private client: CnOverlayClient | null = null
  private options: Options | null = null
  constructor(private onBundle: (bundle: SeedBundle) => void) {}
  getSeedBundle(): SeedBundle | null {
    return this.base
  }
  configure(options: Options): void {
    this.options = options
    this.client = new CnOverlayClient(options.directory, options.log)
  }
  status(): {
    overlayPatch: string | null
    overlayMatchesCount: number
    remoteSummary: CnStatsSummary | null
    remoteIndex: CnStatsIndex | null
  } {
    const overlay = this.client?.overlay
    return {
      overlayPatch: overlay?.patch ?? null,
      overlayMatchesCount: overlay?.matchesCount ?? 0,
      remoteSummary:
        this.options?.preferences().enableCnStatsOverlay === false
          ? null
          : (this.client?.remoteSummary ?? null),
      remoteIndex:
        this.options?.preferences().enableCnStatsOverlay === false
          ? null
          : (this.client?.remoteIndex ?? null)
    }
  }
  suspend(): void {
    this.client?.cancel()
  }
  canSync(): boolean {
    return this.options?.canSync() ?? true
  }
  async preferencesChanged(): Promise<void> {
    this.suspend()
    if (!this.base) return
    this.onBundle(this.base)
    await this.applyBase(this.base)
    this.options?.onUpdated()
  }
  updateMeta(meta: SeedBundle['meta']): void {
    if (this.base) this.base = { ...this.base, meta }
  }
  async clear(base: SeedBundle): Promise<void> {
    await this.client?.clear()
    this.base = base
  }
  async applyBase(base: SeedBundle): Promise<void> {
    this.base = base
    const options = this.options,
      client = this.client
    if (!options || !client || options.preferences().enableCnStatsOverlay === false) return
    const endpoint = options.preferences().cnStatsEndpoint ?? ''
    await client.load(endpoint, base.meta.patch)
    if (
      this.base !== base ||
      options.preferences().enableCnStatsOverlay === false ||
      options.preferences().cnStatsEndpoint !== endpoint
    )
      return
    this.onBundle(mergeCnOverlayIntoBundle(base, client.overlay, client.fallbackOverlay))
    void this.refresh()
  }
  async refresh(): Promise<void> {
    const options = this.options,
      client = this.client
    if (!options || !client || !this.base || options.preferences().enableCnStatsOverlay === false)
      return
    const endpoint = options.preferences().cnStatsEndpoint ?? ''
    const base = this.base
    const changed = await client.refresh(
      endpoint,
      options.canSync,
      options.development,
      false,
      base.meta.patch
    )
    if (
      changed &&
      options.canSync() &&
      options.preferences().enableCnStatsOverlay !== false &&
      options.preferences().cnStatsEndpoint === endpoint &&
      this.base === base
    ) {
      this.onBundle(mergeCnOverlayIntoBundle(base, client.overlay, client.fallbackOverlay))
      options.onUpdated()
    }
    const allowed = () =>
      options.canSync() &&
      options.preferences().enableCnStatsOverlay !== false &&
      options.preferences().cnStatsEndpoint === endpoint &&
      this.base === base
    if (allowed() && (await client.refreshSummary(endpoint, allowed, options.development)))
      options.onUpdated()
  }
}
