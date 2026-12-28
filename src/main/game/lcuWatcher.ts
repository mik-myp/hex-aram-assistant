import WebSocket from 'ws'
import type { GameModeSupport } from '@shared/types'
import {
  assessChampSelectModeWithFallback,
  isVerifiedMayhemCustomEvidence,
  parseGameflowMode,
  parseLobbyMode
} from './gameflowMode'
import {
  detectLcuCredentials,
  invalidateLcuCredentials,
  type LcuCredentials
} from './lcuCredentials'
import {
  lcuReadOnlyGet,
  orderSubsetHeroIdsForClientDisplay,
  parseClientZoomScale,
  parseSession,
  parseSubsetChampionList,
  releaseLcuAgent,
  type RawChampSelectSession
} from './lcuReadOnly'
import { logUnknownChampSelectMode } from './lcuModeDiagnostics'
import { logDiag } from '../logger/diagLogger'
export { lcuReadOnlyGet } from './lcuReadOnly'
export { detectLcuCredentials, type LcuCredentials } from './lcuCredentials'

const DELAYED_CHAMP_SELECT_PHASES = new Set(['ReadyCheck', 'Matchmaking', 'Lobby'])
const TERMINAL_LOBBY_PHASES = new Set(['InProgress', 'EndOfGame', 'None'])
const LOBBY_MODE_MAX_AGE_MS = 60_000
const QUICK_RETRY_DELAYS = [600, 1200, 2000, 3200, 4800] as const
export interface LcuChampSelectSnapshot {
  inChampSelect: boolean
  gameId?: string | null
  benchEnabled?: boolean
  benchPayloadState?: 'array' | 'missing' | 'invalid'
  allowSubsetChampionPicks?: boolean
  timerPhase?: string | null
  subsetHeroIds?: string[]
  waitingBenchHeroIds?: string[]
  teammateHeroIds?: string[]
  mySpellIds?: [number, number] | null
  clientZoomScale?: number | null
  modeSupport?: GameModeSupport
  myHeroId: string | null
  allyHeroIds: string[]
  benchHeroIds: string[]
}
const gameId = (value: unknown): string | null => {
  const normalized = String(value)
  return /^[1-9]\d{0,19}$/.test(normalized) ? normalized : null
}

export interface LcuReadyCheckSnapshot {
  state: string
  playerResponse: string
  timer?: number
}

const parseReadyCheckSnapshot = (value: unknown): LcuReadyCheckSnapshot | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (typeof raw.state !== 'string') return null
  return {
    state: raw.state,
    playerResponse: typeof raw.playerResponse === 'string' ? raw.playerResponse : 'None',
    ...(typeof raw.timer === 'number' && Number.isFinite(raw.timer) ? { timer: raw.timer } : {})
  }
}

export class ReadOnlyLcuWatcher {
  private timer: NodeJS.Timeout | null = null
  private ws: WebSocket | null = null
  private currentPort: string | null = null
  private lastWsMessageAt = 0
  private wasInProgress = false
  private matchmakingFollowupTimer: NodeJS.Timeout | null = null
  private hadActiveSession = false
  private lastSnapKey = ''
  private pollTask: Promise<LcuChampSelectSnapshot | null> | null = null
  private pendingPoll = false
  private freshPollRequested = false
  private running = false
  private sessionRevision = 0
  private latestSession: RawChampSelectSession | null = null
  private currentPhase: string | null = null
  private phaseFailures = 0
  private lastLobbyMode: ReturnType<typeof parseLobbyMode> = null
  private lastLobbyModeGameId: string | null = null
  private quickRetryTimer: NodeJS.Timeout | null = null
  private quickRetryCount = 0
  private quickRetryGameId: string | null = null
  private lastUnknownModeLogAt = 0
  private lastInvalidSessionLogAt = 0
  private lastCredentialDiagnosticAt: number | null = null
  private cachedChampSelectMode: {
    gameId: string | null
    modeSupport: GameModeSupport
    verifiedAt: number
  } | null = null
  private cachedSubsetList: {
    gameId: string | null
    heroIds: string[]
    fetchedAt: number
  } | null = null
  private cachedZoomScale: {
    port: string
    value: number | null
    fetchedAt: number
  } | null = null

