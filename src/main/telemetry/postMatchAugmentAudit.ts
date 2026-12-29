import { cnId, cnRecord } from '@shared/cnStatsSchema'
import type { GameLiveState, PickedAugmentRecord } from '@shared/types'
import type { LcuCredentials } from '../game/lcuCredentials'

const SAFE_PHASES = new Set(['EndOfGame', 'Lobby', 'None'])
const MATCH_PHASES = new Set(['InProgress', 'Reconnect'])
const AUDIT_INITIAL_DELAY_MS = 5_500
const AUDIT_RETRY_DELAY_MS = 15_000
const MAX_AUDIT_RETRIES = 2
const MAX_AUDITED_HISTORY = 32
const MIN_ELIGIBLE_GAME_TIME_SEC = 120

export interface LocalMatchAugmentSnapshot {
  gameId: string | null
  heroId: string
  allyHeroIds: string[]
  pickedAugmentIds: string[]
  pickedAugmentSources: Record<string, PickedAugmentRecord['source']>
  maxLevel: number
  gameTimeSec: number
  endedAt: number
}

export interface AugmentAuditComparison {
  exactMatch: boolean
  truthTotal: number
  correct: number
  missing: number
  falsePositive: number
  autoInferredCorrect: number
  autoInferredWrong: number
}

export interface PostMatchAugmentAuditDependencies {
  read: (credentials: LcuCredentials, path: string) => Promise<unknown>
  networkBlocked: () => boolean
  recordResult: (result: AugmentAuditComparison) => void
  now?: () => number
  initialDelayMs?: number
  retryDelayMs?: number
}

function gameIdOf(value: unknown): string | undefined {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return undefined
  const id = String(value)
  return /^[1-9]\d{0,19}$/.test(id) ? id : undefined
}

function positiveAugmentId(value: unknown): string | null {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    cnId(String(value))
    ? String(value)
    : null
}

