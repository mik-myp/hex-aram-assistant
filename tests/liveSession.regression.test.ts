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
  appendRecord: vi.fn().mockResolvedValue(undefined),
  request: vi.fn(),
  hasWindow: vi.fn(() => true),
  elevationParity: vi.fn(() => ({ isSelfElevated: false, leagueElevatedMismatch: false })),
  updateElevationWarning: vi.fn(),
  getBundle: vi.fn(),
  toggleHud: vi.fn(), syncBounds: vi.fn(), diag: vi.fn()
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
  checkWindowsElevationParity: mocks.elevationParity
}))
vi.mock('node:https', () => ({ default: { Agent: class {}, request: mocks.request } }))

import { recomputeRealGameState, tickSpatialVisionAndCursor, triggerManualHudOcr } from '../src/main/game/visionLoop'
import { ReadOnlyLiveWatcher } from '../src/main/game/liveWatcher'
import { pickSimulatorAugment, selectBuildArchetype, updateSimulatorState } from '../src/main/game/gameplayActions'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { getAugmentSelection, shoppingAvailability } from '../src/shared/augmentSelection'
import { createSimulatorScene } from '../src/main/game/mockSimulator'
import { parseGameflowMode } from '../src/main/game/gameflowMode'

const liveHeroIds = ['222', '1', '12', '22', '32', '40', '53', '54', '63', '99']
function readModeFixture() {
  return Promise.resolve(parseGameflowMode({ phase: 'InProgress', gameClient: { running: true },
    gameData: { gameId: 123, queue: { id: 2400 }, isCustomGame: false,
      playerChampionSelections: liveHeroIds.map(championId => ({ championId: Number(championId) })) } }))
}
function liveDataFixture() {
  const heroes = readSeedBundle().heroes
  return {
    activePlayer: { summonerName: 'player', level: 7 },
    allPlayers: liveHeroIds.map((id, i) => ({ summonerName: i ? `fixture-${i}` : 'player',
      championName: heroes[id].alias, team: i < 5 ? 'ORDER' : 'CHAOS',
      scores: { kills: i ? 0 : 10, deaths: i ? 0 : 5, assists: i ? 0 : 20 } })),
    events: { Events: [] as Array<{ EventName: string; Result?: string }> },
    gameData: { gameTime: 300, gameMode: 'ARAM', mapNumber: 12 }
  }
}

function liveSnapshot(heroId = '222'): LiveMatchSnapshot {
  return {
    modeSupport: { status: 'supported', queueId: 2400, gameId: '123', ruleset: 'unverified', reason: 'Mayhem fixture' },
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
    pickTracker: createPickTracker(), simulatorActive: false, latestLive: null, latestLcu: null,
    gameState: makeGameState(), wasLiveInGame: false, wasInChampSelect: false,
    wasDeadInLive: false, lastLiveMatchStats: null, lastRespawnedAt: 0,
    closedOfferAt: new Map(), hudCaptureMaskRects: [],
    closedOfferMilestones: new Set(), milestoneAttempts: new Map(),
    currentPrefs: { autoOcrOnMilestone: true, releaseMainOnMatch: false },
    hudWindow: null, mainWindow: null, lastOcrScanAt: 0, ocrBusy: false,
    emptyOfferScans: 0, matchEnteredAt: Date.now()
  })
  recomputeRealGameState() // Reset the production loop's module-local pending confirmations.
  mocks.getBundle.mockReturnValue(readSeedBundle())
  mocks.hasWindow.mockReturnValue(true)
  mocks.elevationParity.mockReturnValue({ isSelfElevated: false, leagueElevatedMismatch: false })
})

afterEach(() => vi.useRealTimers())

