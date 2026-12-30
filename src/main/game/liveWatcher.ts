import {
  resolveHeroIdFromPlayer,
  readLiveSignals,
  readLiveRoster,
  liveItemIds,
  type LiveDeathEvent,
  type RawLiveAllGameData
} from './liveApiData'
import https from 'node:https'
import { hasActiveGameWindow } from './windowTracker'
import type {
  AllyPlayerLiveInfo,
  EnemyPlayerLiveInfo,
  GameModeSupport,
  HeroMeta,
  ItemMeta,
  LivePickSignals
} from '@shared/types'
import { assessLiveMode, type GameflowModeEvidence } from './gameflowMode'
import { unknownGameMode } from '@shared/gameMode'
import { critPurchaseDiscount, reachedLateShoppingStage } from '@shared/liveStats'
import { findLocalPlayer } from './liveIdentity'
import { hudShoppingGold, livePlayerProjection } from '@shared/hudProjection'
import { CounterObservation } from './counterObservation'
import { EnemyInventoryTracker } from './enemyInventoryTracker'
import { perfTelemetry } from '../logger/perfTelemetry'

export interface LiveMatchSnapshot {
  inGame: boolean
  playerCount?: number
  liveGameMode?: string
  liveMapNumber?: number
  modeSupport?: GameModeSupport
  myHeroId: string | null
  allyHeroIds: string[]
  enemyHeroIds: string[]
  enemyPlayers: EnemyPlayerLiveInfo[]
  enemyPurchases?: import('@shared/types').EnemyPurchaseEvent[]
  allyPlayers?: AllyPlayerLiveInfo[]
  repeatedKiller?: boolean
  lastKillerHeroId?: string | null
  lastDeathEvent?: LiveDeathEvent
  ambiguousDeathEvent?: LiveDeathEvent
  currentLevel: number
  currentGold: number
  isDead: boolean
  isAugmentMilestone: boolean
  currentItemIds: string[]
  gameTimeSec: number
  gameEnded?: boolean
  liveStats?: LivePickSignals
  isMelee?: boolean
}

