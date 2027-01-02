import { cnRecord } from '@shared/cnStatsSchema'
import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import type { CnStatsFlushResult, SanitizedMayhemMatch } from '@shared/cnStatsTypes'
import { attachDecisionPaths } from './decisionTimeline'
import type { SeedBundle, UserPreferences } from '@shared/types'
import type { LcuCredentials } from '../game/lcuCredentials'
import { CnStatsState } from './cnStatsState'
import {
  formatSkillTimelineDiagnostic,
  inspectLcuSkillOrderTimeline,
  sanitizeLcuMatchDetail
} from './cnStatsSanitizer'
import { classifyNetworkError } from './networkError'

interface CollectorDependencies {
  getBundle?: () => SeedBundle
  statePath: string | (() => string)
  preferences: () => UserPreferences
  read: (credentials: LcuCredentials, path: string) => Promise<unknown>
  fetch?: typeof fetch
  development?: boolean | (() => boolean)
  networkBlocked?: () => boolean
  log: (message: string) => void
}
const SAFE_PHASES = new Set(['None', 'Lobby', 'EndOfGame', 'PreEndOfGame', 'WaitingForStats'])
const END_PHASES = new Set(['EndOfGame', 'Lobby', 'None'])
const MATCH_PHASES = new Set(['InProgress', 'Reconnect', 'PreEndOfGame', 'WaitingForStats'])

function gameIdOf(value: unknown): string | undefined {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return
  const id = String(value)
  return /^[1-9]\d{0,19}$/.test(id) ? id : undefined
}

