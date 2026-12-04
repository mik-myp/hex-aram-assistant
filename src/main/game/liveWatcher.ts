import { resolveHeroIdFromPlayer, readLiveSignals, readLiveRoster, liveItemIds, type RawLiveAllGameData } from './liveApiData'
import https from 'node:https'
import { hasActiveGameWindow } from './windowTracker'
import type { AllyPlayerLiveInfo, EnemyPlayerLiveInfo, GameModeSupport, HeroMeta, MatchOutcome, LivePickSignals } from '@shared/types'
import { assessLiveMode, type GameflowModeEvidence } from './gameflowMode'
import { unknownGameMode } from '@shared/gameMode'
import { findLocalPlayer } from './liveIdentity'

export interface LiveMatchSnapshot {
  inGame: boolean
  playerCount?: number
  modeSupport?: GameModeSupport
  myHeroId: string | null
  allyHeroIds: string[]
  enemyHeroIds: string[]
  enemyPlayers: EnemyPlayerLiveInfo[]
  allyPlayers?: AllyPlayerLiveInfo[]
  lastKillerHeroId?: string | null
  currentLevel: number
  currentGold: number
  isDead: boolean
  isAugmentMilestone: boolean
  currentItemIds: string[]
  myKills: number
  myDeaths: number
  myAssists: number
  gameTimeSec: number
  liveStats?: LivePickSignals
  matchResult: MatchOutcome
}

const httpsAgent = new https.Agent({
  rejectUnauthorized: false
})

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

const AUGMENT_LEVELS = new Set([3, 7, 11, 15])
const GAME_WINDOW_EXIT_GRACE_MS = 4500

export class ReadOnlyLiveWatcher {
  private timer: NodeJS.Timeout | null = null
  private hadActiveGame = false
  private pollInFlight = false
  private lastSnapKey = ''
  private consecutiveLiveFailures = 0
  private windowMissingSince: number | null = null
  private endedGameReported = false
  private getHeroes: () => Record<string, HeroMeta>
  private onUpdate: (snapshot: LiveMatchSnapshot | null) => void
  private readMode: () => Promise<GameflowModeEvidence | null>
  private shouldTrackPrecise: () => boolean
  private lastSnapshot: LiveMatchSnapshot | null = null

  constructor(
    getHeroes: () => Record<string, HeroMeta>,
    onUpdate: (snapshot: LiveMatchSnapshot | null) => void,
    readMode: () => Promise<GameflowModeEvidence | null> = async () => null,
    shouldTrackPrecise: () => boolean = () => false
  ) {
    this.getHeroes = getHeroes
    this.onUpdate = onUpdate
    this.readMode = readMode
    this.shouldTrackPrecise = shouldTrackPrecise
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
    const preciseWindow = this.shouldTrackPrecise()
    const key = snap
      ? [
          snap.myHeroId || '',
          JSON.stringify(snap.modeSupport),
          snap.liveStats?.summonerSpells.join(','),
          snap.liveStats?.lastCombatEventAt,
          Math.round((snap.liveStats?.stats.attackRange ?? 0) / 25),
          preciseWindow ? `${snap.gameTimeSec}:${JSON.stringify(snap.liveStats?.stats)}` : '',
          snap.currentLevel,
          Math.floor(snap.currentGold / 50),
          snap.isDead ? 1 : 0,
          snap.isAugmentMilestone ? 1 : 0,
          snap.currentItemIds.join(','),
          snap.allyHeroIds.join(','),
          JSON.stringify(snap.allyPlayers), snap.lastKillerHeroId,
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

  private liveFailure(): void {
    if (++this.consecutiveLiveFailures >= 3) this.invalidateMode()
  }

  private async pollOnce(): Promise<void> {
    if (this.pollInFlight) return
    this.pollInFlight = true
    try {
      // Zero-network idle short-circuit: do NOT open TCP/TLS sockets to 127.0.0.1:2999 when RiotWindowClass isn't open!
      if (!hasActiveGameWindow()) {
        this.consecutiveLiveFailures = 0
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
        this.liveFailure()
        // An unavailable API is not a match-end signal while the game window still exists.
        // Retain the last session until the window has actually exited through the grace period.
        return
      }
      this.consecutiveLiveFailures = 0
      const heroes = this.getHeroes()
      const active = data.activePlayer
      const mePlayer = findLocalPlayer(active, data.allPlayers)

      const myHeroId = mePlayer ? resolveHeroIdFromPlayer(mePlayer, heroes) : null
      const { allyPlayers, enemyPlayers, lastKillerHeroId } = readLiveRoster(data, mePlayer, heroes)
      const allyHeroIds = allyPlayers.map(player => player.heroId)
      const enemyHeroIds = enemyPlayers.map(player => player.heroId)

      const level = active?.level ?? 3
      const currentGold = Math.round(active?.currentGold ?? 1400)
      const isDead = Boolean(mePlayer?.isDead)
      const currentItemIds = liveItemIds(mePlayer)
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
        playerCount: data.allPlayers.length,
        modeSupport,
        myHeroId,
        allyHeroIds,
        enemyHeroIds,
        enemyPlayers, allyPlayers, lastKillerHeroId,
        currentLevel: level,
        currentGold,
        isDead,
        isAugmentMilestone: AUGMENT_LEVELS.has(level) || (isDead && level >= 7),
        currentItemIds,
        myKills,
        myDeaths,
        myAssists,
        gameTimeSec,
        liveStats: readLiveSignals(data, mePlayer),
        matchResult
      }, gameEnded) // Always retain final duration, even if only the clock changed.
      if (gameEnded) {
        this.hadActiveGame = false
        this.emitIfChanged(null)
      }
    } catch {
      this.liveFailure()
    } finally {
      this.pollInFlight = false
    }
  }
}
