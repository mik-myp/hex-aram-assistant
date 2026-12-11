import { cnRecord } from '@shared/cnStatsSchema'
import type { SeedBundle } from '@shared/types'
import type { LcuCredentials } from '../game/lcuCredentials'
import type { LcuAuthoritativeMatchSnapshot } from './matchHistoryStore'
import { extractLcuAuthoritativeMatch, readLcuLocalIdentity } from './lcuAuthoritativeMatch'
export { extractLcuAuthoritativeMatch } from './lcuAuthoritativeMatch'

interface ReconcilerDependencies {
  read: (credentials: LcuCredentials, path: string) => Promise<unknown>
  getBundle: () => SeedBundle | null
  reconcile: (snapshots: readonly LcuAuthoritativeMatchSnapshot[], bundle?: SeedBundle | null,
    shouldApply?: () => boolean) => Promise<number>
  hasUnverifiedRecords: () => Promise<boolean>
  isBlocked: () => boolean
  onReconciled: () => void
  log: (message: string) => void
}
const SAFE_PHASES = new Set(['None', 'Lobby', 'EndOfGame', 'PreEndOfGame', 'WaitingForStats'])
const MATCH_PHASES = new Set(['InProgress', 'Reconnect', 'PreEndOfGame', 'WaitingForStats'])
const END_PHASES = new Set(['EndOfGame', 'Lobby'])
type Work = { limit: number; followup: boolean; startup: boolean }

/** Entirely local, read-only settlement lifecycle, independent of contribution preferences. */
export class MatchHistoryReconciler {
  private phase: string | null = null
  private credentials: LcuCredentials | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private generation = 0
  private stopped = false
  private sawMatch = false
  private startupDone = false
  private startupGeneration = -1
  private pending: Work | null = null
  private running: Promise<void> | null = null
  constructor(private deps: ReconcilerDependencies) {}

  onPhase(phase: string | null, credentials: LcuCredentials | null): void {
    const changed = phase !== this.phase
    if (this.credentials?.port !== credentials?.port || this.credentials?.token !== credentials?.token) this.cancel()
    this.phase = phase
    this.credentials = credentials
    if (phase && MATCH_PHASES.has(phase)) {
      this.sawMatch = true
      if (changed) this.cancel()
    }
    if (!this.allowed()) { this.cancel(); return }
    if (phase && END_PHASES.has(phase) && this.sawMatch) {
      this.sawMatch = false
      this.pending = { limit: 5, followup: true, startup: false }
      this.schedule(5000)
    } else if (!this.timer && !this.pending && !this.startupDone && this.startupGeneration !== this.generation) {
      this.startupGeneration = this.generation
      this.pending = { limit: 10, followup: false, startup: true }
    }
    if (!this.timer) void this.flush()
  }

  private allowed(): boolean {
    return !this.stopped && !!this.credentials && this.phase !== null && SAFE_PHASES.has(this.phase) && !this.deps.isBlocked()
  }
  private cancel(): void {
    this.generation++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.pending = null
  }
  suspend(): void { this.cancel() }
  stop(): void { this.stopped = true; this.cancel() }
  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer)
    const generation = this.generation
    this.timer = setTimeout(() => {
      this.timer = null
      if (generation === this.generation) void this.flush()
    }, delay)
    this.timer.unref?.()
  }

  async flush(): Promise<void> {
    if (this.running) return this.running
    if (this.timer || !this.pending || !this.allowed()) return
    const work = this.pending, generation = this.generation
    this.pending = null
    const allowed = () => generation === this.generation && this.allowed()
    this.running = (async () => {
      if (work.startup) {
        const hasRecords = await this.deps.hasUnverifiedRecords()
        if (!allowed()) return
        this.startupDone = true
        if (!hasRecords) return
      }
      this.startupDone = true
      const updated = await this.scan(work.limit, allowed)
      if (!allowed()) return
      if (updated > 0) { this.deps.log(`Reconciled local matches: updated=${updated}`); this.deps.onReconciled() }
      if (!updated && work.followup) {
        this.pending = { limit: 5, followup: false, startup: false }
        this.schedule(15_000)
      }
    })().catch(() => {
      if (allowed()) {
        this.deps.log('Local match reconciliation unavailable; retaining local history')
        if (work.followup) { this.pending = { limit: 5, followup: false, startup: false }; this.schedule(15_000) }
      }
    }).finally(() => {
      this.running = null
      if (this.pending && !this.timer && this.allowed()) void this.flush()
    })
    return this.running
  }

  private async scan(limit: number, allowed: () => boolean): Promise<number> {
    const credentials = this.credentials!
    const identityRaw = await this.deps.read(credentials, '/lol-summoner/v1/current-summoner')
    if (!allowed()) return 0
    const identity = readLcuLocalIdentity(identityRaw)
    const history = await this.deps.read(credentials,
      `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=${limit}`)
    if (!allowed()) return 0
    if (!cnRecord(history) || !cnRecord(history.games) || !Array.isArray(history.games.games)) return 0
    const snapshots: LcuAuthoritativeMatchSnapshot[] = [], seen = new Set<string>()
    for (const game of history.games.games.slice(0, limit)) {
      if (!allowed()) return 0
      if (!cnRecord(game) || game.queueId !== 2400 ||
        !(typeof game.gameId === 'string' || typeof game.gameId === 'number' && Number.isSafeInteger(game.gameId)) ||
        !/^[1-9]\d{0,19}$/.test(String(game.gameId)) || seen.has(String(game.gameId))) continue
      seen.add(String(game.gameId))
      const raw = await this.deps.read(credentials, `/lol-match-history/v1/games/${game.gameId}`)
      if (!allowed()) return 0
      const snapshot = extractLcuAuthoritativeMatch(raw, game, identity)
      if (snapshot && snapshot.gameId === String(game.gameId)) snapshots.push(snapshot)
    }
    return snapshots.length && allowed() ? this.deps.reconcile(snapshots, this.deps.getBundle(), allowed) : 0
  }
}
