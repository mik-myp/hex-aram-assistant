import https from 'node:https'
import { hasActiveGameWindow } from './windowTracker'
import type { EnemyPlayerLiveInfo, GameModeSupport, HeroMeta, MatchOutcome } from '@shared/types'
import { assessLiveMode, type GameflowModeEvidence } from './gameflowMode'
import { unknownGameMode } from '@shared/gameMode'
import { findLocalPlayer } from './liveIdentity'

export interface LiveMatchSnapshot {
  inGame: boolean
  modeSupport?: GameModeSupport
  myHeroId: string | null
  allyHeroIds: string[]
  enemyHeroIds: string[]
  enemyPlayers: EnemyPlayerLiveInfo[]
  currentLevel: number
  currentGold: number
  isDead: boolean
  isAugmentMilestone: boolean
  currentItemIds: string[]
  myKills: number
  myDeaths: number
  myAssists: number
  gameTimeSec: number
  matchResult: MatchOutcome
}

const httpsAgent = new https.Agent({
  rejectUnauthorized: false
})

interface RawLiveAllGameData {
  activePlayer?: {
    summonerName?: string
    riotId?: string
    riotIdGameName?: string
    level?: number
    currentGold?: number
  }
  allPlayers?: Array<{
    summonerName?: string
    riotId?: string
    riotIdGameName?: string
    championName?: string
    rawChampionName?: string
    team?: 'ORDER' | 'CHAOS'
    isDead?: boolean
    scores?: {
      kills?: number
      deaths?: number
      assists?: number
    }
    items?: Array<{ itemID: number }>
  }>
  events?: {
    Events?: Array<{
      EventName?: string
      Result?: string
    }>
  }
  gameData?: {
    gameTime?: number
    gameMode?: string
    mapNumber?: number
  }
}

function readOnlyGetLive2999(): Promise<RawLiveAllGameData | null> {
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: 2999,
        path: '/liveclientdata/allgamedata',
        method: 'GET',
        agent: httpsAgent,
        signal: AbortSignal.timeout(1500),
        timeout: 1500
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          resolve(null)
          return
        }
        const chunks: Buffer[] = []
        res.on('error', () => resolve(null))
        res.on('aborted', () => resolve(null))
        res.on('data', (c) => chunks.push(Buffer.from(c)))
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')) as RawLiveAllGameData)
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

function resolveHeroIdFromPlayer(
  p: { championName?: string; rawChampionName?: string },
  heroes: Record<string, HeroMeta>
): string | null {
  const rawAlias = p.rawChampionName?.replace(/^game_character_displayname_/i, '').toLowerCase()
  const cname = p.championName?.trim()

  for (const h of Object.values(heroes)) {
    if (rawAlias && h.alias.toLowerCase() === rawAlias) return h.id
    if (cname && (h.name === cname || h.title === cname || h.alias === cname)) return h.id
  }
  return null
}

const AUGMENT_LEVELS = new Set([3, 7, 11, 15])
const GAME_WINDOW_EXIT_GRACE_MS = 4500

export class ReadOnlyLiveWatcher {
  private timer: NodeJS.Timeout | null = null
  private hadActiveGame = false
  private pollInFlight = false
  private lastSnapKey = ''
  private windowMissingSince: number | null = null
  private endedGameReported = false
  private getHeroes: () => Record<string, HeroMeta>
  private onUpdate: (snapshot: LiveMatchSnapshot | null) => void
  private readMode: () => Promise<GameflowModeEvidence | null>
  private lastSnapshot: LiveMatchSnapshot | null = null

  constructor(
    getHeroes: () => Record<string, HeroMeta>,
    onUpdate: (snapshot: LiveMatchSnapshot | null) => void,
    readMode: () => Promise<GameflowModeEvidence | null> = async () => null
  ) {
    this.getHeroes = getHeroes
    this.onUpdate = onUpdate
    this.readMode = readMode
  }

