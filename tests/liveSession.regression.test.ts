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
  onInternalLiveTick,
  shouldTrackPreciseLiveStats,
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
  mocks.capture.mockReset()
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
  it('updates visible anvil advice only when live crit crosses its cap threshold', async () => {
    const data = {
      ...liveDataFixture(),
      activePlayer: {
        summonerName: 'player',
        level: 7,
        championStats: { attackRange: 550, critChance: 0.85 }
      }
    }
    mockLiveEndpoint(() => data)
    const onUpdate = vi.fn((snapshot: LiveMatchSnapshot | null) => {
      mocks.runtime.latestLive = snapshot
      recomputeRealGameState()
    })
    const watcher = new ReadOnlyLiveWatcher(
      () => readSeedBundle().heroes,
      onUpdate,
      readModeFixture,
      onInternalLiveTick,
      () => true
    )
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(onUpdate).toHaveBeenCalledOnce()
      const advice = () =>
        computeLocalTacticalAdvice(mocks.getBundle(), mocks.runtime.gameState, '222', {
          forHud: true,
          drawerOpen: true
        })
      expect(advice().anvilFocus?.avoid).not.toContain('暴击率已近满')

      data.activePlayer.championStats.critChance = 0.88
      await vi.advanceTimersByTimeAsync(1500)
      expect(onUpdate).toHaveBeenCalledOnce()
      data.activePlayer.championStats.critChance = 0.9
      await vi.advanceTimersByTimeAsync(1500)
      expect(advice().anvilFocus?.avoid).toContain('暴击率已近满')
      expect(onUpdate).toHaveBeenCalledTimes(2)

      data.activePlayer.championStats.critChance = 0.95
      await vi.advanceTimersByTimeAsync(1500)
      expect(onUpdate).toHaveBeenCalledTimes(2)
      data.activePlayer.championStats.critChance = 0.8
      await vi.advanceTimersByTimeAsync(1500)
      expect(advice().anvilFocus?.avoid).not.toContain('暴击率已近满')
      expect(onUpdate).toHaveBeenCalledTimes(3)
    } finally {
      watcher.stop()
    }
  })

  it('does not rebroadcast ten Live API polls that only advance game time', async () => {
    const data = liveDataFixture()
    mockLiveEndpoint(() => data)
    const onUpdate = vi.fn()
    const watcher = new ReadOnlyLiveWatcher(
      () => readSeedBundle().heroes,
      onUpdate,
      readModeFixture
    )
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(onUpdate).toHaveBeenCalledTimes(1)
      for (let poll = 0; poll < 10; poll++) {
        data.gameData.gameTime += 1
        await vi.advanceTimersByTimeAsync(1500)
      }
      expect(onUpdate).toHaveBeenCalledTimes(1)
    } finally {
      watcher.stop()
    }
  })

  it('blocks automatic OCR when a connected match has no verified mode', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState.modeSupport = undefined
    mocks.capture.mockResolvedValue(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
  })

  it('blocks manual OCR in unsupported modes without capturing the screen', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState.modeSupport = {
      status: 'unsupported',
      queueId: 450,
      gameId: '123',
      ruleset: 'unverified',
      reason: '当前模式不支持海克斯推荐'
    }
    mocks.capture.mockResolvedValue(recognized(['1205', '1030', '2087']))
    await expect(triggerManualHudOcr()).rejects.toThrow('当前模式不支持')
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('discards a pending OCR result after mode admission is revoked', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    let finish!: (result: ExtendedOcrResult) => void
    mocks.capture.mockImplementation(
      () =>
        new Promise<ExtendedOcrResult>((resolve) => {
          finish = resolve
        })
    )
    const tick = tickSpatialVisionAndCursor()
    mocks.runtime.latestLive.modeSupport = undefined
    recomputeRealGameState()
    finish(recognized(['1205', '1030', '2087']))
    await tick
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })

  it('resets state when a different game ID arrives without a disconnected poll', () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState.pickedAugmentIds = ['1205']
    mocks.runtime.gameState.selectedArchetypeId = '22-route-ap'
    mocks.runtime.latestLive = liveSnapshot('22')
    mocks.runtime.latestLive.modeSupport!.gameId = '124'
    recomputeRealGameState()
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.selectedArchetypeId).toBeNull()
    expect(mocks.runtime.liveGameId).toBe('124')
  })

  it('clears the completed session and live game ID exactly once', () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState.pickedAugmentIds = ['1134']
    mocks.runtime.latestLive = null
    recomputeRealGameState()
    recomputeRealGameState()
    expect(mocks.runtime.gameState.connectionMode).toBe('disconnected')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.runtime.liveGameId).toBeNull()
  })

  it('counts three distinct stable Live samples over three seconds, without counting LCU recomputations', async () => {
    const data = {
      ...liveDataFixture(),
      activePlayer: { summonerName: 'player', level: 7, championStats: { attackRange: 125 } }
    }
    data.allPlayers[0].championName = readSeedBundle().heroes['22'].alias
    mockLiveEndpoint(() => data)
    const onUpdate = vi.fn((snapshot: LiveMatchSnapshot | null) => {
      mocks.runtime.latestLive = snapshot
      recomputeRealGameState()
    })
    const mode = async () =>
      parseGameflowMode({
        phase: 'InProgress',
        gameClient: { running: true },
        gameData: {
          gameId: 123,
          queue: { id: 2400 },
          isCustomGame: false,
          playerChampionSelections: liveHeroIds.map((id, i) => ({
            championId: Number(i === 0 ? '22' : id)
          }))
        }
      })
    const watcher = new ReadOnlyLiveWatcher(
      () => readSeedBundle().heroes,
      onUpdate,
      mode,
      onInternalLiveTick
    )
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.runtime.gameState.myHeroId).toBe('22')
      expect(mocks.runtime.gameState.modeSupport?.status).toBe('supported')
      expect(mocks.runtime.pickTracker.meleeRangeSamples).toBe(1)
      recomputeRealGameState()
      recomputeRealGameState()
      expect(mocks.runtime.pickTracker.meleeRangeSamples).toBe(1)
      expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1134')
      data.gameData.gameTime += 1.5
      await vi.advanceTimersByTimeAsync(1500)
      expect(mocks.runtime.pickTracker.meleeRangeSamples).toBe(2)
      expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1134')
      data.gameData.gameTime += 1.5
      await vi.advanceTimersByTimeAsync(1500)
      expect(onUpdate).toHaveBeenCalledTimes(1)
      expect(mocks.runtime.pickTracker.meleeRangeSamples).toBe(3)
      expect(mocks.runtime.gameState.pickedAugmentIds).toContain('1134')
      expect(shouldTrackPreciseLiveStats()).toBe(false)
      data.gameData.gameTime += 1.5
      await vi.advanceTimersByTimeAsync(1500)
      const settledCalls = onUpdate.mock.calls.length
      data.gameData.gameTime += 1.5
      await vi.advanceTimersByTimeAsync(1500)
      data.gameData.gameTime += 1.5
      await vi.advanceTimersByTimeAsync(1500)
      expect(onUpdate).toHaveBeenCalledTimes(settledCalls)
    } finally {
      watcher.stop()
    }
  })

  it('uses the exact full Riot ID instead of an earlier player with the same display name', async () => {
    const data = liveDataFixture()
    const payload = {
      ...data,
      activePlayer: { ...data.activePlayer, riotId: 'Mirror#self', riotIdGameName: 'Mirror' },
      allPlayers: data.allPlayers.map((player, index) => ({
        ...player,
        riotId: index === 1 ? 'Mirror#self' : `Mirror#other-${index}`,
        riotIdGameName: 'Mirror'
      }))
    }
    mockLiveEndpoint(() => payload)
    const watcher = new ReadOnlyLiveWatcher(
      () => readSeedBundle().heroes,
      (snapshot) => {
        mocks.runtime.latestLive = snapshot
        recomputeRealGameState()
      },
      readModeFixture
    )
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.runtime.gameState.myHeroId).toBe('1')
      expect(mocks.runtime.gameState.modeSupport?.status).toBe('supported')
    } finally {
      watcher.stop()
    }
  })

  it('does not rebroadcast ten Live API polls when only the game clock advances', async () => {
    const data = liveDataFixture()
    mockLiveEndpoint(() => data)
    const updates: Array<LiveMatchSnapshot | null> = []
    const watcher = new ReadOnlyLiveWatcher(
      () => readSeedBundle().heroes,
      (snapshot) => updates.push(snapshot),
      readModeFixture
    )
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(updates).toHaveLength(1)
      for (let tick = 0; tick < 10; tick++) {
        data.gameData.gameTime += 1
        await vi.advanceTimersByTimeAsync(1500)
      }
      expect(updates).toHaveLength(1)
    } finally {
      watcher.stop()
    }
  })

  it('BUG-024 closes manually observed cards even when automatic discovery is disabled', async () => {
    mocks.runtime.latestLive = { ...liveSnapshot('22'), isDead: true }
    recomputeRealGameState()
    mocks.runtime.currentPrefs.autoOcrOnMilestone = false
    mocks.capture.mockResolvedValueOnce(recognized(['1205', '1030', '2087']))
    await triggerManualHudOcr()
    vi.advanceTimersByTime(1500)
    mocks.capture.mockResolvedValue(recognized([]))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)
    vi.advanceTimersByTime(700)
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(3)
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(shoppingAvailability(mocks.runtime.gameState).status).toBe('ready')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    vi.advanceTimersByTime(3000)
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(3) // Do not start new discovery while disabled.
  })

  it('BUG-025 confirms quick closure on stable empty frames without another player action', async () => {
    mocks.runtime.latestLive = { ...liveSnapshot('22'), isDead: true }
    recomputeRealGameState()
    mocks.capture.mockResolvedValueOnce(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    vi.advanceTimersByTime(700)
    mocks.capture.mockResolvedValueOnce(recognized([]))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    expect(mocks.runtime.emptyOfferScans).toBe(1)
    mocks.capture.mockImplementation(async (_a, _b, _c, options: { skipIfUnchanged: boolean }) => ({
      ...recognized([]),
      visualChanged: false,
      skippedUnchanged: options.skipIfUnchanged
    }))
    vi.advanceTimersByTime(700)
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(3)
    expect(mocks.capture.mock.calls[2][3].skipIfUnchanged).toBe(false)
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('dismissed')
    expect(shoppingAvailability(mocks.runtime.gameState).status).toBe('ready')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })

  it.each([
    [false, 700],
    [true, 700],
    [false, 1000],
    [true, 1000]
  ] as const)('keeps cards open after one noisy miss (auto=%s, age=%s)', async (automatic, age) => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.currentPrefs.autoOcrOnMilestone = automatic
    const cards = recognized(['1205', '1030', '2087'])
    mocks.capture.mockResolvedValueOnce(cards)
    await triggerManualHudOcr()
    vi.advanceTimersByTime(age)
    mocks.capture.mockResolvedValueOnce(recognized([]))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    expect(mocks.runtime.emptyOfferScans).toBe(1)
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)

    vi.advanceTimersByTime(700)
    mocks.capture.mockResolvedValueOnce({ ...cards, visualChanged: false })
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(3)
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)
    expect(mocks.runtime.emptyOfferScans).toBe(0)
  })
})