  private clearSession(clearLobbyEvidence = false): void {
    this.sessionRevision++
    this.latestSession = null
    this.cachedChampSelectMode = null
    this.cachedSubsetList = null
    this.resetQuickRetries()
    this.quickRetryGameId = null
    if (clearLobbyEvidence) {
      this.lastLobbyMode = null
      this.lastLobbyModeGameId = null
      this.cachedZoomScale = null
    }
  }
  private freshLobbyMode(): ReturnType<typeof parseLobbyMode> {
    const evidence = this.lastLobbyMode
    if (
      !evidence ||
      Date.now() < evidence.observedAt ||
      Date.now() - evidence.observedAt > LOBBY_MODE_MAX_AGE_MS
    ) {
      this.lastLobbyMode = null
      return null
    }
    return evidence
  }
  private lobbyRejectsMayhem(evidence: ReturnType<typeof parseLobbyMode>): boolean {
    return (
      evidence !== null &&
      Date.now() >= evidence.observedAt &&
      Date.now() - evidence.observedAt <= LOBBY_MODE_MAX_AGE_MS &&
      !isVerifiedMayhemCustomEvidence(evidence) &&
      (evidence.queueId !== 2400 || evidence.customGame === true)
    )
  }
  private lobbyEvidenceForSession(
    session: RawChampSelectSession | null
  ): ReturnType<typeof parseLobbyMode> {
    const evidence = this.freshLobbyMode()
    const sessionId = gameId(session?.gameId)
    return evidence && sessionId !== null && this.lastLobbyModeGameId === sessionId
      ? evidence
      : null
  }
  private isChampSelectCandidatePhase(phase: string | null): boolean {
    return phase === null || phase === 'ChampSelect' || DELAYED_CHAMP_SELECT_PHASES.has(phase)
  }
  private cachedMode(session: RawChampSelectSession | null): GameModeSupport | undefined {
    const cache = this.cachedChampSelectMode
    const id = gameId(session?.gameId)
    if (
      !cache ||
      Date.now() - cache.verifiedAt > 120_000 ||
      (id && cache.gameId && id !== cache.gameId)
    )
      return undefined
    return cache.modeSupport
  }
  private phaseChanged(phase: unknown, creds: LcuCredentials): void {
    const nextPhase = typeof phase === 'string' ? phase : null
    const leftInProgress =
      this.wasInProgress &&
      nextPhase !== null &&
      nextPhase !== 'InProgress' &&
      nextPhase !== 'GameStart' &&
      nextPhase !== 'Reconnect'
    if (nextPhase === 'InProgress' || nextPhase === 'GameStart' || nextPhase === 'Reconnect') {
      this.wasInProgress = true
    } else if (leftInProgress) {
      this.wasInProgress = false
      // Long InProgress matches frequently leave the LCU WebSocket half-open / silent;
      // reconnect proactively when returning to post-game/lobby so subsequent ReadyChecks fire immediately.
      if (Date.now() - this.lastWsMessageAt > 60_000) {
        this.connectWs(creds)
      }
    }
    this.currentPhase = nextPhase
    if (nextPhase && TERMINAL_LOBBY_PHASES.has(nextPhase)) {
      this.lastLobbyMode = null
      this.lastLobbyModeGameId = null
    }
    if (nextPhase && nextPhase !== 'ChampSelect' && !DELAYED_CHAMP_SELECT_PHASES.has(nextPhase)) {
      this.clearSession(TERMINAL_LOBBY_PHASES.has(nextPhase))
      if (this.hadActiveSession) {
        this.hadActiveSession = false
        this.emitIfChanged(null)
      }
    }
    this.onPhase?.(nextPhase, creds)
  }
  private scheduleMatchmakingFollowup(): void {
    if (this.matchmakingFollowupTimer || !this.running) return
    if (this.currentPhase !== 'Matchmaking' && this.currentPhase !== 'ReadyCheck') return
    if (Date.now() - this.lastWsMessageAt < 3000) return
    this.matchmakingFollowupTimer = setTimeout(() => {
      this.matchmakingFollowupTimer = null
      if (
        this.running &&
        (this.currentPhase === 'Matchmaking' || this.currentPhase === 'ReadyCheck')
      ) {
        void this.pollOnce()
      }
    }, 1500)
    this.matchmakingFollowupTimer.unref()
  }
  private clearMatchmakingFollowup(): void {
    if (this.matchmakingFollowupTimer) {
      clearTimeout(this.matchmakingFollowupTimer)
      this.matchmakingFollowupTimer = null
    }
  }
  private scheduleQuickRetry(): void {
    if (this.quickRetryCount >= QUICK_RETRY_DELAYS.length || this.quickRetryTimer || !this.running)
      return
    const delay = QUICK_RETRY_DELAYS[this.quickRetryCount++]
    this.quickRetryTimer = setTimeout(() => {
      this.quickRetryTimer = null
      void this.pollOnce()
    }, delay)
    this.quickRetryTimer.unref()
  }
  private resetQuickRetries(): void {
    this.quickRetryCount = 0
    if (this.quickRetryTimer) clearTimeout(this.quickRetryTimer)
    this.quickRetryTimer = null
  }
  constructor(
    private onUpdate: (snapshot: LcuChampSelectSnapshot | null) => void,
    private onPhase?: (phase: string | null, credentials: LcuCredentials | null) => void,
    private onReadyCheck?: (
      readyCheck: LcuReadyCheckSnapshot | null,
      credentials: LcuCredentials | null
    ) => void,
    private onItemSetsChanged?: (payload: unknown, credentials: LcuCredentials) => void
  ) {}

