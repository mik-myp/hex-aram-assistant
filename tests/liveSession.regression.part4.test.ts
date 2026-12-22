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
import { confirmCurrentMayhemMode } from '../src/main/game/manualModeConfirmation'
import { unknownGameMode } from '../src/shared/gameMode'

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
    manualCombatPeekActive: false,
    manualCombatPeekOpenedAt: 0,
    manualCombatPeekUntil: 0,
    manualCombatPeekInteractionActive: false,
    hudShoppingDrawerOpen: false,
    hudInteractiveHovered: false,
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
  it('preserves a HUD manually opened just before the delayed resurrection snapshot', () => {
    mocks.runtime.latestLive = { ...liveSnapshot(), isDead: true }
    recomputeRealGameState()
    Object.assign(mocks.runtime, {
      manualCombatPeekActive: true,
      manualCombatPeekOpenedAt: Date.now(),
      manualCombatPeekUntil: Date.now() + 12_000,
      hudShoppingDrawerOpen: false
    })
    vi.advanceTimersByTime(1500)
    mocks.runtime.latestLive = liveSnapshot()

    recomputeRealGameState()

    expect(mocks.runtime.manualCombatPeekActive).toBe(true)
    expect(mocks.runtime.lastRespawnedAt).toBe(Date.now())
  })
  it.each(['new-live', 'champ-select', 'disconnect'] as const)(
    'clears hover, shopping drawer and respawn grace when entering %s',
    (target) => {
      mocks.runtime.wasLiveInGame = true
      mocks.runtime.wasInChampSelect = false
      mocks.runtime.lastRespawnedAt = Date.now() - 1000
      mocks.runtime.hudInteractiveHovered = true
      mocks.runtime.hudShoppingDrawerOpen = true
      if (target === 'new-live') {
        mocks.runtime.liveGameId = 'old-game'
        mocks.runtime.latestLive = {
          ...liveSnapshot(),
          modeSupport: { ...liveSnapshot().modeSupport!, gameId: 'new-game' }
        }
      } else if (target === 'champ-select') {
        mocks.runtime.latestLcu = {
          inChampSelect: true,
          gameId: 'new-game',
          myHeroId: '22',
          allyHeroIds: ['22'],
          benchHeroIds: []
        }
      } else {
        mocks.runtime.latestLive = null
        mocks.runtime.latestLcu = null
      }

      recomputeRealGameState()

      expect(mocks.runtime.hudInteractiveHovered).toBe(false)
      expect(mocks.runtime.hudShoppingDrawerOpen).toBe(false)
      expect(mocks.runtime.manualCombatPeekActive).toBe(false)
      expect(mocks.runtime.manualCombatPeekUntil).toBe(0)
      if (target !== 'new-live') expect(mocks.runtime.lastRespawnedAt).toBe(0)
    }
  )
  it('resets manual hiding on a fresh match and fresh champion selection', () => {
    mocks.runtime.manuallyHiddenHud = true
    mocks.runtime.latestLive = liveSnapshot()
    recomputeRealGameState()
    expect(mocks.runtime.manuallyHiddenHud).toBe(false)
    mocks.runtime.manuallyHiddenHud = true
    mocks.runtime.latestLive = null
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      myHeroId: '22',
      allyHeroIds: [],
      benchHeroIds: []
    }
    recomputeRealGameState()
    expect(mocks.runtime.manuallyHiddenHud).toBe(false)
  })
  it('retains manual selection permission across recomputations and clears it on session change', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '123',
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: [],
      modeSupport: unknownGameMode()
    }
    recomputeRealGameState()
    expect(mocks.runtime.gameState.modeSupport?.status).toBe('unknown')
    confirmCurrentMayhemMode()
    for (let i = 0; i < 3; i++) {
      recomputeRealGameState()
      expect(mocks.runtime.gameState.modeSupport?.manualConfirmed).toBe(true)
    }
    mocks.runtime.latestLcu = { ...mocks.runtime.latestLcu, gameId: '124' }
    recomputeRealGameState()
    expect(mocks.runtime.gameState.modeSupport?.status).toBe('unknown')
    expect(mocks.runtime.manualChampModeSignature).toBe('')
    expect(mocks.runtime.manualModeSignature).toBe('')
  })
  it.each(['disconnect', 'live', 'simulation'] as const)(
    'clears selection permission when entering %s and does not reuse it later',
    (target) => {
      const lcu = {
        inChampSelect: true,
        gameId: '123',
        myHeroId: '22',
        allyHeroIds: ['22'],
        benchHeroIds: [],
        modeSupport: unknownGameMode()
      }
      mocks.runtime.latestLcu = lcu
      recomputeRealGameState()
      confirmCurrentMayhemMode()
      mocks.runtime.latestLcu = null
      if (target === 'live')
        mocks.runtime.latestLive = { ...liveSnapshot(), modeSupport: unknownGameMode() }
      if (target === 'simulation') mocks.runtime.simulatorActive = true
      recomputeRealGameState()
      expect(mocks.runtime.manualChampModeSignature).toBe('')
      if (target === 'live') expect(mocks.runtime.gameState.modeSupport?.status).toBe('unknown')
      mocks.runtime.latestLive = null
      mocks.runtime.simulatorActive = false
      mocks.runtime.latestLcu = lcu
      recomputeRealGameState()
      expect(mocks.runtime.gameState.modeSupport?.status).toBe('unknown')
    }
  )
  it('revokes manual selection permission and hides the HUD on explicit unsupported evidence', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true,
      gameId: '123',
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: [],
      modeSupport: unknownGameMode()
    }
    recomputeRealGameState()
    confirmCurrentMayhemMode()
    mocks.runtime.latestLcu.modeSupport = {
      ...unknownGameMode(),
      status: 'unsupported',
      queueId: 450
    }
    recomputeRealGameState()
    expect(mocks.runtime.gameState.modeSupport?.status).toBe('unsupported')
    expect(mocks.runtime.manualChampModeSignature).toBe('')
    expect(mocks.toggleHud).toHaveBeenLastCalledWith(false, false)
    expect(() => confirmCurrentMayhemMode()).toThrow('模式未知')
  })
})
