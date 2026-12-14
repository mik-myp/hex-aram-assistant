import { cnRecord } from '@shared/cnStatsSchema'
import type { SeedBundle } from '@shared/types'
import type { LcuCredentials } from '../game/lcuCredentials'
import type { LcuAuthoritativeMatchSnapshot } from './matchHistoryStore'
import { extractLcuAuthoritativeMatch, extractLcuEogAuthoritativeMatch, readLcuLocalIdentity } from './lcuAuthoritativeMatch'
export { extractLcuAuthoritativeMatch, extractLcuEogAuthoritativeMatch } from './lcuAuthoritativeMatch'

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
const END_PHASES = new Set(['EndOfGame', 'Lobby', 'None'])
const SETTLEMENT_DELAYS_MS = [5000, 15_000, 35_000] as const
type Work = { limit: number; attempt: number; startup: boolean }
type ScanResult = { updated: number; unresolvedResult: boolean }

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
  private settlementGeneration = -1
  private recordRevision = 0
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
    if (phase && END_PHASES.has(phase) && this.sawMatch && this.settlementGeneration !== this.generation &&
        !this.timer && !this.pending) {
      this.settlementGeneration = this.generation
      this.pending = { limit: 5, attempt: 0, startup: false }
      this.schedule(SETTLEMENT_DELAYS_MS[0])
    } else if (!this.sawMatch && !this.timer && !this.pending && !this.startupDone &&
        this.startupGeneration !== this.generation) {
      this.startupGeneration = this.generation
      this.pending = { limit: 10, attempt: 0, startup: true }
    }
    if (!this.timer) void this.flush()
  }

  onLocalRecordSaved(): void {
    this.recordRevision++
    this.requestReconcile()
  }

  /** Wake after persistence or Live API teardown; unsafe phases retain the request for a later safe poll. */
  requestReconcile(): void {
    if (this.stopped) return
    this.sawMatch = true
    if (!this.allowed()) return
    this.settlementGeneration = this.generation
    this.pending = { limit: 5, attempt: 0, startup: false }
    this.schedule(0)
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

  private followUp(work: Work): boolean {
    if (work.startup || work.attempt >= SETTLEMENT_DELAYS_MS.length - 1) return false
    const attempt = work.attempt + 1
    this.pending = { limit: 5, attempt, startup: false }
    this.schedule(SETTLEMENT_DELAYS_MS[attempt])
    return true
  }

  async flush(): Promise<void> {
    if (this.running) return this.running
    if (this.timer || !this.pending || !this.allowed()) return
    const work = this.pending, generation = this.generation, revision = this.recordRevision
    this.startupGeneration = generation
    this.pending = null
    const allowed = () => generation === this.generation && this.allowed()
    this.running = (async () => {
      const hasRecords = await this.deps.hasUnverifiedRecords()
      if (!allowed()) return
      if (!hasRecords) {
        this.startupDone = true
        if (revision === this.recordRevision) this.sawMatch = false
        return
      }
      const { updated, unresolvedResult } = await this.scan(work.limit, allowed)
      if (!allowed()) return
      this.startupDone = true
      if (updated > 0) { this.deps.log(`Reconciled local matches: updated=${updated}`); this.deps.onReconciled() }
      const needsFollowup = !work.startup && (updated === 0 || unresolvedResult) &&
        await this.deps.hasUnverifiedRecords()
      if (!allowed()) return
      // A new append during this scan owns its own pending wakeup and must not be cleared or delayed.
      if (revision !== this.recordRevision) return
      if (!(needsFollowup && this.followUp(work))) this.sawMatch = false
    })().catch(() => {
      if (allowed()) {
        if (work.startup) this.startupGeneration = -1
        this.deps.log('Local match reconciliation unavailable; retaining local history')
        if (revision === this.recordRevision) this.followUp(work)
      }
    }).finally(() => {
      this.running = null
      if (this.pending && !this.timer && this.allowed()) void this.flush()
    })
    return this.running
  }

  private async scan(limit: number, allowed: () => boolean): Promise<ScanResult> {
    const credentials = this.credentials!
    const canceled: ScanResult = { updated: 0, unresolvedResult: false }
    const snapshots = new Map<string, LcuAuthoritativeMatchSnapshot>()
    if (this.phase === 'EndOfGame') {
      try {
        const raw = await this.deps.read(credentials, '/lol-end-of-game/v1/eog-stats-block')
        if (!allowed()) return canceled
        const snapshot = extractLcuEogAuthoritativeMatch(raw)
        if (snapshot) snapshots.set(snapshot.gameId ?? 'eog-without-game-id', snapshot)
      } catch {
        // EoG is optional outside its short lifetime; normal history remains authoritative.
      }
    }
    if (!allowed()) return canceled
    try {
      const identityRaw = await this.deps.read(credentials, '/lol-summoner/v1/current-summoner')
      if (!allowed()) return canceled
      const identity = readLcuLocalIdentity(identityRaw)
      const history = await this.deps.read(credentials,
        `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=${limit}`)
      if (!allowed()) return canceled
      if (!cnRecord(history) || !cnRecord(history.games) || !Array.isArray(history.games.games)) throw new Error('LCU history unavailable')
      const seen = new Set<string>()
      for (const game of history.games.games.slice(0, limit)) {
        if (!allowed()) return canceled
        if (!cnRecord(game) || game.queueId !== 2400 ||
          !(typeof game.gameId === 'string' || typeof game.gameId === 'number' && Number.isSafeInteger(game.gameId)) ||
          !/^[1-9]\d{0,19}$/.test(String(game.gameId)) || seen.has(String(game.gameId))) continue
        seen.add(String(game.gameId))
        const raw = await this.deps.read(credentials, `/lol-match-history/v1/games/${game.gameId}`)
        if (!allowed()) return canceled
        if (!cnRecord(raw)) throw new Error('LCU match detail unavailable')
        const snapshot = extractLcuAuthoritativeMatch(raw, game, identity)
        // A complete history detail supersedes EoG for the same game; distinct games remain separate.
        if (snapshot && snapshot.gameId === String(game.gameId)) snapshots.set(snapshot.gameId, snapshot)
      }
    } catch (error) {
      if (!snapshots.size) throw error
      // A delayed or temporarily unavailable history must not discard an already available EoG result.
    }
    if (!allowed()) return canceled
    const projected = [...snapshots.values()]
    const updated = projected.length ? await this.deps.reconcile(projected, this.deps.getBundle(), allowed) : 0
    return { updated, unresolvedResult: projected.some(snapshot => snapshot.result === 'unknown') }
  }
}