  start(): void {
    if (this.timer) return
    this.pollOnce().catch(() => {})
    this.timer = setInterval(() => {
      this.pollOnce().catch(() => {})
    }, 1500)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private emitIfChanged(snap: LiveMatchSnapshot | null, force = false): void {
    this.lastSnapshot = snap
    const key = snap
      ? [
          snap.myHeroId || '',
          JSON.stringify(snap.modeSupport),
          snap.currentLevel,
          Math.floor(snap.currentGold / 50),
          snap.isDead ? 1 : 0,
          snap.isAugmentMilestone ? 1 : 0,
          snap.currentItemIds.join(','),
          snap.allyHeroIds.join(','),
          `${snap.myKills}/${snap.myDeaths}/${snap.myAssists}:${snap.matchResult}`,
          snap.enemyPlayers
            .map((e) => `${e.heroId}:${e.kills}/${e.deaths}:${e.itemIds.join('.')}`)
            .join(';')
        ].join('|')
      : 'null'
    if (!force && key === this.lastSnapKey) return
    this.lastSnapKey = key
    this.onUpdate(snap)
  }

  private invalidateMode(): void {
    if (this.lastSnapshot?.modeSupport?.status === 'supported') {
      this.emitIfChanged({ ...this.lastSnapshot, modeSupport: unknownGameMode() })
    }
  }

  private async pollOnce(): Promise<void> {
    if (this.pollInFlight) return
    this.pollInFlight = true
    try {
      // Zero-network idle short-circuit: do NOT open TCP/TLS sockets to 127.0.0.1:2999 when RiotWindowClass isn't open!
      if (!hasActiveGameWindow()) {
        this.invalidateMode()
        if (this.hadActiveGame && this.windowMissingSince === null) {
          this.windowMissingSince = Date.now()
        }
        if (this.hadActiveGame && this.windowMissingSince !== null &&
          Date.now() - this.windowMissingSince >= GAME_WINDOW_EXIT_GRACE_MS) {
          this.hadActiveGame = false
          this.endedGameReported = false
          this.windowMissingSince = null
          this.emitIfChanged(null)
        }
        return
      }
      this.windowMissingSince = null

      const beforeMode = await this.readMode().catch(() => null)
      const data = await readOnlyGetLive2999()
      if (!data || !Array.isArray(data.allPlayers) || data.allPlayers.length === 0) {
        this.invalidateMode()
        // An unavailable API is not a match-end signal while the game window still exists.
        // Retain the last session until the window has actually exited through the grace period.
        return
      }
      const heroes = this.getHeroes()
      const active = data.activePlayer
      const mePlayer = findLocalPlayer(active, data.allPlayers)

      const myTeam = mePlayer?.team || 'ORDER'
      const myHeroId = mePlayer ? resolveHeroIdFromPlayer(mePlayer, heroes) : null
      const allyHeroIds: string[] = []
      const enemyHeroIds: string[] = []
      const rawEnemies: Array<{
        heroId: string
        kills: number
        deaths: number
        assists: number
        itemIds: string[]
      }> = []

      for (const p of data.allPlayers) {
        const hid = resolveHeroIdFromPlayer(p, heroes)
        if (!hid) continue
        if (p.team === myTeam) {
          allyHeroIds.push(hid)
        } else {
          enemyHeroIds.push(hid)
          rawEnemies.push({
            heroId: hid,
            kills: p.scores?.kills ?? 0,
            deaths: p.scores?.deaths ?? 0,
            assists: p.scores?.assists ?? 0,
            itemIds: (p.items || []).map((it) => String(it.itemID)).filter((id) => id !== '0')
          })
        }
      }

      const maxKills = Math.max(0, ...rawEnemies.map((e) => e.kills))
      const enemyPlayers: EnemyPlayerLiveInfo[] = rawEnemies.map((e) => ({
        ...e,
        isFedBoss: e.kills >= 5 && e.kills === maxKills && e.kills > e.deaths
      }))

      const level = active?.level ?? 3
      const currentGold = Math.round(active?.currentGold ?? 1400)
      const isDead = Boolean(mePlayer?.isDead)
      const currentItemIds = (mePlayer?.items || [])
        .map((it) => String(it.itemID))
        .filter((id) => id !== '0')
      const myKills = mePlayer?.scores?.kills ?? 0
      const myDeaths = mePlayer?.scores?.deaths ?? 0
      const myAssists = mePlayer?.scores?.assists ?? 0
      const gameTimeSec = Math.max(0, Math.round(data.gameData?.gameTime ?? 0))
      const modeSupport = assessLiveMode(beforeMode, await this.readMode().catch(() => null), {
        heroIds: [...allyHeroIds, ...enemyHeroIds], playerCount: data.allPlayers.length,
        activePlayerMatched: Boolean(mePlayer),
        gameMode: data.gameData?.gameMode, mapNumber: data.gameData?.mapNumber
      })

      let matchResult: MatchOutcome = 'unknown'
      let gameEnded = false
      const events = data.events?.Events
      if (Array.isArray(events)) {
        for (let i = events.length - 1; i >= 0; i--) {
          if (events[i]?.EventName === 'GameEnd') {
            gameEnded = true
            const r = String(events[i]?.Result || '').toLowerCase()
            if (r === 'win') matchResult = 'win'
            else if (r === 'lose') matchResult = 'loss'
            break
          }
        }
      }

      // GameEnd is cumulative: publish its final stats and close once, even if the window stays open.
      if (gameEnded && this.endedGameReported) return
      this.endedGameReported = gameEnded
      this.hadActiveGame = true
      this.emitIfChanged({
        inGame: true,
        modeSupport,
        myHeroId,
        allyHeroIds,
        enemyHeroIds,
        enemyPlayers,
        currentLevel: level,
        currentGold,
        isDead,
        isAugmentMilestone: AUGMENT_LEVELS.has(level) || (isDead && level >= 7),
        currentItemIds,
        myKills,
        myDeaths,
        myAssists,
        gameTimeSec,
        matchResult
      }, gameEnded) // Always retain final duration, even if only the clock changed.
      if (gameEnded) {
        this.hadActiveGame = false
        this.emitIfChanged(null)
      }
    } catch {
      this.invalidateMode() // Preserve the session, never preserve permission to recognize a stale mode.
    } finally {
      this.pollInFlight = false
    }
  }
}