class ScanFailure extends Error {
  constructor(readonly reason: string) {
    super(reason)
  }
}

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
  private retryCount = 0
  private needsFollowup = false
  private lastReason = ''
  private lastSkillTimelineSummary = '尚未尝试读取加点时间线'
  private ingestCapabilities = new Map<string, { expiresAt: number; features: string[] }>()
  /** Retains known unreliable timeline vetoes across retries for the same endpoint + matchHash. */
  private deliveryVetoes = new Map<string, Set<string>>()
  constructor(private deps: CollectorDependencies) {
    this.state = new CnStatsState(deps.statePath, deps.log)
  }
  getSkillTimelineDiagnostic(): string {
    return this.lastSkillTimelineSummary
  }
  async init(): Promise<void> {
    await this.state.load()
    if (this.deps.preferences().enableCnStatsContribution === true) this.pending = 10
  }
  canSync(): boolean {
    return (
      !this.stopped &&
      !this.deps.networkBlocked?.() &&
      this.phase !== null &&
      SAFE_PHASES.has(this.phase)
    )
  }
  canFlush(): boolean {
    return this.canSync() && this.deps.preferences().enableCnStatsContribution === true
  }
  onPhase(phase: string | null, credentials: LcuCredentials | null): void {
    this.phase = !credentials && phase === null ? 'None' : phase
    this.credentials = credentials
    if (phase && MATCH_PHASES.has(phase)) this.sawMatch = true
    if (!this.canSync()) {
      this.cancel()
      this.needsFollowup = false
      return
    }
    if (this.credentials && this.phase && END_PHASES.has(this.phase) && this.sawMatch) {
      this.sawMatch = false
      if (this.deps.preferences().enableCnStatsContribution === true) {
        this.pending = Math.max(this.pending, 3)
        this.retryCount = 0
        this.needsFollowup = true
        this.schedule(6000)
      }
    }
    if (!this.timer && this.canSync()) void this.flush()
  }
  preferencesChanged(previous: UserPreferences): void {
    const prefs = this.deps.preferences()
    if (!prefs.enableCnStatsContribution || prefs.cnStatsEndpoint !== previous.cnStatsEndpoint) {
      this.deliveryVetoes.clear()
    }
    if (
      prefs.enableCnStatsContribution !== true ||
      prefs.cnStatsEndpoint !== previous.cnStatsEndpoint
    )
      this.cancel()
    if (
      prefs.enableCnStatsContribution === true &&
      (previous.enableCnStatsContribution !== true ||
        prefs.cnStatsEndpoint !== previous.cnStatsEndpoint)
    ) {
      this.pending = 10
      this.retryCount = 0
      void this.flush()
    }
  }
  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, delay)
    this.timer.unref?.()
  }
  private cancel(): void {
    this.generation++
    this.controller?.abort()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
  stop(): void {
    this.deliveryVetoes.clear()
    this.stopped = true
    this.cancel()
  }
  suspend(): void {
    this.cancel()
  }
  async clear(): Promise<void> {
    this.deliveryVetoes.clear()
    this.cancel()
    this.pending = 0
    await this.running
    await this.state.clear()
  }
  async triggerManualFlush(): Promise<CnStatsFlushResult> {
    if (this.running) await this.running
    if (!this.canFlush()) return { uploaded: 0, message: '请开启匿名贡献，并在非局内时扫描' }
    if (!this.credentials && this.state.pruneOutbox().length === 0)
      return { uploaded: 0, message: '未检测到国服客户端' }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const before = this.state.value.totalContributedMatches
    this.pending = Math.max(this.pending, 10)
    this.retryCount = 0
    await this.flush()
    const uploaded = this.state.value.totalContributedMatches - before
    if (!this.canFlush()) return { uploaded, message: '扫描已取消' }
    return {
      uploaded,
      message: uploaded
        ? `已上报 ${uploaded} 局`
        : this.lastReason
          ? '扫描暂不可用，已安排重试'
          : '最近对局已全部同步'
    }
  }
  async flush(): Promise<void> {
    if (this.running) return this.running
    const hasOutbox = this.state.pruneOutbox().length > 0
    if (
      !this.canFlush() ||
      (!this.pending && !hasOutbox) ||
      (!this.credentials && !hasOutbox) ||
      this.retryCount > 2
    )
      return
    const limit = this.pending,
      generation = this.generation
    this.lastReason = ''
    this.running = this.scan(limit)
      .then((uploaded) => {
        if (generation !== this.generation) return
        this.pending = 0
        this.retryCount = 0
        if (!uploaded) this.deps.log('no-new-mayhem')
        if (!uploaded && this.needsFollowup && this.canFlush()) {
          this.pending = 3
          this.schedule(15_000)
        }
        this.needsFollowup = false
      })
      .catch((error: unknown) => {
        if (generation !== this.generation || !this.canFlush()) return
        this.ingestCapabilities.clear()
        this.lastReason = error instanceof ScanFailure ? error.reason : classifyNetworkError(error)
        this.deps.log(this.lastReason)
        if (this.retryCount++ < 2) this.schedule(20_000)
      })
      .finally(() => {
        this.running = null
        this.controller = null
        if (this.pending > 0 && !this.timer && this.canFlush()) void this.flush()
      })
    return this.running
  }
  private async uploadSanitizedMatch(
    endpoint: string,
    match: SanitizedMayhemMatch,
    allowed: () => boolean,
    onRetryWithoutOptionalFields?: () => void
  ): Promise<{ ok: boolean; deduplicated: boolean; permanentReject?: boolean }> {
    const controller = (this.controller = new AbortController())
    const post = () =>
      (this.deps.fetch ?? fetch)(`${endpoint}/api/v1/matches/ingest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HexBuddy-Client': this.state.value.installId
        },
        body: JSON.stringify(match),
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
      })
    let response: Response
    try {
      response = await post()
    } catch (error) {
      if (allowed()) {
        this.state.enqueueOutbox(match)
        await this.state.save()
      }
      throw error
    }
    if (!allowed()) return { ok: false, deduplicated: false }
    if (
      response.status === 400 &&
      match.participants.some((player) => player.skillOrder || player.decisionPath)
    ) {
      await response.body?.cancel()
      onRetryWithoutOptionalFields?.()
      for (const player of match.participants) {
        delete player.skillOrder
        delete player.decisionPath
      }
      this.state.setPreview(match)
      await this.state.save()
      if (!allowed()) return { ok: false, deduplicated: false }
      try {
        response = await post()
      } catch (error) {
        if (allowed()) {
          this.state.enqueueOutbox(match)
          await this.state.save()
        }
        throw error
      }
    }
    if (!allowed()) return { ok: false, deduplicated: false }
    if (!response.ok) {
      const transient = response.status >= 500 || response.status === 429 || response.status === 408
      if (transient) {
        this.state.enqueueOutbox(match)
        await this.state.save()
      } else {
        this.state.removeOutbox(match.matchHash)
        await this.state.save()
      }
      throw new ScanFailure(`http-${response.status}`)
    }
    const result: unknown = await response.json()
    if (!allowed()) return { ok: false, deduplicated: false }
    if (!cnRecord(result) || result.ok !== true || typeof result.deduplicated !== 'boolean') {
      this.state.enqueueOutbox(match)
      await this.state.save()
      throw new ScanFailure('invalid-ack')
    }
    this.state.removeOutbox(match.matchHash)
    this.state.value.uploadedHashes = [...this.state.value.uploadedHashes, match.matchHash].slice(
      -200
    )
    if (!result.deduplicated) {
      this.state.value.totalContributedMatches++
    }
    await this.state.save()
    return { ok: true, deduplicated: result.deduplicated }
  }

  private async scan(limit: number): Promise<number> {
    const generation = this.generation,
      credentials = this.credentials
    const configuredEndpoint = this.deps.preferences().cnStatsEndpoint
    const development =
      typeof this.deps.development === 'function' ? this.deps.development() : this.deps.development
    const endpoint = parseCnStatsEndpoint(configuredEndpoint, development)
    if (!endpoint || new URL(endpoint).hostname.endsWith('.invalid'))
      throw new ScanFailure('endpoint-invalid')
    const allowed = () =>
      this.generation === generation &&
      this.canSync() &&
      this.deps.preferences().enableCnStatsContribution === true &&
      this.deps.preferences().cnStatsEndpoint === configuredEndpoint
    if (this.state.isReadBlocked) {
      await this.state.load()
      if (this.state.isReadBlocked) throw new ScanFailure('state-read-blocked')
    }
    this.state.ensureInstallId()
    await this.state.save()
    if (!allowed()) return 0

    let uploaded = 0
    // 1. Drain any previously failed sanitized matches persisted in the local outbox.
    const queued = [...this.state.pruneOutbox()]
    for (const entry of queued) {
      if (!allowed()) return uploaded
      if (this.state.value.uploadedHashes.includes(entry.match.matchHash)) {
        this.state.removeOutbox(entry.match.matchHash)
        await this.state.save()
        continue
      }
      const res = await this.uploadSanitizedMatch(endpoint, entry.match, allowed, () => {
        this.ingestCapabilities.delete(endpoint)
      })
      if (res.ok && !res.deduplicated) uploaded++
    }

    if (!credentials || limit <= 0) return uploaded
    const history = await this.deps.read(
      credentials,
      `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=${limit}`
    )
    if (!allowed()) return uploaded
    if (!cnRecord(history) || !cnRecord(history.games) || !Array.isArray(history.games.games))
      throw new ScanFailure('history-null')
    let features: string[] | null = null,
      loggedSkillTimelineThisScan = false
    for (const game of history.games.games.slice(0, limit)) {
      if (!allowed()) return uploaded
      if (!cnRecord(game) || game.queueId !== 2400) continue
      const gameId = gameIdOf(game.gameId)
      if (!gameId) continue
      const raw = await this.deps.read(credentials, `/lol-match-history/v1/games/${gameId}`)
      if (!allowed()) return uploaded
      if (raw === null) throw new ScanFailure('detail-null')
      // Guard against LCU returning a mismatched match detail for the requested gameId:
      // never cross-join timeline data (skillOrder or decisionPath) onto a different game.
      const detailGameId = cnRecord(raw) ? gameIdOf(raw.gameId) : undefined
      const sameGame = detailGameId === gameId
      const match = sanitizeLcuMatchDetail(raw)
      if (!match) continue
      const vetoKey = `${endpoint}:${match.matchHash}`
      if (!this.state.value.uploadedHashes.includes(match.matchHash)) {
        features ??= await this.getIngestFeatures(endpoint)
        if (!allowed()) return uploaded
        if (sameGame && (features.includes('skillOrder') || features.includes('decisionPath'))) {
          let timelineReadFailed = false
          const timeline = await this.deps
            .read(credentials, `/lol-match-history/v1/game-timelines/${gameId}`)
            .catch(() => {
              timelineReadFailed = true
              return null
            })
          if (!allowed()) return uploaded
          if (timelineReadFailed) {
            this.lastSkillTimelineSummary =
              'status=read-error frames=0 events=0 skillEvents=0 matched=0/10'
            if (!loggedSkillTimelineThisScan) {
              loggedSkillTimelineThisScan = true
              this.deps.log(`skill-timeline ${this.lastSkillTimelineSummary}`)
            }
          } else {
            const { orders, diagnostic } = inspectLcuSkillOrderTimeline(timeline, raw)
            this.lastSkillTimelineSummary = formatSkillTimelineDiagnostic(diagnostic)
            if (diagnostic.matched === 0 && !loggedSkillTimelineThisScan) {
              loggedSkillTimelineThisScan = true
              this.deps.log(`skill-timeline ${this.lastSkillTimelineSummary}`)
            }
            for (const player of match.participants) {
              const order = orders[`${player.teamId}:${player.championId}`]
              if (order && features.includes('skillOrder')) player.skillOrder = order
            }
          }
          if (features.includes('decisionPath') && sameGame && this.deps.getBundle) {
            let vetoes = this.deliveryVetoes.get(vetoKey)
            if (!vetoes) {
              if (this.deliveryVetoes.size >= 32) {
                const oldest = this.deliveryVetoes.keys().next().value
                if (oldest) this.deliveryVetoes.delete(oldest)
              }
              vetoes = new Set()
              this.deliveryVetoes.set(vetoKey, vetoes)
            }
            const paths = attachDecisionPaths(
              timeline,
              raw,
              match,
              this.deps.getBundle(),
              undefined,
              vetoes
            )
            this.lastSkillTimelineSummary += ' ' + paths.summary
          }
        }
      }
      this.state.setPreview(match)
      await this.state.save()
      if (!allowed()) return uploaded
      if (this.state.value.uploadedHashes.includes(match.matchHash)) {
        this.deliveryVetoes.delete(vetoKey)
        continue
      }
      const res = await this.uploadSanitizedMatch(endpoint, match, allowed, () => {
        this.ingestCapabilities.delete(endpoint)
        features = []
      })
      if (!allowed()) return uploaded
      this.deliveryVetoes.delete(vetoKey)
      if (res.ok && !res.deduplicated) uploaded++
    }
    return uploaded
  }
  private async getIngestFeatures(endpoint: string): Promise<string[]> {
    const cached = this.ingestCapabilities.get(endpoint)
    if (cached && cached.expiresAt > Date.now()) return cached.features
    const controller = (this.controller = new AbortController())
    let features: string[] = []
    try {
      const response = await (this.deps.fetch ?? fetch)(`${endpoint}/api/v1/health`, {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
      })
      if (!response.ok) await response.body?.cancel().catch(() => {})
      const data: unknown = response.ok ? await response.json() : null
      if (cnRecord(data) && Array.isArray(data.ingestFeatures)) {
        features = data.ingestFeatures.filter(
          (key): key is string => key === 'skillOrder' || key === 'decisionPath'
        )
      }
    } catch {}
    if (!controller.signal.aborted)
      this.ingestCapabilities.set(endpoint, { expiresAt: Date.now() + 30 * 60_000, features })
    return features
  }
}