  start(): void {
    if (this.timer) return
    this.running = true
    this.pollOnce().catch(() => {})
    this.timer = setInterval(() => {
      this.pollOnce().catch(() => {})
    }, 3500)
  }

  async refresh(): Promise<LcuChampSelectSnapshot> {
    if (!this.running) throw new Error('选人监听尚未启动或已停止，请重启助手后重试')
    this.freshPollRequested = true
    if (this.pollTask) await this.pollTask
    if (!this.running) throw new Error('选人监听尚未启动或已停止，请重启助手后重试')
    const refreshed = await (this.pollTask ?? this.pollOnce())
    if (!this.running || !refreshed?.inChampSelect)
      throw new Error('读取选人状态失败，请确认客户端仍在选人后重试')
    return refreshed
  }

  stop(): void {
    this.running = false
    this.pendingPoll = false
    this.freshPollRequested = false
    this.clearMatchmakingFollowup()
    this.clearSession(true)
    this.currentPhase = null
    this.wasInProgress = false
    this.phaseFailures = 0
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.closeWs()
    releaseLcuAgent()
  }

  private emitIfChanged(snap: LcuChampSelectSnapshot | null): void {
    const key = snap
      ? [
          snap.inChampSelect ? '1' : '0',
          snap.gameId ?? '',
          snap.benchEnabled === undefined ? '' : snap.benchEnabled ? 'bench-on' : 'bench-off',
          snap.benchPayloadState ?? '',
          snap.timerPhase ?? '',
          (snap.subsetHeroIds ?? []).join(','),
          (snap.waitingBenchHeroIds ?? []).join(','),
          (snap.teammateHeroIds ?? []).join(','),
          snap.mySpellIds ? snap.mySpellIds.join(',') : '',
          snap.clientZoomScale ?? '',
          snap.myHeroId || '',
          snap.allyHeroIds.join(','),
          snap.benchHeroIds.join(','),
          JSON.stringify(snap.modeSupport)
        ].join('|')
      : 'null'
    if (key === this.lastSnapKey) return
    this.lastSnapKey = key
    if (snap?.inChampSelect) {
      logDiag(
        'LCU',
        `ChampSelect roster phase=${this.currentPhase ?? 'unknown'} myHero=${Boolean(snap.myHeroId)} allyCount=${snap.allyHeroIds.length} benchEnabled=${snap.benchEnabled ?? 'unknown'} benchField=${snap.benchPayloadState ?? 'unknown'} benchCount=${snap.benchHeroIds.length} mode=${snap.modeSupport?.status ?? 'unknown'} queue=${snap.modeSupport?.queueId ?? 'unknown'} timer=${snap.timerPhase ?? 'unknown'} subsetCount=${snap.subsetHeroIds?.length ?? 0} subsetIds=${(snap.subsetHeroIds ?? []).join(',') || 'none'} zoom=${snap.clientZoomScale ?? 'unknown'}`
      )
    }
    this.onUpdate(snap)
  }