/** Extract ordered unique augment IDs from LCU participant `stats.playerAugment1..6`. */
export function extractLcuPlayerAugments(participant: unknown): string[] {
  if (!cnRecord(participant) || !cnRecord(participant.stats)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (let i = 1; i <= 6; i++) {
    const id = positiveAugmentId(participant.stats[`playerAugment${i}`])
    if (id && !seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

/**
 * Locate the local player's participant in LCU match detail without reading any PII
 * (no PUUID, summonerName, accountId, or riotId). Uses championId + optional teamId + ally roster overlap.
 */
export function findSelfParticipantInMatchDetail(
  detail: unknown,
  snapshot: LocalMatchAugmentSnapshot,
  hintedTeamId?: number
): Record<string, unknown> | null {
  if (!cnRecord(detail) || !Array.isArray(detail.participants)) return null
  const participants = detail.participants.filter(cnRecord)
  const matchingHero = participants.filter((p) => String(p.championId) === snapshot.heroId)
  if (matchingHero.length === 0) return null
  if (matchingHero.length === 1) return matchingHero[0]

  if (hintedTeamId === 100 || hintedTeamId === 200) {
    const byTeam = matchingHero.filter((p) => p.teamId === hintedTeamId)
    if (byTeam.length === 1) return byTeam[0]
  }

  // Mirror-match disambiguation via ally champion overlap (team 100 vs team 200).
  const allySet = new Set(snapshot.allyHeroIds)
  if (allySet.size === 0) return null
  const scored = matchingHero.map((candidate) => {
    const teamId = candidate.teamId
    const teamChampions = participants
      .filter((p) => p.teamId === teamId)
      .map((p) => String(p.championId))
    const overlap = teamChampions.filter((id) => allySet.has(id)).length
    return { candidate, overlap }
  })
  scored.sort((a, b) => b.overlap - a.overlap)
  if (scored[0].overlap > (scored[1]?.overlap ?? -1)) {
    return scored[0].candidate
  }
  return null
}

/** Compare local recorded augments against LCU post-match `playerAugment1..6` ground truth. */
export function compareLocalAugmentsWithTruth(
  snapshot: LocalMatchAugmentSnapshot,
  truthAugmentIds: readonly string[]
): AugmentAuditComparison | null {
  const truthSet = new Set(truthAugmentIds.filter((id) => cnId(id)))
  if (truthSet.size === 0) return null

  const localSet = new Set(snapshot.pickedAugmentIds.filter((id) => cnId(id)))
  let correct = 0
  let autoInferredCorrect = 0
  for (const id of truthSet) {
    if (localSet.has(id)) {
      correct++
      if (snapshot.pickedAugmentSources[id] === 'auto-inferred') {
        autoInferredCorrect++
      }
    }
  }
  let falsePositive = 0
  let autoInferredWrong = 0
  for (const id of localSet) {
    if (!truthSet.has(id)) {
      falsePositive++
      if (snapshot.pickedAugmentSources[id] === 'auto-inferred') {
        autoInferredWrong++
      }
    }
  }
  const missing = truthSet.size - correct
  return {
    exactMatch: missing === 0 && falsePositive === 0,
    truthTotal: truthSet.size,
    correct,
    missing,
    falsePositive,
    autoInferredCorrect,
    autoInferredWrong
  }
}

function isEligibleSnapshot(snapshot: LocalMatchAugmentSnapshot): boolean {
  return (
    snapshot.gameTimeSec >= MIN_ELIGIBLE_GAME_TIME_SEC ||
    snapshot.pickedAugmentIds.length > 0 ||
    snapshot.maxLevel >= 4
  )
}

function buildSnapshotFromState(
  state: GameLiveState,
  liveGameId: string | null,
  prior: LocalMatchAugmentSnapshot | null,
  now: number
): LocalMatchAugmentSnapshot {
  const sources: Record<string, PickedAugmentRecord['source']> = {}
  for (const rec of state.pickedAugments ?? []) {
    sources[rec.augmentId] = rec.source
  }
  const sameMatch =
    prior !== null &&
    prior.heroId === state.myHeroId &&
    (!liveGameId || !prior.gameId || prior.gameId === liveGameId)
  return {
    gameId: liveGameId ?? (sameMatch ? prior.gameId : null),
    heroId: state.myHeroId!,
    allyHeroIds: [...state.allyHeroIds],
    pickedAugmentIds: [...state.pickedAugmentIds],
    pickedAugmentSources: sources,
    maxLevel: Math.max(state.currentLevel, sameMatch ? prior.maxLevel : 0),
    gameTimeSec: Math.max(state.liveStats?.gameTime ?? 0, sameMatch ? prior.gameTimeSec : 0),
    endedAt: now
  }
}

export class PostMatchAugmentAuditor {
  private active: LocalMatchAugmentSnapshot | null = null
  private pending: LocalMatchAugmentSnapshot | null = null
  private phase: string | null = 'None'
  private credentials: LcuCredentials | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private generation = 0
  private retryCount = 0
  private stopped = false
  private auditedGameIds = new Set<string>()

  constructor(private readonly deps: PostMatchAugmentAuditDependencies) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private canRun(): boolean {
    return (
      !this.stopped &&
      !this.deps.networkBlocked() &&
      this.credentials !== null &&
      this.phase !== null &&
      SAFE_PHASES.has(this.phase)
    )
  }

  /** Lightweight O(1) in-memory observation during live gameplay; never performs I/O. */
  observeLiveState(state: GameLiveState, liveGameId: string | null): void {
    if (this.stopped) return
    const inSupportedMatch =
      state.connectionMode === 'live-in-game' &&
      state.modeSupport?.status === 'supported' &&
      Boolean(state.myHeroId)
    if (inSupportedMatch) {
      const normalizedGameId = gameIdOf(liveGameId) ?? null
      const switchedMatch =
        this.active !== null &&
        ((normalizedGameId !== null &&
          this.active.gameId !== null &&
          normalizedGameId !== this.active.gameId) ||
          this.active.heroId !== state.myHeroId)
      if (switchedMatch) {
        this.finalizeActive()
      }
      this.active = buildSnapshotFromState(state, normalizedGameId, this.active, this.now())
      return
    }
    if (this.active) {
      this.finalizeActive()
      if (this.pending && this.canRun()) {
        this.schedule(this.deps.initialDelayMs ?? AUDIT_INITIAL_DELAY_MS)
      }
    }
  }

  onLiveMatchEnded(): void {
    if (this.stopped) return
    this.finalizeActive()
    if (this.pending && this.canRun()) {
      this.schedule(this.deps.initialDelayMs ?? AUDIT_INITIAL_DELAY_MS)
    }
  }

  onPhase(phase: string | null, credentials: LcuCredentials | null): void {
    if (this.stopped) return
    this.phase = !credentials && phase === null ? 'None' : phase
    this.credentials = credentials
    if (phase && MATCH_PHASES.has(phase)) {
      this.cancelScheduled()
      return
    }
    if (!this.canRun()) {
      this.cancelScheduled()
      return
    }
    if (this.active) {
      this.finalizeActive()
    }
    if (this.pending && !this.timer && !this.running) {
      this.schedule(this.deps.initialDelayMs ?? AUDIT_INITIAL_DELAY_MS)
    }
  }

  suspend(): void {
    this.cancelScheduled()
  }

  stop(): void {
    this.stopped = true
    this.active = null
    this.pending = null
    this.cancelScheduled()
  }

  private finalizeActive(): void {
    if (!this.active) return
    const finalized: LocalMatchAugmentSnapshot = { ...this.active, endedAt: this.now() }
    this.active = null
    if (!isEligibleSnapshot(finalized)) return
    if (finalized.gameId && this.auditedGameIds.has(finalized.gameId)) return
    this.pending = finalized
    this.retryCount = 0
  }

  private cancelScheduled(): void {
    this.generation++
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, delayMs)
    this.timer.unref?.()
  }

  async flush(): Promise<void> {
    if (this.running) return this.running
    if (!this.pending || !this.canRun()) return
    const generation = this.generation
    const snapshot = this.pending
    const credentials = this.credentials!
    const run = this.executeAudit(snapshot, credentials, generation).finally(() => {
      if (this.running === run) this.running = null
    })
    this.running = run
    return run
  }

  private markAudited(gameId: string): void {
    this.auditedGameIds.add(gameId)
    if (this.auditedGameIds.size > MAX_AUDITED_HISTORY) {
      const oldest = this.auditedGameIds.values().next().value
      if (oldest) this.auditedGameIds.delete(oldest)
    }
  }

  private async executeAudit(
    snapshot: LocalMatchAugmentSnapshot,
    credentials: LcuCredentials,
    generation: number
  ): Promise<void> {
    const allowed = () =>
      !this.stopped && this.generation === generation && this.canRun() && this.pending === snapshot
    try {
      const history = await this.deps.read(
        credentials,
        '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=3'
      )
      if (!allowed()) return
      const games =
        cnRecord(history) && cnRecord(history.games) && Array.isArray(history.games.games)
          ? history.games.games.filter(cnRecord)
          : []

      const matchSummary = this.selectMatchingSummary(games, snapshot)
      if (!matchSummary) {
        this.handleNotReady(snapshot)
        return
      }
      const matchedGameId = gameIdOf(matchSummary.gameId)
      if (!matchedGameId) {
        this.pending = null
        return
      }
      if (this.auditedGameIds.has(matchedGameId)) {
        this.pending = null
        return
      }

      // Check if match summary already provides our single self participant's augments & teamId.
      const summaryParticipants = Array.isArray(matchSummary.participants)
        ? matchSummary.participants.filter(cnRecord)
        : []
      const summarySelf =
        summaryParticipants.length === 1 &&
        String(summaryParticipants[0].championId) === snapshot.heroId
          ? summaryParticipants[0]
          : null
      const hintedTeamId =
        summarySelf && (summarySelf.teamId === 100 || summarySelf.teamId === 200)
          ? summarySelf.teamId
          : undefined

      let truthAugments = summarySelf ? extractLcuPlayerAugments(summarySelf) : []
      if (truthAugments.length === 0) {
        const detail = await this.deps.read(
          credentials,
          `/lol-match-history/v1/games/${matchedGameId}`
        )
        if (!allowed()) return
        const detailGameId = cnRecord(detail) ? gameIdOf(detail.gameId) : undefined
        if (detailGameId !== matchedGameId) {
          this.handleNotReady(snapshot)
          return
        }
        const selfParticipant = findSelfParticipantInMatchDetail(detail, snapshot, hintedTeamId)
        if (!selfParticipant) {
          this.pending = null
          this.markAudited(matchedGameId)
          return
        }
        truthAugments = extractLcuPlayerAugments(selfParticipant)
      }

      this.pending = null
      this.markAudited(matchedGameId)
      const comparison = compareLocalAugmentsWithTruth(snapshot, truthAugments)
      if (comparison) {
        this.deps.recordResult(comparison)
      }
    } catch {
      if (allowed()) this.handleNotReady(snapshot)
    }
  }

  private selectMatchingSummary(
    games: Record<string, unknown>[],
    snapshot: LocalMatchAugmentSnapshot
  ): Record<string, unknown> | null {
    const mayhemGames = games.filter((game) => game.queueId === 2400)
    if (snapshot.gameId) {
      return mayhemGames.find((game) => gameIdOf(game.gameId) === snapshot.gameId) ?? null
    }
    for (const game of mayhemGames) {
      const id = gameIdOf(game.gameId)
      if (!id || this.auditedGameIds.has(id)) continue
      const creation = typeof game.gameCreation === 'number' ? game.gameCreation : 0
      const durationMs = typeof game.gameDuration === 'number' ? game.gameDuration * 1000 : 0
      const estimatedEnd = creation + durationMs
      if (estimatedEnd > 0 && Math.abs(estimatedEnd - snapshot.endedAt) > 10 * 60_000) {
        continue
      }
      const participants = Array.isArray(game.participants)
        ? game.participants.filter(cnRecord)
        : []
      if (
        participants.length > 0 &&
        !participants.some((p) => String(p.championId) === snapshot.heroId)
      ) {
        continue
      }
      return game
    }
    return null
  }

  private handleNotReady(snapshot: LocalMatchAugmentSnapshot): void {
    if (this.pending !== snapshot) return
    if (this.retryCount < MAX_AUDIT_RETRIES && this.canRun()) {
      this.retryCount++
      this.schedule(this.deps.retryDelayMs ?? AUDIT_RETRY_DELAY_MS)
    } else {
      this.pending = null
    }
  }
}
