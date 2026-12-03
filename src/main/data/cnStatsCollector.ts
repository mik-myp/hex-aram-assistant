import { cnRecord } from '@shared/cnStatsSchema'
import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import type { UserPreferences } from '@shared/types'
import type { LcuCredentials } from '../game/lcuCredentials'
import { CnStatsState } from './cnStatsState'
import { sanitizeLcuMatchDetail } from './cnStatsSanitizer'

interface CollectorDependencies {
  statePath: string | (() => string)
  preferences: () => UserPreferences
  read: (credentials: LcuCredentials, path: string) => Promise<unknown>
  fetch?: typeof fetch
  development?: boolean | (() => boolean)
  networkBlocked?: () => boolean
  log: (message: string) => void
}
const SAFE_PHASES = new Set(['None', 'Lobby', 'EndOfGame', 'PreEndOfGame', 'WaitingForStats'])
const END_PHASES = new Set(['EndOfGame', 'Lobby'])
const MATCH_PHASES = new Set(['InProgress', 'Reconnect', 'PreEndOfGame', 'WaitingForStats'])

export class CnStatsCollector {
  readonly state: CnStatsState
  private phase: string | null = null
  private credentials: LcuCredentials | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending = 0
  private running: Promise<void> | null = null
  private controller: AbortController | null = null
  private generation = 0
  private stopped = false
  private sawMatch = false
  constructor(private deps: CollectorDependencies) { this.state = new CnStatsState(deps.statePath) }
  async init(): Promise<void> {
    await this.state.load()
    if (this.deps.preferences().enableCnStatsContribution === true) this.pending = 10
  }
  canSync(): boolean { return !this.stopped && !this.deps.networkBlocked?.() && this.phase !== null && SAFE_PHASES.has(this.phase) }
  onPhase(phase: string | null, credentials: LcuCredentials | null): void {
    const old = this.phase
    this.phase = !credentials && phase === null ? 'None' : phase
    this.credentials = credentials
    if (phase && MATCH_PHASES.has(phase)) this.sawMatch = true
    if (!this.canSync()) this.cancel()
    if (phase && phase !== old && END_PHASES.has(phase) && this.sawMatch) {
      this.sawMatch = false
      if (this.deps.preferences().enableCnStatsContribution === true) {
        this.pending = Math.max(this.pending, 3)
        this.timer = setTimeout(() => { this.timer = null; void this.flush() }, 6000)
        this.timer.unref?.()
      }
    }
    if (!this.timer && this.canSync()) void this.flush()
  }
  preferencesChanged(previous: UserPreferences): void {
    const prefs = this.deps.preferences()
    if (prefs.enableCnStatsContribution !== true || prefs.cnStatsEndpoint !== previous.cnStatsEndpoint) this.cancel()
    if (prefs.enableCnStatsContribution === true && (previous.enableCnStatsContribution !== true || prefs.cnStatsEndpoint !== previous.cnStatsEndpoint)) {
      this.pending = 10
      void this.flush()
    }
  }
  private cancel(): void {
    this.generation++
    this.controller?.abort()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
  stop(): void { this.stopped = true; this.cancel() }
  suspend(): void { this.cancel() }
  async clear(): Promise<void> {
    this.cancel()
    this.pending = 0
    await this.running
    await this.state.clear()
  }
  async flush(): Promise<void> {
    if (this.running) return this.running
    if (!this.pending || !this.canSync() || !this.credentials || this.deps.preferences().enableCnStatsContribution !== true) return
    const limit = this.pending
    this.pending = 0
    this.running = this.scan(limit).catch(() => {
      if (this.canSync() && this.deps.preferences().enableCnStatsContribution === true) this.deps.log('匿名统计采集暂不可用，已静默跳过')
    }).finally(() => { this.running = null })
    return this.running
  }
  private async scan(limit: number): Promise<void> {
    const generation = this.generation, credentials = this.credentials!
    const prefs = this.deps.preferences()
    const development = typeof this.deps.development === 'function' ? this.deps.development() : this.deps.development
    const endpoint = parseCnStatsEndpoint(prefs.cnStatsEndpoint, development)
    if (!endpoint || new URL(endpoint).hostname.endsWith('.invalid')) return
    const allowed = () => this.generation === generation && this.canSync() &&
      this.deps.preferences().enableCnStatsContribution === true && this.deps.preferences().cnStatsEndpoint === prefs.cnStatsEndpoint
    this.state.ensureInstallId()
    await this.state.save()
    if (!allowed()) return
    const history = await this.deps.read(credentials,
      `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=${limit}`)
    if (!allowed() || !cnRecord(history) || !cnRecord(history.games) || !Array.isArray(history.games.games)) return
    for (const game of history.games.games.slice(0, limit)) {
      if (!allowed()) return
      if (!cnRecord(game) || game.queueId !== 2400 || !/^[1-9]\d{0,19}$/.test(String(game.gameId))) continue
      const raw = await this.deps.read(credentials, `/lol-match-history/v1/games/${game.gameId}`)
      if (!allowed()) return
      const match = sanitizeLcuMatchDetail(raw)
      if (!match) continue
      this.state.value.lastPreviewMatch = match
      await this.state.save()
      if (!allowed()) return
      if (this.state.value.uploadedHashes.includes(match.matchHash)) continue
      const controller = this.controller = new AbortController()
      const response = await (this.deps.fetch ?? fetch)(`${endpoint}/api/v1/matches/ingest`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HexBuddy-Client': this.state.value.installId },
        body: JSON.stringify(match), redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
      })
      if (!allowed()) return
      if (!response.ok) throw new Error('Contribution unavailable')
      const result: unknown = await response.json()
      if (!allowed()) return
      if (!cnRecord(result) || result.ok !== true || typeof result.deduplicated !== 'boolean') throw new Error('Invalid acknowledgement')
      this.state.value.uploadedHashes = [...this.state.value.uploadedHashes, match.matchHash].slice(-200)
      if (!result.deduplicated) this.state.value.totalContributedMatches++
      await this.state.save()
    }
  }
}
