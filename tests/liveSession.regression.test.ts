import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildResolutionAwareCardSlots } from '../src/shared/layoutGeometry'
import type { ExtendedOcrResult } from '../src/main/ocr/augmentOcr'
import type { LiveMatchSnapshot } from '../src/main/game/liveWatcher'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  capture: vi.fn(),
  appendRecord: vi.fn().mockResolvedValue(undefined),
  request: vi.fn(),
  hasWindow: vi.fn(() => true),
  getBundle: vi.fn()
}))
vi.mock('electron', () => ({ screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) } }))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: vi.fn()
}))
vi.mock('../src/main/ocr/augmentOcr', () => ({
  captureScreenAndRecognizeAugments: mocks.capture,
  resetAutoOcrVisualCache: vi.fn()
}))
vi.mock('../src/main/data/matchHistoryStore', () => ({ appendLocalMatchRecord: mocks.appendRecord }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/window/windowManager', () => ({
  clearHudIdleDestroyTimer: vi.fn(),
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: () => true,
  scheduleIdleHudHibernation: vi.fn(),
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))
vi.mock('../src/main/game/windowTracker', () => ({ hasActiveGameWindow: mocks.hasWindow }))
vi.mock('node:https', () => ({ default: { Agent: class {}, request: mocks.request } }))

import { recomputeRealGameState, tickSpatialVisionAndCursor } from '../src/main/game/visionLoop'
import { ReadOnlyLiveWatcher } from '../src/main/game/liveWatcher'
import { confirmRecordedAugment, selectBuildArchetype, updateRecordedAugments } from '../src/main/game/gameplayActions'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { getAugmentSelection } from '../src/shared/augmentSelection'

function liveSnapshot(heroId = '222'): LiveMatchSnapshot {
  return {
    inGame: true, myHeroId: heroId, allyHeroIds: [heroId], enemyHeroIds: [], enemyPlayers: [],
    currentLevel: 7, currentGold: 1400, isDead: false, isAugmentMilestone: true,
    currentItemIds: [], myKills: 2, myDeaths: 1, myAssists: 3, gameTimeSec: 300,
    matchResult: 'unknown'
  }
}

function recognized(ids: string[], confidence = 0.95): ExtendedOcrResult {
  return {
    success: true, matchedAugmentIds: ids,
    cardSlots: buildResolutionAwareCardSlots(ids, 1920, 1080),
    confidence, elapsedMs: 10, rawTexts: [], visualChanged: true
  }
}

