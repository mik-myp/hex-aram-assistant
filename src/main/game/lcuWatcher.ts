import WebSocket from 'ws'
import type { GameModeSupport } from '@shared/types'
import { assessChampSelectMode, parseGameflowMode } from './gameflowMode'
import { detectLcuCredentials, invalidateLcuCredentials, type LcuCredentials } from './lcuCredentials'
import { lcuReadOnlyGet, parseSession, type RawChampSelectSession } from './lcuReadOnly'
export { lcuReadOnlyGet } from './lcuReadOnly'
export { detectLcuCredentials, type LcuCredentials } from './lcuCredentials'

export interface LcuChampSelectSnapshot {
  inChampSelect: boolean
  modeSupport?: GameModeSupport
  myHeroId: string | null
  allyHeroIds: string[]
  benchHeroIds: string[]
}
const gameId = (value: unknown): string | null => /^[1-9]\d{0,19}$/.test(String(value)) ? String(value) : null

export class ReadOnlyLcuWatcher {
  private timer: NodeJS.Timeout | null = null
  private ws: WebSocket | null = null
  private currentPort: string | null = null
  private hadActiveSession = false
  private lastSnapKey = ''
  private pollInFlight = false
  private pendingPoll = false
  private running = false
  private sessionRevision = 0
  private latestSession: RawChampSelectSession | null = null
  private cachedChampSelectMode: { gameId: string | null; modeSupport: GameModeSupport; verifiedAt: number } | null = null

  private clearSession(): void {
    this.sessionRevision++
    this.latestSession = null
    this.cachedChampSelectMode = null
  }
  private cachedMode(session: RawChampSelectSession | null): GameModeSupport | undefined {
    const cache = this.cachedChampSelectMode
    const id = gameId(session?.gameId)
    if (!cache || Date.now() - cache.verifiedAt > 30_000 ||
      (id && cache.gameId && id !== cache.gameId)) return undefined
    return cache.modeSupport
  }
  private phaseChanged(phase: unknown, creds: LcuCredentials): void {
    if (typeof phase === 'string' && phase !== 'ChampSelect') {
      this.clearSession()
      if (this.hadActiveSession) { this.hadActiveSession = false; this.emitIfChanged(null) }
    }
    this.onPhase?.(typeof phase === 'string' ? phase : null, creds)
  }
  private onUpdate: (snapshot: LcuChampSelectSnapshot | null) => void

  constructor(onUpdate: (snapshot: LcuChampSelectSnapshot | null) => void,
    private onPhase?: (phase: string | null, credentials: LcuCredentials | null) => void) {
    this.onUpdate = onUpdate
  }

  start(): void {
    if (this.timer) return
    this.running = true
    this.pollOnce().catch(() => {})
    this.timer = setInterval(() => {
      this.pollOnce().catch(() => {})
    }, 3500)
  }

  stop(): void {
    this.running = false
    this.pendingPoll = false
    this.clearSession()
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.closeWs()
  }

  private emitIfChanged(snap: LcuChampSelectSnapshot | null): void {
    const key = snap
      ? `${snap.inChampSelect ? 1 : 0}|${snap.myHeroId || ''}|${snap.allyHeroIds.join(',')}|${snap.benchHeroIds.join(',')}|${JSON.stringify(snap.modeSupport)}`
      : 'null'
    if (key === this.lastSnapKey) return
    this.lastSnapKey = key
    this.onUpdate(snap)
  }

  private closeWs(): void {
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
    this.currentPort = null
  }

  private async pollOnce(): Promise<void> {
    if (!this.running) return
    if (this.pollInFlight) {
      this.pendingPoll = true
      return
    }
    this.pollInFlight = true
    try {
      const creds = await detectLcuCredentials()
      if (!this.running) return
      if (!creds) {
        this.clearSession()
        this.onPhase?.(null, null)
        this.closeWs()
        if (this.hadActiveSession) {
          this.hadActiveSession = false
          this.emitIfChanged(null)
        }
        return
      }

      const wsAlive =
        this.ws &&
        (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
      if (this.currentPort !== creds.port || !wsAlive) {
        this.clearSession()
        this.connectWs(creds)
      }

      const beforePhase = this.sessionRevision
      const phase = await lcuReadOnlyGet<unknown>(creds, '/lol-gameflow/v1/gameflow-phase')
      if (!this.running) return
      if (beforePhase !== this.sessionRevision) { this.pendingPoll = true; return }
      this.phaseChanged(phase, creds)
      if (typeof phase === 'string' && phase !== 'ChampSelect') {
        if (this.hadActiveSession) { this.hadActiveSession = false; this.emitIfChanged(null) }
        return
      }
      const revision = this.sessionRevision
      const readSession = await lcuReadOnlyGet<RawChampSelectSession>(creds, '/lol-champ-select/v1/session')
      if (!this.running || revision !== this.sessionRevision) { this.pendingPoll = true; return }
      const session = this.latestSession ?? readSession
      const snap = parseSession(session)
      if (!snap.inChampSelect) return // A transient GET failure cannot erase a WS session.
      const flow = await lcuReadOnlyGet<unknown>(creds, '/lol-gameflow/v1/session')
      if (!this.running || revision !== this.sessionRevision) { this.pendingPoll = true; return }
      const assessed = assessChampSelectMode(parseGameflowMode(flow), session?.gameId)
      if (assessed.status !== 'unknown') {
        this.cachedChampSelectMode = { gameId: gameId(session?.gameId) ?? assessed.gameId ?? null,
          modeSupport: assessed, verifiedAt: Date.now() }
      }
      // Explicit conflicts are never masked by the cache; only missing flow is tolerated.
      snap.modeSupport = assessed.status === 'unknown' && flow === null
        ? this.cachedMode(session) ?? assessed : assessed
      this.latestSession = null
      this.hadActiveSession = true
      this.emitIfChanged(snap)
    } catch {
      // ignore transient LCU startup/teardown errors
    } finally {
      this.pollInFlight = false
      if (this.running && this.pendingPoll) {
        this.pendingPoll = false
        void this.pollOnce()
      }
    }
  }

  private connectWs(creds: LcuCredentials): void {
    if (!this.running) return
    this.closeWs()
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
        }
      } catch {
        // ignore
      }
    })

    ws.on('message', (data) => {
      try {
        const parsed = JSON.parse(data.toString())
        if (Array.isArray(parsed) && parsed[2]?.uri === '/lol-gameflow/v1/gameflow-phase') {
          this.phaseChanged(parsed[2].data, creds)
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
            if (snap.modeSupport) {
              this.hadActiveSession = true
              this.emitIfChanged(snap)
            } else this.cachedChampSelectMode = null
            void this.pollOnce()
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    })

    ws.on('error', () => {
      invalidateLcuCredentials()
      this.closeWs()
    })

    ws.on('close', () => {
      if (this.ws === ws) {
        this.ws = null
        this.currentPort = null
      }
    })

    this.ws = ws
  }
}
