import { createPickTracker } from '../src/main/game/augmentPickTracker'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildResolutionAwareCardSlots } from '../src/shared/layoutGeometry'
import type { ExtendedOcrResult } from '../src/main/ocr/augmentOcr'
import type { LiveMatchSnapshot } from '../src/main/game/liveWatcher'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  capture: vi.fn(),
  request: vi.fn(),
  hasWindow: vi.fn(() => true),
  elevationParity: vi.fn(() => ({ isSelfElevated: false, leagueElevatedMismatch: false })),
  updateElevationWarning: vi.fn(),
  getBundle: vi.fn(),
  toggleHud: vi.fn(),
  syncBounds: vi.fn(),
  diag: vi.fn()
}))
vi.mock('electron', () => ({ screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } }))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle, getSeedBundle: mocks.getBundle },
  broadcastGameState: vi.fn()
}))
vi.mock('../src/main/ocr/augmentOcr', () => ({
  captureScreenAndRecognizeAugments: mocks.capture,
  resetAutoOcrVisualCache: vi.fn()
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.diag }))
vi.mock('../src/main/window/windowManager', () => ({
  clearHudIdleDestroyTimer: vi.fn(),
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: () => true,
  scheduleIdleHudHibernation: vi.fn(),
  syncHudBoundsToLeagueWindow: mocks.syncBounds,
  updateElevationMismatchWarning: mocks.updateElevationWarning,
  toggleSpatialHud: mocks.toggleHud
}))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({ prewarmWindowsNativeOcr: vi.fn() }))
vi.mock('../src/main/game/windowTracker', () => ({
  hasActiveGameWindow: mocks.hasWindow,
  checkWindowsElevationParity: mocks.elevationParity,
  getActiveLeagueWindow: () => ({ isForeground: true })
}))
vi.mock('node:https', () => ({
  default: {
    Agent: class {
      destroy = vi.fn()
    },
    request: mocks.request
  }
}))

import {
  recomputeRealGameState,
  tickSpatialVisionAndCursor,
  triggerManualHudOcr
} from '../src/main/game/visionLoop'
import { ReadOnlyLiveWatcher } from '../src/main/game/liveWatcher'
import {
  pickSimulatorAugment,
  selectBuildArchetype,
  updateSimulatorState
} from '../src/main/game/gameplayActions'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { getAugmentSelection, shoppingAvailability } from '../src/shared/augmentSelection'
import { createSimulatorScene } from '../src/main/game/mockSimulator'
import { parseGameflowMode } from '../src/main/game/gameflowMode'

const liveHeroIds = ['222', '1', '12', '22', '32', '40', '53', '54', '63', '99']
function readModeFixture() {
  return Promise.resolve(
    parseGameflowMode({
      phase: 'InProgress',
      gameClient: { running: true },
      gameData: {
        gameId: 123,
        queue: { id: 2400 },
        isCustomGame: false,
        playerChampionSelections: liveHeroIds.map((championId) => ({
          championId: Number(championId)
        }))
      }
    })
  )
}
function liveDataFixture() {
  const heroes = readSeedBundle().heroes
  return {
    activePlayer: { summonerName: 'player', level: 7 },
    allPlayers: liveHeroIds.map((id, i) => ({
      summonerName: i ? `fixture-${i}` : 'player',
      championName: heroes[id].alias,
      team: i < 5 ? 'ORDER' : 'CHAOS',
      scores: { kills: i ? 0 : 10, deaths: i ? 0 : 5, assists: i ? 0 : 20 }
    })),
    events: { Events: [] as Array<{ EventName: string; Result?: string }> },
    gameData: { gameTime: 300, gameMode: 'ARAM', mapNumber: 12 }
  }
}

function liveSnapshot(heroId = '222'): LiveMatchSnapshot {
  return {
    modeSupport: {
      status: 'supported',
      queueId: 2400,
      gameId: '123',
      ruleset: 'unverified',
      reason: 'Mayhem fixture'
    },
    inGame: true,
    myHeroId: heroId,
    allyHeroIds: [heroId],
    enemyHeroIds: [],
    enemyPlayers: [],
    currentLevel: 7,
    currentGold: 1400,
    isDead: false,
    isAugmentMilestone: true,
    currentItemIds: [],
    gameTimeSec: 300
  }
}

