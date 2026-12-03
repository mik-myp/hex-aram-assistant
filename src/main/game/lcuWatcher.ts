import https from 'node:https'
import WebSocket from 'ws'
import type { GameModeSupport } from '@shared/types'
import { assessChampSelectMode, parseGameflowMode } from './gameflowMode'
import { detectLcuCredentials, invalidateLcuCredentials, type LcuCredentials } from './lcuCredentials'
export { detectLcuCredentials, type LcuCredentials } from './lcuCredentials'

export interface LcuChampSelectSnapshot {
  inChampSelect: boolean
  modeSupport?: GameModeSupport
  myHeroId: string | null
  allyHeroIds: string[]
  benchHeroIds: string[]
}

const httpsAgent = new https.Agent({
  rejectUnauthorized: false
})

/**
 * STRICT READ-ONLY HTTP GET to 127.0.0.1 LCU API.
 * Only GET is implemented by design.
 */
export function lcuReadOnlyGet<T>(creds: LcuCredentials, path: string): Promise<T | null> {
  return new Promise((resolve) => {
    const auth = Buffer.from(`riot:${creds.token}`).toString('base64')
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: Number(creds.port),
        path,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Basic ${auth}`
        },
        agent: httpsAgent,
        signal: AbortSignal.timeout(2000),
        timeout: 2000
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          resolve(null)
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('error', () => resolve(null))
        res.on('aborted', () => resolve(null))
        res.on('data', (c) => {
          size += c.length
          if (size > 2_000_000) { req.destroy(); resolve(null) }
          else chunks.push(Buffer.from(c))
        })
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')) as T)
          } catch {
            resolve(null)
          }
        })
      }
    )
    req.on('error', () => resolve(null))
    req.on('timeout', () => {
      req.destroy()
      resolve(null)
    })
    req.end()
  })
}

interface RawChampSelectSession {
  gameId?: number
  localPlayerCellId?: number
  myTeam?: Array<{ cellId: number; championId: number }>
  benchEnabled?: boolean
  benchChampions?: Array<{ championId: number }>
}

function parseSession(session: RawChampSelectSession | null): LcuChampSelectSnapshot {
  if (!session || !Array.isArray(session.myTeam)) {
    return { inChampSelect: false, myHeroId: null, allyHeroIds: [], benchHeroIds: [] }
  }
  let myHeroId: string | null = null
  const allyHeroIds: string[] = []

  for (const member of session.myTeam) {
    if (!member.championId || member.championId <= 0) continue
    const idStr = String(member.championId)
    if (member.cellId === session.localPlayerCellId) {
      myHeroId = idStr
    }
    allyHeroIds.push(idStr)
  }

  const benchHeroIds = (session.benchChampions || [])
    .filter((b) => b.championId > 0)
    .map((b) => String(b.championId))

  return {
    inChampSelect: true,
    myHeroId,
    allyHeroIds,
    benchHeroIds
  }
}

export class ReadOnlyLcuWatcher {
  private timer: NodeJS.Timeout | null = null
  private ws: WebSocket | null = null
  private currentPort: string | null = null
  private hadActiveSession = false
  private lastSnapKey = ''
  private pollInFlight = false
  private pendingPoll = false
  private running = false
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
        this.connectWs(creds)
      }

      const phase = await lcuReadOnlyGet<unknown>(creds, '/lol-gameflow/v1/gameflow-phase')
      if (!this.running) return
      this.onPhase?.(typeof phase === 'string' ? phase : null, creds)

      const session = await lcuReadOnlyGet<RawChampSelectSession>(
        creds,
        '/lol-champ-select/v1/session'
      )
      if (!this.running) return
      const snap = parseSession(session)
      if (snap.inChampSelect) {
        const flow = await lcuReadOnlyGet<unknown>(creds, '/lol-gameflow/v1/session')
        if (!this.running) return
        snap.modeSupport = assessChampSelectMode(parseGameflowMode(flow), session?.gameId)
      }
      if (snap.inChampSelect || this.hadActiveSession) {
        this.hadActiveSession = snap.inChampSelect
        this.emitIfChanged(snap)
      }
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
          this.onPhase?.(typeof parsed[2].data === 'string' ? parsed[2].data : null, creds)
          return
        }
        if (Array.isArray(parsed) && parsed[2]?.data) {
          const evType = parsed[2].eventType
          if (evType === 'Delete') {
            this.hadActiveSession = false
            this.emitIfChanged({
              inChampSelect: false,
              myHeroId: null,
              allyHeroIds: [],
              benchHeroIds: []
            })
          } else {
            // Re-read both endpoints; an event alone must not reuse another session's queue.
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