function mockLiveEndpoint(readPayload: () => unknown, readFailure: () => string | null = () => null): void {
  mocks.request.mockImplementation((_options: unknown, callback: (r: EventEmitter & {
    statusCode: number; resume: () => void
  }) => void) => {
    const req = Object.assign(new EventEmitter(), {
      destroy: vi.fn(),
      end: () => {
        const failure = readFailure()
        if (failure === 'timeout') { req.emit('timeout'); return }
        const res = Object.assign(new EventEmitter(), {
          statusCode: failure === 'http-error' ? 503 : 200,
          resume: vi.fn()
        })
        callback(res)
        const body = failure
          ? failure === 'malformed' ? '{bad json' : JSON.stringify({ allPlayers: [] })
          : JSON.stringify(readPayload())
        res.emit('data', Buffer.from(body))
        res.emit('end')
      }
    })
    return req
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-30T10:00:00+08:00'))
  vi.clearAllMocks()
  Object.assign(mocks.runtime, {
    simulatorActive: false, latestLive: null, latestLcu: null,
    gameState: makeGameState(), wasLiveInGame: false, wasInChampSelect: false,
    wasDeadInLive: false, lastLiveMatchStats: null, lastRespawnedAt: 0,
    resolvedMilestones: new Set(), milestoneAttempts: new Map(),
    currentPrefs: { autoOcrOnMilestone: true, releaseMainOnMatch: false },
    hudWindow: null, mainWindow: null, lastOcrScanAt: 0, ocrBusy: false,
    emptyOfferScans: 0, lastHoveredCardSlot: 1, matchEnteredAt: Date.now()
  })
  recomputeRealGameState() // Reset the production loop's module-local pending confirmations.
  mocks.getBundle.mockReturnValue(readSeedBundle())
  mocks.hasWindow.mockReturnValue(true)
})

afterEach(() => vi.useRealTimers())

describe('OCR confirmation and live session regressions', () => {
  it('confirms the actual choice through the gameplay action, unlocks shopping, then waits at the next milestone', () => {
    mocks.runtime.latestLive = { ...liveSnapshot('12'), currentLevel: 3, isDead: true }
    recomputeRealGameState()
    const state = updateRecordedAugments({ candidateAugmentIds: ['1205', '2087', '1068'] })
    const confirmed = confirmRecordedAugment('1205', getAugmentSelection(state).offerId)
    expect(confirmed.pickedAugmentIds).toEqual(['1205'])
    expect(mocks.runtime.resolvedMilestones.has(3)).toBe(true)
    const advice = computeLocalTacticalAdvice(mocks.getBundle(), confirmed, '12')
    expect(advice.route.style).toBe('AP')
    expect(advice.shopping.status).toBe('ready')
    expect(advice.immediateNextItem).not.toBeNull()
    mocks.runtime.latestLive.currentLevel = 7
    recomputeRealGameState()
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('unobserved')
    expect(computeLocalTacticalAdvice(mocks.getBundle(), mocks.runtime.gameState, '12').immediateNextItem).toBeNull()
  })

  it('rejects stale confirmations after a reroll and applies no partial update on invalid IDs', () => {
    const first = updateRecordedAugments({ candidateAugmentIds: ['1205', '2087'] })
    const staleId = getAugmentSelection(first).offerId
    updateRecordedAugments({ candidateAugmentIds: ['1030', '2087'] })
    const snapshot = mocks.runtime.gameState
    expect(() => confirmRecordedAugment('1205', staleId)).toThrow('刷新')
    expect(() => updateRecordedAugments({ pickedAugmentIds: ['1205'], candidateAugmentIds: ['invalid'] })).toThrow()
    expect(mocks.runtime.gameState).toBe(snapshot)
    expect(mocks.runtime.resolvedMilestones.size).toBe(0)
  })

  it('does not interpret clearing or replacing candidates as confirmation', () => {
    updateRecordedAugments({ candidateAugmentIds: ['1205', '2087'] })
    updateRecordedAugments({ candidateAugmentIds: [] })
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('pending-confirmation')
    expect(mocks.runtime.gameState.augmentSelection?.candidateIds).toEqual(['1205', '2087'])
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })

  it('ignores an in-flight OCR result after explicit confirmation', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState = observeAugmentOffer(mocks.runtime.gameState, ['2087', '1030'],
      recognized(['2087', '1030']).cardSlots)
    let finish: (result: ExtendedOcrResult) => void = () => { throw new Error('OCR did not start') }
    mocks.capture.mockImplementation(() => new Promise<ExtendedOcrResult>((resolve) => { finish = resolve }))
    const tick = tickSpatialVisionAndCursor()
    confirmRecordedAugment('2087', getAugmentSelection(mocks.runtime.gameState).offerId)
    finish(recognized(['2087', '1030']))
    await tick
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('confirmed')
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual(['2087'])
  })

  it('keeps a confirmed offer closed while its final frame is still visible', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    const state = updateRecordedAugments({ candidateAugmentIds: ['2087', '1030', '1068'] })
    confirmRecordedAugment('2087', getAugmentSelection(state).offerId)
    mocks.capture.mockResolvedValue(recognized(['2087', '1030', '1068']))
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('confirmed')
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
  })

  it('rejects another hero’s manual route and reopens confirmation after deleting a recorded choice', () => {
    mocks.runtime.gameState = makeGameState({ myHeroId: '12' })
    expect(() => selectBuildArchetype('22-route-ad-caster')).toThrow()
    selectBuildArchetype('12-route-ap')
    const state = updateRecordedAugments({ candidateAugmentIds: ['1205', '2087'] })
    confirmRecordedAugment('1205', getAugmentSelection(state).offerId)
    updateRecordedAugments({ pickedAugmentIds: [] })
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('unobserved')
    expect(mocks.runtime.resolvedMilestones.size).toBe(0)
  })

  it('never records a hovered or first card when the offer disappears', async () => {
    mocks.runtime.latestLive = liveSnapshot()
    recomputeRealGameState()
    mocks.capture.mockResolvedValueOnce(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    mocks.runtime.lastHoveredCardSlot = 1
    vi.advanceTimersByTime(1500)
    mocks.capture.mockResolvedValue(recognized([]))
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('pending-confirmation')
    expect(mocks.runtime.gameState.augmentSelection?.candidateIds).toEqual(['1205', '1030', '2087'])
    expect(mocks.runtime.resolvedMilestones.size).toBe(0)
  })

  it('BUG-001 confirms a reroll on the next stable frame, then resumes skipping idle OCR', async () => {
    mocks.runtime.latestLive = liveSnapshot()
    recomputeRealGameState()
    mocks.runtime.gameState = makeGameState({
      candidateAugmentIds: ['A', 'B', 'C'],
      cardSlots: buildResolutionAwareCardSlots(['A', 'B', 'C'], 1920, 1080)
    })
    let scanned = false
    mocks.capture.mockImplementation(async (_a, _b, _c, options: { skipIfUnchanged: boolean }) => {
      if (scanned && options.skipIfUnchanged) return { ...recognized([]), skippedUnchanged: true }
      scanned = true
      return recognized(['A', 'D', 'C'])
    })
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['A', 'B', 'C'])
    vi.advanceTimersByTime(500)
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['A', 'D', 'C'])
    vi.advanceTimersByTime(500)
    await tickSpatialVisionAndCursor()
    expect(mocks.capture.mock.calls.at(-1)?.[3].skipIfUnchanged).toBe(true)
  })

  it('BUG-001 confirms an initial partial offer even when the screen stops changing', async () => {
    mocks.runtime.latestLive = liveSnapshot()
    recomputeRealGameState()
    let scanned = false
    mocks.capture.mockImplementation(async (_a, _b, _c, options: { skipIfUnchanged: boolean }) => {
      if (scanned && options.skipIfUnchanged) return { ...recognized([]), skippedUnchanged: true }
      scanned = true
      return recognized(['A', 'B'], 0.8)
    })
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(0)
    vi.advanceTimersByTime(2300)
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['A', 'B'])
  })

  it('BUG-003 clears old picks, candidates and hover state on direct entry to a new match', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState.pickedAugmentIds = ['a', 'b', 'c', 'd', 'e', 'f']
    mocks.runtime.gameState.candidateAugmentIds = ['old']
    mocks.runtime.lastHoveredCardSlot = 3
    mocks.runtime.emptyOfferScans = 1
    mocks.runtime.latestLive = null
    recomputeRealGameState()
    mocks.runtime.latestLive = liveSnapshot('222')
    recomputeRealGameState()
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    expect(mocks.runtime.lastHoveredCardSlot).toBe(1)
    expect(mocks.runtime.emptyOfferScans).toBe(0)
    mocks.capture.mockResolvedValue(recognized(['A', 'B', 'C']))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(1)
  })

  it.each(['empty', 'malformed', 'http-error', 'timeout'])(
    'BUG-004 preserves the same session across a temporary %s response, records it once after exit',
    async (failure) => {
      let failNext = false
      const data = {
        activePlayer: { summonerName: 'player', level: 7 },
        allPlayers: [{ summonerName: 'player', championName: 'Jinx', team: 'ORDER' }],
        gameData: { gameTime: 300 }
      }
      mockLiveEndpoint(() => data, () => failNext ? failure : null)
      const watcher = new ReadOnlyLiveWatcher(() => readSeedBundle().heroes, (snap) => {
        mocks.runtime.latestLive = snap
        recomputeRealGameState()
      })
      try {
        watcher.start()
        await vi.advanceTimersByTimeAsync(0)
        mocks.runtime.gameState.pickedAugmentIds = ['chosen']
        const enteredAt = mocks.runtime.matchEnteredAt
        failNext = true
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.appendRecord).not.toHaveBeenCalled()
        expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
        expect(mocks.runtime.gameState.pickedAugmentIds).toEqual(['chosen'])
        failNext = false
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.runtime.matchEnteredAt).toBe(enteredAt)
        // One missing window poll is also insufficient evidence of an ended match.
        mocks.hasWindow.mockReturnValue(false)
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.appendRecord).not.toHaveBeenCalled()
        mocks.hasWindow.mockReturnValue(true)
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.runtime.gameState.pickedAugmentIds).toEqual(['chosen'])
        mocks.hasWindow.mockReturnValue(false)
        await vi.advanceTimersByTimeAsync(9000)
        expect(mocks.appendRecord).toHaveBeenCalledTimes(1)
        expect(mocks.appendRecord.mock.calls[0][0].pickedAugmentIds).toEqual(['chosen'])
        expect(mocks.runtime.gameState.connectionMode).toBe('disconnected')
      } finally { watcher.stop() }
    }
  )

  it.each([['Win', 'win'], ['', 'unknown']] as const)(
    'BUG-004 finalizes GameEnd result "%s" once and preserves the final clock before the next match', async (result, outcome) => {
    const data = {
      activePlayer: { summonerName: 'player', level: 18 },
      allPlayers: [{ summonerName: 'player', championName: 'Jinx', team: 'ORDER',
        scores: { kills: 10, deaths: 5, assists: 20 } }],
      events: { Events: [] as Array<{ EventName: string; Result?: string }> },
      gameData: { gameTime: 1200 }
    }
    mockLiveEndpoint(() => data)
    const watcher = new ReadOnlyLiveWatcher(() => readSeedBundle().heroes, (snap) => {
      mocks.runtime.latestLive = snap
      recomputeRealGameState()
    })
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      mocks.runtime.gameState.pickedAugmentIds = ['chosen']
      data.events.Events.push({ EventName: 'GameEnd', Result: result })
      data.gameData.gameTime = 1230
      await vi.advanceTimersByTimeAsync(1500)
      expect(mocks.appendRecord).toHaveBeenCalledTimes(1)
      expect(mocks.appendRecord.mock.calls[0][0]).toMatchObject({
        result: outcome, kills: 10, durationSec: 1230, pickedAugmentIds: ['chosen']
      })
      await vi.advanceTimersByTimeAsync(9000) // The endpoint keeps returning the same cumulative GameEnd.
      expect(mocks.appendRecord).toHaveBeenCalledTimes(1)
      expect(mocks.runtime.gameState.connectionMode).toBe('disconnected')
      data.events.Events = []
      data.gameData.gameTime = 1
      await vi.advanceTimersByTimeAsync(1500)
      expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
      expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    } finally { watcher.stop() }
    }
  )
})