  private closeWs(preservePort = false): void {
    if (this.ws) {
      const ws = this.ws
      this.ws = null
      try {
        ws.removeAllListeners()
        // Keep a noop error handler so terminating a CONNECTING socket never emits unhandled 'error'.
        ws.on('error', () => {})
        if (ws.readyState === WebSocket.OPEN) {
          ws.close()
        } else {
          ws.terminate()
        }
      } catch {
        // ignore
      }
    }
    if (!preservePort) this.currentPort = null
  }

  private pollOnce(): Promise<LcuChampSelectSnapshot | null> {
    if (!this.running) return Promise.resolve(null)
    if (this.pollTask) {
      this.pendingPoll = true
      return this.pollTask
    }
    const requireFreshSession = this.freshPollRequested
    this.freshPollRequested = false
    this.pollTask = this.readCurrentSession(requireFreshSession).finally(() => {
      this.pollTask = null
      if (this.running && this.pendingPoll) {
        this.pendingPoll = false
        void this.pollOnce()
      }
    })
    return this.pollTask
  }

  private async readCurrentSession(
    requireFreshSession: boolean
  ): Promise<LcuChampSelectSnapshot | null> {
    try {
      const creds = await detectLcuCredentials()
      if (!this.running) return null
      if (!creds) {
        const now = Date.now()
        if (
          this.lastCredentialDiagnosticAt === null ||
          now - this.lastCredentialDiagnosticAt >= 900_000
        ) {
          this.lastCredentialDiagnosticAt = now
          logDiag(
            'LCU',
            'ChampSelect connection credentials=unavailable; waiting for read-only League client discovery'
          )
        }
        this.phaseFailures = 0
        this.clearSession(true)
        this.onPhase?.(null, null)
        this.closeWs()
        if (this.hadActiveSession) {
          this.hadActiveSession = false
          this.emitIfChanged(null)
        }
        return null
      }
      if (this.lastCredentialDiagnosticAt !== null) {
        this.lastCredentialDiagnosticAt = null
        logDiag('LCU', 'ChampSelect connection credentials=available')
      }

      const wsAlive =
        this.ws &&
        (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
      const portChanged = this.currentPort !== creds.port
      if (portChanged || !wsAlive) {
        if (portChanged) {
          this.clearSession(true)
          this.phaseFailures = 0
        }
        this.connectWs(creds)
      }

      const phase = await lcuReadOnlyGet<unknown>(creds, '/lol-gameflow/v1/gameflow-phase')
      if (!this.running) return null
      this.phaseFailures = phase === null ? this.phaseFailures + 1 : 0
      if (this.phaseFailures >= 2) {
        this.expireCredentials()
        return null
      }
      if (typeof phase === 'string') {
        this.phaseChanged(phase, creds)
      } else {
        // Single transient null poll: retain prior phase/timers until confirmed expired on next tick.
        return null
      }
      if (phase === 'ReadyCheck') {
        const rcRaw = await lcuReadOnlyGet<unknown>(creds, '/lol-matchmaking/v1/ready-check')
        if (!this.running || this.currentPhase !== phase) return null
        this.onReadyCheck?.(parseReadyCheckSnapshot(rcRaw), creds)
      }
      if (phase === 'Matchmaking' || phase === 'ReadyCheck') {
        this.scheduleMatchmakingFollowup()
      } else {
        this.clearMatchmakingFollowup()
      }
      if (typeof phase === 'string' && DELAYED_CHAMP_SELECT_PHASES.has(phase)) {
        const lobby = await lcuReadOnlyGet<unknown>(creds, '/lol-lobby/v2/lobby')
        if (!this.running || this.currentPhase !== phase) return null
        const evidence = parseLobbyMode(lobby)
        if (evidence) {
          this.lastLobbyMode = evidence
          this.lastLobbyModeGameId = null
        }
      }
      if (typeof phase === 'string' && !this.isChampSelectCandidatePhase(phase)) {
        return null
      }
      const revision = this.sessionRevision
      const readSession = await lcuReadOnlyGet<RawChampSelectSession>(
        creds,
        '/lol-champ-select/v1/session'
      )
      if (!this.running || !this.isChampSelectCandidatePhase(this.currentPhase)) return null
      if (revision !== this.sessionRevision && !this.latestSession) return null
      const session =
        requireFreshSession && this.sessionRevision === revision
          ? readSession
          : (this.latestSession ?? readSession)
      const snap = parseSession(session)
      if (!snap.inChampSelect) {
        const now = Date.now()
        if (this.currentPhase === 'ChampSelect' && now - this.lastInvalidSessionLogAt >= 15_000) {
          this.lastInvalidSessionLogAt = now
          const teamType = Array.isArray(session?.myTeam)
            ? 'array'
            : session?.myTeam === null
              ? 'null'
              : typeof session?.myTeam
          logDiag(
            'LCU',
            `ChampSelect session unavailable sessionPresent=${session !== null} myTeamType=${teamType}`
          )
        }
        this.resetQuickRetries()
        if (this.hadActiveSession && DELAYED_CHAMP_SELECT_PHASES.has(this.currentPhase ?? '')) {
          this.clearSession()
          this.hadActiveSession = false
          this.emitIfChanged(null)
        }
        return null
      }
      if (snap.gameId && this.quickRetryGameId && snap.gameId !== this.quickRetryGameId) {
        this.resetQuickRetries()
      }
      if (snap.gameId) this.quickRetryGameId = snap.gameId
      const flow = await lcuReadOnlyGet<unknown>(creds, '/lol-gameflow/v1/session')
      if (
        !this.running ||
        !this.isChampSelectCandidatePhase(this.currentPhase) ||
        (revision !== this.sessionRevision && !this.latestSession)
      )
        return null
      const flowEvidence = parseGameflowMode(flow)
      if (this.lastLobbyMode && this.lastLobbyModeGameId === null) {
        this.lastLobbyModeGameId = gameId(session?.gameId) ?? flowEvidence?.gameId ?? null
      }
      let lobbyRaw: unknown = null
      let lobbyEvidence = this.lobbyEvidenceForSession(session)
      let assessed = assessChampSelectModeWithFallback(flowEvidence, null, session?.gameId)
      if (assessed.status === 'unknown' || flowEvidence?.phase === 'ChampSelect') {
        assessed = assessChampSelectModeWithFallback(
          flowEvidence,
          lobbyEvidence,
          session?.gameId,
          Date.now(),
          LOBBY_MODE_MAX_AGE_MS
        )
      }
      const lobbyMustConfirmMissingCustomFlag =
        flowEvidence?.phase === 'ChampSelect' &&
        flowEvidence.queueId === 2400 &&
        flowEvidence.customGame === null
      const lobbyMayVerifyCustomMayhem =
        flowEvidence?.phase === 'ChampSelect' &&
        flowEvidence.customGame === true &&
        !flowEvidence.gameMode
      if (
        assessed.status === 'unknown' ||
        lobbyMustConfirmMissingCustomFlag ||
        lobbyMayVerifyCustomMayhem
      ) {
        lobbyRaw = await lcuReadOnlyGet<unknown>(creds, '/lol-lobby/v2/lobby')
        if (
          !this.running ||
          !this.isChampSelectCandidatePhase(this.currentPhase) ||
          (revision !== this.sessionRevision && !this.latestSession)
        )
          return null
        const liveLobbyEvidence = parseLobbyMode(lobbyRaw)
        if (liveLobbyEvidence) {
          this.lastLobbyMode = liveLobbyEvidence
          this.lastLobbyModeGameId = gameId(session?.gameId) ?? flowEvidence?.gameId ?? null
        }
        lobbyEvidence = liveLobbyEvidence ?? this.lobbyEvidenceForSession(session)
        assessed = assessChampSelectModeWithFallback(
          flowEvidence,
          lobbyEvidence,
          session?.gameId,
          Date.now(),
          LOBBY_MODE_MAX_AGE_MS
        )
      }
      if (!this.isChampSelectCandidatePhase(this.currentPhase)) return null
      const currentSession =
        requireFreshSession && this.sessionRevision === revision
          ? session
          : (this.latestSession ?? session)
      const currentSnap = parseSession(currentSession)
      if (!currentSnap.inChampSelect) return null
      // From here on the roster is fixed. A WS update queues a fresh poll, while Delete
      // invalidates this snapshot even when the gameflow phase is still ChampSelect.
      const rosterRevision = this.sessionRevision
      const rosterIsCurrent = () =>
        this.running &&
        rosterRevision === this.sessionRevision &&
        this.isChampSelectCandidatePhase(this.currentPhase)
      const nowMs = Date.now()
      const currentGameId = currentSnap.gameId ?? null
      const isSubsetStage =
        currentSnap.allowSubsetChampionPicks === true &&
        (currentSnap.timerPhase === 'BAN_PICK' || !currentSnap.myHeroId)
      if (isSubsetStage) {
        const subsetCache = this.cachedSubsetList
        const subsetCacheValid =
          !requireFreshSession &&
          subsetCache !== null &&
          subsetCache.gameId === currentGameId &&
          subsetCache.heroIds.length > 0 &&
          nowMs - subsetCache.fetchedAt < 2500
        if (subsetCacheValid) {
          currentSnap.subsetHeroIds = subsetCache.heroIds
        } else {
          const subsetRaw = await lcuReadOnlyGet<unknown>(
            creds,
            '/lol-lobby-team-builder/champ-select/v1/subset-champion-list'
          )
          if (!rosterIsCurrent()) return null
          const parsedSubset = orderSubsetHeroIdsForClientDisplay(
            parseSubsetChampionList(subsetRaw)
          )
          this.cachedSubsetList = {
            gameId: currentGameId,
            heroIds: parsedSubset,
            fetchedAt: Date.now()
          }
          currentSnap.subsetHeroIds = parsedSubset
        }
      } else {
        this.cachedSubsetList = null
        currentSnap.subsetHeroIds = []
      }
      currentSnap.waitingBenchHeroIds =
        currentSnap.allowSubsetChampionPicks === true && currentSnap.timerPhase === 'BAN_PICK'
          ? currentSnap.benchHeroIds.filter((id) => !(currentSnap.subsetHeroIds ?? []).includes(id))
          : []

      const zoomCacheValid =
        !requireFreshSession &&
        this.cachedZoomScale !== null &&
        this.cachedZoomScale.port === creds.port &&
        nowMs - this.cachedZoomScale.fetchedAt < 15_000
      if (zoomCacheValid) {
        currentSnap.clientZoomScale = this.cachedZoomScale?.value ?? null
      } else {
        const zoomRaw = await lcuReadOnlyGet<unknown>(creds, '/riotclient/zoom-scale')
        if (!rosterIsCurrent()) return null
        const parsedZoom = parseClientZoomScale(zoomRaw)
        this.cachedZoomScale = { port: creds.port, value: parsedZoom, fetchedAt: Date.now() }
        currentSnap.clientZoomScale = parsedZoom
      }

      assessed = assessChampSelectModeWithFallback(
        flowEvidence,
        lobbyEvidence,
        currentSession?.gameId,
        Date.now(),
        LOBBY_MODE_MAX_AGE_MS
      )
      if (assessed.status !== 'unknown') {
        this.cachedChampSelectMode = {
          gameId: gameId(currentSession?.gameId) ?? assessed.gameId ?? null,
          modeSupport: assessed,
          verifiedAt: Date.now()
        }
      }
      // A delayed WS hero/reroll update during the GET does not invalidate the verified mode.
      currentSnap.modeSupport =
        assessed.status === 'unknown' && !this.lobbyRejectsMayhem(lobbyEvidence)
          ? (this.cachedMode(currentSession) ?? assessed)
          : assessed
      if (currentSnap.modeSupport.status === 'unknown') {
        this.lastUnknownModeLogAt = logUnknownChampSelectMode(
          flowEvidence,
          lobbyEvidence,
          currentSession?.gameId,
          this.lastUnknownModeLogAt
        )
        this.scheduleQuickRetry()
      } else {
        this.resetQuickRetries()
      }
      if (this.sessionRevision === revision) {
        this.latestSession = null
      }
      this.hadActiveSession = true
      this.emitIfChanged(currentSnap)
      return currentSnap
    } catch {
      logDiag('LCU', 'Session read failed; retaining state until the next read-only poll')
      return null
    }
  }

  private expireCredentials(): void {
    invalidateLcuCredentials()
    this.closeWs()
    this.clearMatchmakingFollowup()
    this.clearSession(true)
    this.phaseFailures = 0
    this.currentPhase = null
    this.wasInProgress = false
    this.onReadyCheck?.(null, null)
    this.onPhase?.(null, null)
    if (this.hadActiveSession) {
      this.hadActiveSession = false
      this.emitIfChanged(null)
    }
  }
  private connectWs(creds: LcuCredentials): void {
    if (!this.running) return
    this.closeWs(true)
    const portNum = Number(creds.port)
    if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return
    this.currentPort = creds.port
    const auth = Buffer.from(`riot:${creds.token}`).toString('base64')
    let ws: WebSocket
    try {
      ws = new WebSocket(`wss://127.0.0.1:${portNum}/`, {
        headers: { Authorization: `Basic ${auth}` },
        rejectUnauthorized: false
      })
    } catch {
      invalidateLcuCredentials()
      this.currentPort = null
      return
    }

    ws.on('open', () => {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          // WAMP code 5 = SUBSCRIBE (strictly read-only event subscription)
          ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-champ-select_v1_session']))
          ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase']))
          ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-matchmaking_v1_ready-check']))
          ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-item-sets_v1_item-sets']))
        }
      } catch {
        // ignore
      }
    })

