import https from 'node:https'
import type { LcuCredentials } from './lcuCredentials'
import type { LcuChampSelectSnapshot } from './lcuWatcher'

let httpsAgent: https.Agent | null = null

export function releaseLcuAgent(): void {
  httpsAgent?.destroy()
  httpsAgent = null
}

/**
 * STRICT READ-ONLY HTTP GET to 127.0.0.1 LCU API.
 * Only GET is implemented by design.
 */
export function lcuReadOnlyGet<T>(
  creds: LcuCredentials,
  path: string,
  timeoutMs = 2000,
  maxBytes = 2_000_000
): Promise<T | null> {
  httpsAgent ??= new https.Agent({
    rejectUnauthorized: false,
    keepAlive: true,
    maxSockets: 2,
    keepAliveMsecs: 15_000
  })
  const agent = httpsAgent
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
        agent,
        signal: AbortSignal.timeout(timeoutMs),
        timeout: timeoutMs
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
          if (size > maxBytes) {
            req.destroy()
            resolve(null)
          } else chunks.push(Buffer.from(c))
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

export interface RawChampSelectSession {
  gameId?: number | string
  localPlayerCellId?: number
  myTeam?: Array<{ cellId: number; championId: number; spell1Id?: number; spell2Id?: number }>
  benchEnabled?: boolean
  benchChampions?: Array<{ championId: number }>
  benchChampionIds?: number[]
  allowSubsetChampionPicks?: boolean
  timer?: { phase?: unknown }
}

export function parseSubsetChampionList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (Number.isSafeInteger(item) && (item as number) > 0) {
      const id = String(item)
      if (!seen.has(id)) {
        seen.add(id)
        result.push(id)
        if (result.length >= 8) break
      }
    }
  }
  return result
}

/**
 * Maps raw LCU `/lol-lobby-team-builder/champ-select/v1/subset-champion-list` order
 * into the League Client's actual left-to-right visual card order.
 * In `rcp-fe-lol-champ-select`, a 3-card roll (`has-lucky-card`) translates index 0 left (-108px),
 * index 1 right (+108px), and places index 2 (`lucky-card`, `position: absolute`) dead center,
 * so the rendered left-to-right order is `[heroIds[0], heroIds[2], heroIds[1]]`.
 */
export function orderSubsetHeroIdsForClientDisplay(heroIds: string[]): string[] {
  if (heroIds.length === 3) {
    return [heroIds[0], heroIds[2], heroIds[1]]
  }
  return [...heroIds]
}

export function parseClientZoomScale(value: unknown): number | null {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num) || num < 0.5 || num > 4.0) return null
  return Number(num.toFixed(4))
}

export function parseSession(value: unknown): LcuChampSelectSnapshot {
  const session =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  if (!session || !Array.isArray(session.myTeam)) {
    return { inChampSelect: false, myHeroId: null, allyHeroIds: [], benchHeroIds: [] }
  }
  let myHeroId: string | null = null
  let mySpellIds: [number, number] | null = null
  const allyHeroIds: string[] = []
  const teammateHeroIds: string[] = []

  for (const member of session.myTeam) {
    if (!member || typeof member !== 'object') continue
    const isSelf = member.cellId === session.localPlayerCellId
    if (
      isSelf &&
      Number.isSafeInteger(member.spell1Id) &&
      (member.spell1Id as number) > 0 &&
      Number.isSafeInteger(member.spell2Id) &&
      (member.spell2Id as number) > 0
    ) {
      mySpellIds = [member.spell1Id as number, member.spell2Id as number]
    }
    if (!Number.isSafeInteger(member.championId) || member.championId <= 0) continue
    const idStr = String(member.championId)
    if (isSelf) {
      myHeroId = idStr
    } else {
      teammateHeroIds.push(idStr)
    }
    allyHeroIds.push(idStr)
  }

  const benchIds = Array.isArray(session.benchChampions)
    ? session.benchChampions.map((member) =>
        member && typeof member === 'object' ? member.championId : undefined
      )
    : session.benchChampionIds
  const benchHeroIds = Array.isArray(benchIds)
    ? benchIds
        .filter((championId) => Number.isSafeInteger(championId) && championId > 0)
        .map(String)
    : []

  const timerRaw =
    session.timer && typeof session.timer === 'object' && !Array.isArray(session.timer)
      ? (session.timer as Record<string, unknown>).phase
      : undefined
  const timerPhase =
    typeof timerRaw === 'string' && timerRaw.trim().length > 0 && timerRaw.trim().length <= 32
      ? timerRaw.trim()
      : null

  return {
    inChampSelect: true,
    gameId:
      (typeof session.gameId === 'number' &&
        Number.isSafeInteger(session.gameId) &&
        session.gameId > 0) ||
      (typeof session.gameId === 'string' && /^[1-9]\d{0,19}$/.test(session.gameId))
        ? String(session.gameId)
        : null,
    benchEnabled: typeof session.benchEnabled === 'boolean' ? session.benchEnabled : undefined,
    benchPayloadState: Array.isArray(benchIds)
      ? 'array'
      : session.benchChampions === undefined && session.benchChampionIds === undefined
        ? 'missing'
        : 'invalid',
    ...(typeof session.allowSubsetChampionPicks === 'boolean'
      ? { allowSubsetChampionPicks: session.allowSubsetChampionPicks }
      : {}),
    ...(timerPhase ? { timerPhase } : {}),
    ...(mySpellIds ? { mySpellIds } : {}),
    ...(teammateHeroIds.length > 0 ? { teammateHeroIds } : {}),
    myHeroId,
    allyHeroIds,
    benchHeroIds
  }
}