function readOnlyGetLive2999(agent: https.Agent): Promise<RawLiveAllGameData | null> {
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: 2999,
        path: '/liveclientdata/allgamedata',
        method: 'GET',
        agent,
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
  private agent: https.Agent | null = null
  private generation = 0
  private modeLatch: { key: string; support: GameModeSupport } | null = null
  private melee: boolean | undefined
  private rangeChangeTicks = 0
  private counterObservation = new CounterObservation()
  private enemyInventory = new EnemyInventoryTracker()
  private lastSnapshot: LiveMatchSnapshot | null = null

  constructor(
    getHeroes: () => Record<string, HeroMeta>,
    onUpdate: (snapshot: LiveMatchSnapshot | null) => void,
    readMode: () => Promise<GameflowModeEvidence | null> = async () => null,
    private onLiveTick: (snapshot: LiveMatchSnapshot) => void = () => {},
    private detailsVisible: () => boolean = () => false,
    private getItems: () => Record<string, ItemMeta> = () => ({})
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
    this.generation++
    this.agent?.destroy()
    this.agent = null
    this.modeLatch = null
    this.melee = undefined
    this.rangeChangeTicks = 0
    this.hadActiveGame = false
    this.endedGameReported = false
    this.consecutiveLiveFailures = 0
    this.windowMissingSince = null
    this.lastSnapKey = ''
    this.counterObservation.reset()
    this.enemyInventory.reset()
    this.lastSnapshot = null
    perfTelemetry.setActive(false)
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private emitIfChanged(snap: LiveMatchSnapshot | null, force = false): void {
    if (!snap) {
      this.counterObservation.reset()
      this.enemyInventory.reset()
    }
    this.lastSnapshot = snap
    const drawerOpen = snap !== null && this.detailsVisible()
    const key = snap
      ? [
          snap.myHeroId || '',
          JSON.stringify(snap.modeSupport),
          snap.liveStats?.summonerSpells.join(','),
          snap.isMelee,
          critPurchaseDiscount(snap.liveStats?.stats.critChance),
          snap.currentLevel,
          reachedLateShoppingStage(snap),
          drawerOpen ? hudShoppingGold(snap.currentGold) : null,
          snap.isDead ? 1 : 0,
          snap.isAugmentMilestone ? 1 : 0,
          [...snap.currentItemIds].sort().join(','),
          snap.allyHeroIds.join(','),
          livePlayerProjection(snap.allyPlayers ?? []),
          snap.isDead ? snap.lastKillerHeroId : null,
          snap.isDead && snap.repeatedKiller,
          livePlayerProjection(snap.enemyPlayers, snap.isDead || drawerOpen)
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
    this.modeLatch = null
    if (++this.consecutiveLiveFailures >= 3) {
      this.invalidateMode()
      perfTelemetry.setActive(false)
    }
  }

  private async pollOnce(): Promise<void> {
    if (this.pollInFlight) return
    this.pollInFlight = true
    const generation = this.generation
    const started = performance.now()
    let attempted = false
    try {
      // Zero-network idle short-circuit: do NOT open TCP/TLS sockets to 127.0.0.1:2999 when RiotWindowClass isn't open!
      if (!hasActiveGameWindow()) {
        this.modeLatch = null
        this.melee = undefined
        this.consecutiveLiveFailures = 0
        this.invalidateMode()
        if (this.hadActiveGame && this.windowMissingSince === null) {
          this.windowMissingSince = Date.now()
        }
        if (
          this.hadActiveGame &&
          this.windowMissingSince !== null &&
          Date.now() - this.windowMissingSince >= GAME_WINDOW_EXIT_GRACE_MS
        ) {
          this.hadActiveGame = false
          this.endedGameReported = false
          this.windowMissingSince = null
          this.emitIfChanged(null)
          perfTelemetry.setActive(false)
        }
        return
      }
      this.windowMissingSince = null

      attempted = true
      this.agent ??= new https.Agent({
        rejectUnauthorized: false,
        keepAlive: true,
        maxSockets: 2,
        keepAliveMsecs: 15_000
      })
      const data = await readOnlyGetLive2999(this.agent)
      if (generation !== this.generation) return
      if (!data || !Array.isArray(data.allPlayers) || data.allPlayers.length === 0) {
        this.liveFailure()
        // An unavailable API is not a match-end signal while the game window still exists.
        // Retain the last session until the window has actually exited through the grace period.
        return
      }
      this.consecutiveLiveFailures = 0
      const heroes = this.getHeroes()
      const items = this.getItems()
      const active = data.activePlayer
      const mePlayer = findLocalPlayer(active, data.allPlayers)

      const myHeroId = mePlayer ? resolveHeroIdFromPlayer(mePlayer, heroes) : null
      const { allyPlayers, enemyPlayers, lastKillerHeroId, lastDeathEvent, ambiguousDeathEvent } =
        readLiveRoster(data, mePlayer, heroes, items)
      const allyHeroIds = allyPlayers.map((player) => player.heroId)
      const enemyHeroIds = enemyPlayers.map((player) => player.heroId)

      const level = active?.level ?? 3
      const currentGold = active?.currentGold ?? 1400
      const isDead = Boolean(mePlayer?.isDead)
      const currentItemIds = liveItemIds(mePlayer, items)
      const gameTimeSec = Math.max(0, Math.round(data.gameData?.gameTime ?? 0))
      const gameEnded = data.events?.Events?.some((event) => event.EventName === 'GameEnd') === true
      if (gameEnded && this.endedGameReported) return
      perfTelemetry.setActive(true)
      const latchKey = JSON.stringify([
        data.gameData?.gameMode,
        data.gameData?.mapNumber,
        myHeroId,
        [...allyHeroIds, ...enemyHeroIds].sort()
      ])
      let modeSupport: GameModeSupport
      if (this.modeLatch?.key === latchKey) {
        modeSupport = this.modeLatch.support
        perfTelemetry.record('lcuModeSkippedByLatchCount')
      } else {
        perfTelemetry.record('lcuModePollCount')
        const beforeMode = await this.readMode().catch(() => null)
        perfTelemetry.record('lcuModePollCount')
        const afterMode = await this.readMode().catch(() => null)
        if (generation !== this.generation) return
        modeSupport = assessLiveMode(beforeMode, afterMode, {
          heroIds: [...allyHeroIds, ...enemyHeroIds],
          playerCount: data.allPlayers.length,
          activePlayerMatched: Boolean(mePlayer),
          gameMode: data.gameData?.gameMode,
          mapNumber: data.gameData?.mapNumber
        })
        this.modeLatch =
          modeSupport.status === 'unknown' ? null : { key: latchKey, support: modeSupport }
      }

      const liveStats = readLiveSignals(data, mePlayer)
      const range = liveStats?.stats.attackRange ?? 0
      if (this.melee === undefined && range > 0) this.melee = range < 300
      const changedRangeClass = this.melee ? range >= 320 : range > 0 && range <= 280
      this.rangeChangeTicks = changedRangeClass ? this.rangeChangeTicks + 1 : 0
      if (this.rangeChangeTicks >= 3) {
        this.melee = !this.melee
        this.rangeChangeTicks = 0
      }
      const enemyPurchases = this.enemyInventory.observe({
        matchKey: latchKey,
        enemyPlayers,
        items,
        gameTimeSec
      })
      const snapshot: LiveMatchSnapshot = {
        inGame: true,
        playerCount: data.allPlayers.length,
        liveGameMode: data.gameData?.gameMode,
        liveMapNumber: data.gameData?.mapNumber,
        modeSupport,
        myHeroId,
        allyHeroIds,
        enemyHeroIds,
        enemyPlayers,
        ...(enemyPurchases.length > 0 ? { enemyPurchases } : {}),
        allyPlayers,
        lastKillerHeroId,
        lastDeathEvent,
        ambiguousDeathEvent,
        currentLevel: level,
        currentGold,
        isDead,
        isAugmentMilestone: AUGMENT_LEVELS.has(level) || (isDead && level >= 7),
        currentItemIds,
        gameTimeSec,
        gameEnded,
        liveStats,
        isMelee: this.melee
      }
      this.endedGameReported = gameEnded
      this.hadActiveGame = true
      perfTelemetry.record('livePollCount', performance.now() - started)
      attempted = false
      const confirmed = this.counterObservation.sample(snapshot)
      this.emitIfChanged(confirmed, gameEnded)
      this.onLiveTick(confirmed)
      if (gameEnded) {
        this.hadActiveGame = false
        this.modeLatch = null
        this.melee = undefined
        this.emitIfChanged(null)
        perfTelemetry.setActive(false)
      }
    } catch {
      this.liveFailure()
    } finally {
      this.pollInFlight = false
      if (attempted) perfTelemetry.record('livePollCount', performance.now() - started)
    }
  }
}