    ws.on('message', (data) => {
      try {
        this.lastWsMessageAt = Date.now()
        const parsed = JSON.parse(data.toString())
        if (Array.isArray(parsed) && parsed[2]?.uri === '/lol-gameflow/v1/gameflow-phase') {
          this.phaseChanged(parsed[2].data, creds)
          if (parsed[2].data === 'ChampSelect') void this.pollOnce()
          return
        }
        if (Array.isArray(parsed) && parsed[2]?.uri === '/lol-matchmaking/v1/ready-check') {
          const evType = parsed[2].eventType
          // A definite end must remain distinguishable from a transient null GET.
          const rc =
            evType === 'Delete'
              ? { state: 'Deleted', playerResponse: 'None' }
              : parseReadyCheckSnapshot(parsed[2].data)
          this.onReadyCheck?.(rc, creds)
          if (rc && rc.state === 'InProgress' && rc.playerResponse === 'None') {
            this.phaseChanged('ReadyCheck', creds)
          }
          return
        }
        if (
          Array.isArray(parsed) &&
          typeof parsed[2]?.uri === 'string' &&
          parsed[2].uri.startsWith('/lol-item-sets/v1/item-sets/')
        ) {
          this.onItemSetsChanged?.(parsed[2].data, creds)
          return
        }
        if (Array.isArray(parsed) && parsed[2]?.uri === '/lol-champ-select/v1/session') {
          const evType = parsed[2].eventType
          if (evType === 'Delete') {
            this.clearSession()
            this.hadActiveSession = false
            this.emitIfChanged({
              inChampSelect: false,
              myHeroId: null,
              allyHeroIds: [],
              benchHeroIds: []
            })
          } else {
            const session = parsed[2].data as RawChampSelectSession | null
            const snap = parseSession(session)
            if (!snap.inChampSelect) return
            this.sessionRevision++
            this.latestSession = session
            snap.modeSupport = this.cachedMode(session)
            if (
              snap.allowSubsetChampionPicks === true &&
              (snap.timerPhase === 'BAN_PICK' || !snap.myHeroId) &&
              this.cachedSubsetList &&
              this.cachedSubsetList.gameId === (snap.gameId ?? null)
            ) {
              snap.subsetHeroIds = this.cachedSubsetList.heroIds
            } else {
              snap.subsetHeroIds = []
            }
            snap.waitingBenchHeroIds =
              snap.allowSubsetChampionPicks === true && snap.timerPhase === 'BAN_PICK'
                ? snap.benchHeroIds.filter((id) => !(snap.subsetHeroIds ?? []).includes(id))
                : []
            if (this.cachedZoomScale && this.cachedZoomScale.port === creds.port) {
              snap.clientZoomScale = this.cachedZoomScale.value
            }
            if (snap.modeSupport) {
              this.hadActiveSession = true
              this.emitIfChanged(snap)
            } else {
              this.cachedChampSelectMode = null
            }
            void this.pollOnce()
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    })

    ws.on('error', () => {
      logDiag('LCU', 'WebSocket error; reconnecting with existing credentials')
      this.closeWs(true)
    })

    ws.on('close', () => {
      if (this.ws === ws) {
        this.ws = null
      }
    })

    this.ws = ws
  }
}