function recognized(ids: string[], confidence = 0.95): ExtendedOcrResult {
  return {
    success: true,
    matchedAugmentIds: ids,
    cardSlots: buildResolutionAwareCardSlots(ids, 1920, 1080),
    confidence,
    elapsedMs: 10,
    rawTexts: [],
    visualChanged: true
  }
}

function mockLiveEndpoint(
  readPayload: () => unknown,
  readFailure: () => string | null = () => null
): void {
  mocks.request.mockImplementation(
    (
      _options: unknown,
      callback: (
        r: EventEmitter & {
          statusCode: number
          resume: () => void
        }
      ) => void
    ) => {
      const req = Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        end: () => {
          const failure = readFailure()
          if (failure === 'timeout') {
            req.emit('timeout')
            return
          }
          const res = Object.assign(new EventEmitter(), {
            statusCode: failure === 'http-error' ? 503 : 200,
            resume: vi.fn()
          })
          callback(res)
          const body = failure
            ? failure === 'malformed'
              ? '{bad json'
              : JSON.stringify({ allPlayers: [] })
            : JSON.stringify(readPayload())
          res.emit('data', Buffer.from(body))
          res.emit('end')
        }
      })
      return req
    }
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-30T10:00:00+08:00'))
  vi.clearAllMocks()
  Object.assign(mocks.runtime, {
    pickTracker: createPickTracker(),
    simulatorActive: false,
    latestLive: null,
    latestLcu: null,
    gameState: makeGameState(),
    wasLiveInGame: false,
    wasInChampSelect: false,
    wasDeadInLive: false,
    lastRespawnedAt: 0,
    closedOfferAt: new Map(),
    hudCaptureMaskRects: [],
    closedOfferMilestones: new Set(),
    milestoneAttempts: new Map(),
    currentPrefs: { autoOcrOnMilestone: true, releaseMainOnMatch: false },
    hudWindow: null,
    mainWindow: null,
    lastOcrScanAt: 0,
    ocrBusy: false,
    emptyOfferScans: 0
  })
  recomputeRealGameState() // Reset the production loop's module-local pending confirmations.
  mocks.getBundle.mockReturnValue(readSeedBundle())
  mocks.hasWindow.mockReturnValue(true)
  mocks.elevationParity.mockReturnValue({ isSelfElevated: false, leagueElevatedMismatch: false })
})

afterEach(() => vi.useRealTimers())