describe('OCR confirmation and live session regressions', () => {
  it('does not rebroadcast ten Live API polls that only advance game time', async () => {
    const data = liveDataFixture()
    mockLiveEndpoint(() => data)
    const onUpdate = vi.fn()
    const watcher = new ReadOnlyLiveWatcher(() => readSeedBundle().heroes, onUpdate, readModeFixture)
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(onUpdate).toHaveBeenCalledTimes(1)
      for (let poll = 0; poll < 10; poll++) {
        data.gameData.gameTime += 1
        await vi.advanceTimersByTimeAsync(1500)
      }
      expect(onUpdate).toHaveBeenCalledTimes(1)
    } finally { watcher.stop() }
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
      status: 'unsupported', queueId: 450, gameId: '123', ruleset: 'unverified',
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
    mocks.capture.mockImplementation(() => new Promise<ExtendedOcrResult>(resolve => { finish = resolve }))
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

  it('does not add non-Mayhem games to local Mayhem history', () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    mocks.runtime.latestLive.modeSupport = { status: 'unsupported', queueId: 450,
      gameId: '123', ruleset: 'unverified', reason: '当前模式不支持海克斯推荐' }
    recomputeRealGameState()
    mocks.runtime.latestLive = null
    recomputeRealGameState()
    expect(mocks.appendRecord).not.toHaveBeenCalled()
  })

  it('uses the exact full Riot ID instead of an earlier player with the same display name', async () => {
    const data = liveDataFixture()
    const payload = { ...data,
      activePlayer: { ...data.activePlayer, riotId: 'Mirror#self', riotIdGameName: 'Mirror' },
      allPlayers: data.allPlayers.map((player, index) => ({ ...player,
        riotId: index === 1 ? 'Mirror#self' : `Mirror#other-${index}`, riotIdGameName: 'Mirror' })) }
    mockLiveEndpoint(() => payload)
    const watcher = new ReadOnlyLiveWatcher(() => readSeedBundle().heroes, snapshot => {
      mocks.runtime.latestLive = snapshot
      recomputeRealGameState()
    }, readModeFixture)
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.runtime.gameState.myHeroId).toBe('1')
      expect(mocks.runtime.gameState.modeSupport?.status).toBe('supported')
    } finally { watcher.stop() }
  })

  it('does not rebroadcast ten Live API polls when only the game clock advances', async () => {
    const data = liveDataFixture()
    mockLiveEndpoint(() => data)
    const updates: Array<LiveMatchSnapshot | null> = []
    const watcher = new ReadOnlyLiveWatcher(() => readSeedBundle().heroes, snapshot => updates.push(snapshot), readModeFixture)
    try {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(updates).toHaveLength(1)
      for (let tick = 0; tick < 10; tick++) {
        data.gameData.gameTime += 1
        await vi.advanceTimersByTimeAsync(1500)
      }
      expect(updates).toHaveLength(1)
    } finally { watcher.stop() }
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
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)
    vi.advanceTimersByTime(500)
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(shoppingAvailability(mocks.runtime.gameState).status).toBe('ready')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    vi.advanceTimersByTime(3000)
    mocks.capture.mockClear()
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).not.toHaveBeenCalled() // Do not start new discovery while disabled.
  })

  it('BUG-025 confirms quick closure on stable empty frames without another player action', async () => {
    mocks.runtime.latestLive = { ...liveSnapshot('22'), isDead: true }
    recomputeRealGameState()
    mocks.capture.mockResolvedValueOnce(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    vi.advanceTimersByTime(600)
    mocks.capture.mockResolvedValueOnce(recognized([]))
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.emptyOfferScans).toBe(1)
    mocks.capture.mockImplementation(async (_a, _b, _c, options: { skipIfUnchanged: boolean }) => ({
      ...recognized([]), visualChanged: false, skippedUnchanged: options.skipIfUnchanged
    }))
    vi.advanceTimersByTime(1300)
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('dismissed')
    expect(shoppingAvailability(mocks.runtime.gameState).status).toBe('ready')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })

  it.each([[false, 600], [true, 600], [false, 1000], [true, 1000]] as const)(
    'keeps cards open after one noisy miss (auto=%s, age=%s)', async (automatic, age) => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.currentPrefs.autoOcrOnMilestone = automatic
    const cards = recognized(['1205', '1030', '2087'])
    mocks.capture.mockResolvedValueOnce(cards)
    await triggerManualHudOcr()
    vi.advanceTimersByTime(age)
    mocks.capture.mockResolvedValueOnce(recognized([]))
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)
    vi.advanceTimersByTime(500)
    mocks.capture.mockResolvedValueOnce({ ...cards, visualChanged: false })
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)
    expect(mocks.runtime.emptyOfferScans).toBe(0)
  })

  it('BUG-016 exits an idle simulation automatically when a real match starts', () => {
    mocks.runtime.simulatorActive = true
    mocks.runtime.gameState = createSimulatorScene('fountain-buy', mocks.getBundle())
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    expect(mocks.runtime.simulatorActive).toBe(false)
    expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
    expect(mocks.runtime.gameState.myHeroId).toBe('22')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })
  it('BUG-016 clears simulator selections before restoring an already-observed live session', () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.gameState = createSimulatorScene('fountain-buy', mocks.getBundle())
    mocks.runtime.simulatorActive = false
    recomputeRealGameState()
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.selectedArchetypeId).toBeNull()
  })
  it('rejects real-game manual recording APIs without changing the session', () => {
    const previous = mocks.runtime.gameState
    expect(() => updateSimulatorState({ pickedAugmentIds: ['1205'] })).toThrow('演练')
    expect(() => pickSimulatorAugment('1205', 'any')).toThrow('演练')
    expect(mocks.runtime.gameState).toBe(previous)
  })

  it('BUG-010 respects an explicitly hidden HUD when new cards are recognized', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.manuallyHiddenHud = true
    mocks.capture.mockResolvedValue(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)
    expect(mocks.runtime.manuallyHiddenHud).toBe(true)
  })
  it('selects a simulated card and never requires confirmation at the next real milestone', () => {
    mocks.runtime.latestLive = { ...liveSnapshot('12'), currentLevel: 3, isDead: true }
    recomputeRealGameState()
    mocks.runtime.simulatorActive = true
    const state = updateSimulatorState({ candidateAugmentIds: ['1205', '2087', '1068'] })
    const confirmed = pickSimulatorAugment('1205', getAugmentSelection(state).offerId)
    expect(confirmed.pickedAugmentIds).toEqual(['1205'])
    expect(mocks.runtime.closedOfferMilestones.has(3)).toBe(true)
    const advice = computeLocalTacticalAdvice(mocks.getBundle(), confirmed, '12')
    expect(advice.route.style).toBe('AP')
    expect(advice.shopping.status).toBe('ready')
    expect(advice.immediateNextItem).not.toBeNull()
    mocks.runtime.simulatorActive = false
    mocks.runtime.latestLive.currentLevel = 7
    recomputeRealGameState()
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('unobserved')
    expect(computeLocalTacticalAdvice(mocks.getBundle(), mocks.runtime.gameState, '12').immediateNextItem).not.toBeNull()
  })

  it('rejects stale confirmations after a reroll and applies no partial update on invalid IDs', () => {
    mocks.runtime.simulatorActive = true
    const first = updateSimulatorState({ candidateAugmentIds: ['1205', '2087'] })
    const staleId = getAugmentSelection(first).offerId
    updateSimulatorState({ candidateAugmentIds: ['1030', '2087'] })
    const snapshot = mocks.runtime.gameState
    expect(() => pickSimulatorAugment('1205', staleId)).toThrow('刷新')
    expect(() => updateSimulatorState({ pickedAugmentIds: ['1205'], candidateAugmentIds: ['invalid'] })).toThrow()
    expect(mocks.runtime.gameState).toBe(snapshot)
    expect(mocks.runtime.closedOfferMilestones.size).toBe(0)
  })

  it('does not interpret clearing or replacing candidates as confirmation', () => {
    mocks.runtime.simulatorActive = true
    updateSimulatorState({ candidateAugmentIds: ['1205', '2087'] })
    updateSimulatorState({ candidateAugmentIds: [] })
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('dismissed')
    expect(mocks.runtime.gameState.augmentSelection?.candidateIds).toEqual([])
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
    mocks.runtime.simulatorActive = true
    pickSimulatorAugment('2087', getAugmentSelection(mocks.runtime.gameState).offerId)
    finish(recognized(['2087', '1030']))
    await tick
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('confirmed')
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual(['2087'])
  })

  it('keeps a confirmed offer closed while its final frame is still visible', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.simulatorActive = true
    const state = updateSimulatorState({ candidateAugmentIds: ['2087', '1030', '1068'] })
    pickSimulatorAugment('2087', getAugmentSelection(state).offerId)
    mocks.capture.mockResolvedValue(recognized(['2087', '1030', '1068']))
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('confirmed')
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
  })

  it('rejects another hero’s manual route and updates simulator-only records', () => {
    mocks.runtime.gameState = makeGameState({ myHeroId: '12' })
    expect(() => selectBuildArchetype('22-route-ad-caster')).toThrow()
    selectBuildArchetype('12-route-ap')
    mocks.runtime.simulatorActive = true
    const state = updateSimulatorState({ candidateAugmentIds: ['1205', '2087'] })
    pickSimulatorAugment('1205', getAugmentSelection(state).offerId)
    updateSimulatorState({ pickedAugmentIds: [] })
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('unobserved')
    expect(mocks.runtime.closedOfferMilestones.size).toBe(0)
  })

  it('never records a hovered or first card when the offer disappears', async () => {
    mocks.runtime.latestLive = liveSnapshot()
    recomputeRealGameState()
    mocks.capture.mockResolvedValueOnce(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    vi.advanceTimersByTime(1500)
    mocks.capture.mockResolvedValue(recognized([]))
    await tickSpatialVisionAndCursor()
    vi.advanceTimersByTime(500)
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('dismissed')
    expect(mocks.runtime.gameState.augmentSelection?.candidateIds).toEqual([])
    expect(mocks.runtime.closedOfferMilestones.has(7)).toBe(true)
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
    'BUG-004 preserves the same session across a temporary %s response, records it once after exit',
    async (failure) => {
      let failNext = false
      const data = liveDataFixture()
      mockLiveEndpoint(() => data, () => failNext ? failure : null)
      const watcher = new ReadOnlyLiveWatcher(() => readSeedBundle().heroes, (snap) => {
        mocks.runtime.latestLive = snap
        recomputeRealGameState()
      }, readModeFixture)
      try {
        watcher.start()
        await vi.advanceTimersByTimeAsync(0)
        mocks.runtime.gameState.pickedAugmentIds = ['chosen']
        const enteredAt = mocks.runtime.matchEnteredAt
        failNext = true
        await vi.advanceTimersByTimeAsync(1500)
        expect(mocks.appendRecord).not.toHaveBeenCalled()
        expect(mocks.runtime.gameState.connectionMode).toBe('live-in-game')
        expect(mocks.runtime.gameState.modeSupport?.status).toBe('unknown')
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
    const data = liveDataFixture()
    data.activePlayer.level = 18
    data.gameData.gameTime = 1200
    mockLiveEndpoint(() => data)
    const watcher = new ReadOnlyLiveWatcher(() => readSeedBundle().heroes, (snap) => {
      mocks.runtime.latestLive = snap
      recomputeRealGameState()
    }, readModeFixture)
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

  it('auto-hides the HUD when entering an unsupported queue instead of leaving a lingering banner', () => {
    mocks.toggleHud.mockClear()
    mocks.runtime.latestLive = {
      inGame: true,
      modeSupport: { status: 'unsupported', queueId: 450, gameId: '999', ruleset: 'unverified', reason: '当前模式不支持海克斯推荐，已暂停局内识屏与推荐' },
      myHeroId: '22', allyHeroIds: ['22'], enemyHeroIds: ['1'], enemyPlayers: [],
      currentLevel: 3, currentGold: 1400, isDead: false, isAugmentMilestone: true,
      currentItemIds: [], myKills: 0, myDeaths: 0, myAssists: 0, gameTimeSec: 10, matchResult: 'unknown'
    }
    recomputeRealGameState()
    expect(mocks.toggleHud).toHaveBeenCalledWith(false, false)
  })

  it('checks Windows elevation parity when entering a live match on win32', () => {
    const platformSpy = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      mocks.elevationParity.mockReturnValueOnce({ isSelfElevated: false, leagueElevatedMismatch: true })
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
    } finally { platformSpy.mockRestore() }
  })
  it('WIN-P0-3 immediately aligns supported champ-select HUD and logs the mode decision', () => {
    mocks.runtime.latestLcu = {
      inChampSelect: true, myHeroId: '22', allyHeroIds: ['22'], benchHeroIds: [],
      modeSupport: { status: 'supported', queueId: 2400, gameId: '123', ruleset: 'unverified', reason: 'Mayhem' }
    }
    recomputeRealGameState()
    expect(mocks.toggleHud).toHaveBeenLastCalledWith(true, false)
    expect(mocks.syncBounds).toHaveBeenLastCalledWith(true)
    expect(mocks.toggleHud.mock.invocationCallOrder.at(-1)!).toBeLessThan(mocks.syncBounds.mock.invocationCallOrder.at(-1)!)
    expect(mocks.diag).toHaveBeenCalledWith('LCU', expect.stringMatching(/ChampSelect.*supported.*2400/))
    mocks.toggleHud.mockClear()
    mocks.syncBounds.mockClear()
    mocks.runtime.hudWindow = { isDestroyed: () => false } as typeof mocks.runtime.hudWindow
    recomputeRealGameState()
    expect(mocks.toggleHud).not.toHaveBeenCalled()
    expect(mocks.syncBounds).not.toHaveBeenCalled()
  })
})