describe('OCR confirmation and live session regressions', () => {
  it('BUG-003 clears old picks, candidates and selection state on direct entry to a new match', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState.pickedAugmentIds = ['a', 'b', 'c', 'd', 'e', 'f']
    mocks.runtime.gameState.candidateAugmentIds = ['old']
    mocks.runtime.emptyOfferScans = 1
    mocks.runtime.latestLive = null
    recomputeRealGameState()
    mocks.runtime.latestLive = liveSnapshot('222')
    recomputeRealGameState()
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    expect(mocks.runtime.emptyOfferScans).toBe(0)
    mocks.capture.mockResolvedValue(recognized(['A', 'B', 'C']))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(1)
  })

  it.each(['empty', 'malformed', 'http-error', 'timeout'])(
    'BUG-004 preserves the same session across a temporary %s response and resets after exit',
    async (failure) => {
      let failNext = false
      const data = liveDataFixture()
      mockLiveEndpoint(
        () => data,
        () => (failNext ? failure : null)
      )
      const watcher = new ReadOnlyLiveWatcher(
        () => readSeedBundle().heroes,
        (snap) => {
          mocks.runtime.latestLive = snap
          recomputeRealGameState()
        },
        readModeFixture
      )
      try {
        watcher.start()
        await vi.advanceTimersByTimeAsync(0)
        mocks.runtime.gameState.pickedAugmentIds = ['chosen']
        const gameId = mocks.runtime.liveGameId
        failNext = true
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
        expect(mocks.runtime.gameState.modeSupport?.status).toBe('supported')
        expect(mocks.runtime.gameState.pickedAugmentIds).toEqual(['chosen'])
        failNext = false
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.runtime.liveGameId).toBe(gameId)
        mocks.hasWindow.mockReturnValue(false)
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.runtime.liveGameId).toBe(gameId)
        mocks.hasWindow.mockReturnValue(true)
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.runtime.gameState.pickedAugmentIds).toEqual(['chosen'])
        mocks.hasWindow.mockReturnValue(false)
        await vi.advanceTimersByTimeAsync(9000)
        expect(mocks.runtime.gameState.connectionMode).toBe('disconnected')
        expect(mocks.runtime.liveGameId).toBeNull()
        expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
      } finally {
        watcher.stop()
      }
    }
  )

  it.each(['Win', ''])(
    'BUG-004 closes GameEnd result "%s" once and preserves the final clock before the next match',
    async (result) => {
      const data = liveDataFixture()
      data.activePlayer.level = 18
      data.gameData.gameTime = 1200
      mockLiveEndpoint(() => data)
      const snapshots: Array<LiveMatchSnapshot | null> = []
      const watcher = new ReadOnlyLiveWatcher(
        () => readSeedBundle().heroes,
        (snap) => {
          snapshots.push(snap)
          mocks.runtime.latestLive = snap
          recomputeRealGameState()
        },
        readModeFixture
      )
      try {
        watcher.start()
        await vi.advanceTimersByTimeAsync(0)
        mocks.runtime.gameState.pickedAugmentIds = ['chosen']
        data.events.Events.push({ EventName: 'GameEnd', Result: result })
        data.gameData.gameTime = 1230
        await vi.advanceTimersByTimeAsync(1500)
        expect(snapshots.at(-2)).toMatchObject({ gameEnded: true, gameTimeSec: 1230 })
        expect(snapshots.at(-1)).toBeNull()
        const completedSnapshotCount = snapshots.length
        await vi.advanceTimersByTimeAsync(9000)
        expect(snapshots).toHaveLength(completedSnapshotCount)
        expect(mocks.runtime.gameState.connectionMode).toBe('disconnected')
        data.events.Events = []
        data.gameData.gameTime = 1
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
        expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
      } finally {
        watcher.stop()
      }
    }
  )

  it('auto-hides the HUD when entering an unsupported queue instead of leaving a lingering banner', () => {
    mocks.toggleHud.mockClear()
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: {
        status: 'unsupported',
        queueId: 450,
        gameId: '999',
        ruleset: 'unverified',
        reason: '当前模式不支持海克斯推荐，已暂停局内识屏与推荐'
      },
      myHeroId: '22',
      allyHeroIds: ['22'],
      enemyHeroIds: ['1'],
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 1400,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      gameTimeSec: 10
    }
    recomputeRealGameState()
    expect(mocks.toggleHud).toHaveBeenCalledWith(false, false)
  })

  it('checks Windows elevation parity when entering a live match on win32', () => {
    const platformSpy = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      mocks.elevationParity.mockReturnValueOnce({
        isSelfElevated: false,
        leagueElevatedMismatch: true
      })
      mocks.runtime.latestLive = liveSnapshot('22')
      recomputeRealGameState()
      expect(mocks.elevationParity).toHaveBeenCalledOnce()
      expect(mocks.updateElevationWarning).toHaveBeenCalledWith(true)
      expect(mocks.runtime.gameState.myHeroId).toBe('22')
    } finally {
      platformSpy.mockRestore()
    }
  })
  it('WIN-P0-1 caches Windows elevation checks for 15s and refreshes on a new match or newly supported mode', () => {
    const platformSpy = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      mocks.runtime.latestLive = liveSnapshot('22')
      recomputeRealGameState()
      expect(mocks.elevationParity).toHaveBeenCalledTimes(1)
      for (let tick = 0; tick < 14; tick++) {
        vi.advanceTimersByTime(1000)
        mocks.runtime.latestLive.currentGold += 10
        recomputeRealGameState()
      }
      expect(mocks.elevationParity).toHaveBeenCalledTimes(1)
      mocks.elevationParity.mockReturnValue({ isSelfElevated: false, leagueElevatedMismatch: true })
      vi.advanceTimersByTime(1000)
      recomputeRealGameState()
      expect(mocks.elevationParity).toHaveBeenCalledTimes(2)
      expect(mocks.updateElevationWarning).toHaveBeenLastCalledWith(true)
      mocks.runtime.latestLive.modeSupport!.gameId = '124'
      recomputeRealGameState()
      expect(mocks.elevationParity).toHaveBeenCalledTimes(3)
      mocks.runtime.gameState.modeSupport = undefined
      recomputeRealGameState()
      expect(mocks.elevationParity).toHaveBeenCalledTimes(4)
    } finally {
      platformSpy.mockRestore()
    }
  })
  it('WIN-P0-3 immediately aligns supported champ-select HUD and logs the mode decision', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: [],
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: '123',
        ruleset: 'unverified',
        reason: 'Mayhem'
      }
    }
    recomputeRealGameState()
    expect(mocks.toggleHud).toHaveBeenLastCalledWith(true, false)
    expect(mocks.syncBounds).toHaveBeenLastCalledWith(true)
    expect(mocks.toggleHud.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      mocks.syncBounds.mock.invocationCallOrder.at(-1)!
    )
    expect(mocks.diag).toHaveBeenCalledWith(
      'LCU',
      expect.stringMatching(/ChampSelect.*supported.*2400/)
    )
    mocks.toggleHud.mockClear()
    mocks.syncBounds.mockClear()
    mocks.runtime.hudWindow = { isDestroyed: () => false } as typeof mocks.runtime.hudWindow
    recomputeRealGameState()
    expect(mocks.toggleHud).not.toHaveBeenCalled()
    expect(mocks.syncBounds).not.toHaveBeenCalled()
  })
  it('keeps supported mode on the first two Live API failures and revokes on the third', async () => {
    let failed = false
    mockLiveEndpoint(liveDataFixture, () => (failed ? 'timeout' : null))
    const updates: Array<LiveMatchSnapshot | null> = []
    const watcher = new ReadOnlyLiveWatcher(
      () => readSeedBundle().heroes,
      (snap) => updates.push(snap),
      readModeFixture
    )
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      failed = true
      await vi.advanceTimersByTimeAsync(3000)
      expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
      await vi.advanceTimersByTimeAsync(1500)
      expect(updates.at(-1)?.modeSupport?.status).toBe('unknown')
      failed = false
      await vi.advanceTimersByTimeAsync(1500)
      expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
    } finally {
      watcher.stop()
    }
  })

  it('ignores zero attackRange on spawn and tolerates non-array Assisters on GameEnd', async () => {
    const base = liveDataFixture()
    const data: Record<string, unknown> = {
      ...base,
      activePlayer: {
        ...base.activePlayer,
        championStats: { attackRange: 0 }
      }
    }
    mockLiveEndpoint(() => data)
    const updates: Array<LiveMatchSnapshot | null> = []
    const watcher = new ReadOnlyLiveWatcher(
      () => readSeedBundle().heroes,
      (snap) => updates.push(snap),
      readModeFixture
    )
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(updates.at(-1)?.isMelee).toBeUndefined()

      data.activePlayer = {
        ...base.activePlayer,
        championStats: { attackRange: 550 }
      }
      await vi.advanceTimersByTimeAsync(1500)
      expect(updates.at(-1)?.isMelee).toBe(false)

      data.events = {
        Events: [
          {
            EventName: 'ChampionKill',
            EventTime: 900,
            KillerName: 'Enemy#KR1',
            Assisters: 42
          },
          { EventName: 'GameEnd', Result: 'Win', EventTime: 905 }
        ]
      }
      await vi.advanceTimersByTimeAsync(1500)
      expect(updates.some((snap) => snap?.gameEnded)).toBe(true)
      expect(updates.at(-1)).toBeNull()
    } finally {
      watcher.stop()
    }
  })
})
