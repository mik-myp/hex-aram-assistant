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
    expect(() => updateSimulatorState({ pickedAugmentIds: ['1205'] })).toThrow('位置校准台')
    expect(() => pickSimulatorAugment('1205', 'any')).toThrow('位置校准台')
    expect(mocks.runtime.gameState).toBe(previous)
  })

  it('BUG-010 pauses automatic capture while the HUD is explicitly hidden', async () => {
    mocks.runtime.latestLive = liveSnapshot('22')
    recomputeRealGameState()
    mocks.runtime.manuallyHiddenHud = true
    mocks.capture.mockResolvedValue(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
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
    expect(
      computeLocalTacticalAdvice(mocks.getBundle(), mocks.runtime.gameState, '12').immediateNextItem
    ).not.toBeNull()
  })

  it('rejects stale confirmations after a reroll and applies no partial update on invalid IDs', () => {
    mocks.runtime.simulatorActive = true
    const first = updateSimulatorState({ candidateAugmentIds: ['1205', '2087'] })
    const staleId = getAugmentSelection(first).offerId
    updateSimulatorState({ candidateAugmentIds: ['1030', '2087'] })
    const snapshot = mocks.runtime.gameState
    expect(() => pickSimulatorAugment('1205', staleId)).toThrow('刷新')
    expect(() =>
      updateSimulatorState({ pickedAugmentIds: ['1205'], candidateAugmentIds: ['invalid'] })
    ).toThrow()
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
    mocks.runtime.gameState = observeAugmentOffer(
      mocks.runtime.gameState,
      ['2087', '1030'],
      recognized(['2087', '1030']).cardSlots
    )
    let finish: (result: ExtendedOcrResult) => void = () => {
      throw new Error('OCR did not start')
    }
    mocks.capture.mockImplementation(
      () =>
        new Promise<ExtendedOcrResult>((resolve) => {
          finish = resolve
        })
    )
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

  it('switches to a displayed real core variant and keeps it across live updates', () => {
    const bundle = mocks.getBundle() as ReturnType<typeof readSeedBundle>
    mocks.runtime.latestLive = { ...liveSnapshot('51'), isDead: true }
    recomputeRealGameState()
    const before = computeLocalTacticalAdvice(bundle, mocks.runtime.gameState, '51')
    const realVariant = before.availableArchetypes?.find(
      (a) => a.isRealPath && a.badge === '实测核心变体'
    )
    expect(realVariant).toBeDefined()
    const variantId = realVariant!.id
    const realPath = bundle.heroBuildPaths?.['51']?.find((p) => p.id === variantId)
    expect(realPath).toBeDefined()

    const selected = selectBuildArchetype(variantId)

    expect(selected.selectedArchetypeId).toBe(variantId)
    const switched = computeLocalTacticalAdvice(bundle, selected, '51')
    expect(switched.activeArchetypeId).toBe(variantId)
    expect(switched.route).toMatchObject({ style: realPath!.style, source: 'manual' })
    expect(switched.route.itemIds.slice(0, 3)).toEqual(realPath!.coreItems.slice(0, 3))
    expect(switched.immediateNextItem?.itemId).toBe(realPath!.coreItems[0])
    expect(switched.recommendedShoe?.itemId).toBeTruthy()

    mocks.runtime.latestLive.currentGold = 1500
    recomputeRealGameState()
    expect(mocks.runtime.gameState.selectedArchetypeId).toBe(variantId)
    expect(
      computeLocalTacticalAdvice(bundle, mocks.runtime.gameState, '51').activeArchetypeId
    ).toBe(variantId)

    selectBuildArchetype('51-route-ad-crit')
    expect(
      computeLocalTacticalAdvice(bundle, mocks.runtime.gameState, '51').activeArchetypeId
    ).toBe('51-route-ad-crit')
    selectBuildArchetype(null)
    const automatic = computeLocalTacticalAdvice(bundle, mocks.runtime.gameState, '51')
    expect(automatic.activeArchetypeId).toBeNull()
    expect(automatic.route.source).not.toBe('manual')
  })

  it.each(Object.keys(readSeedBundle().heroes))(
    'accepts displayed measured routes for hero %s through the real selection action',
    (heroId) => {
      const bundle = mocks.getBundle() as ReturnType<typeof readSeedBundle>
      mocks.runtime.gameState = makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: heroId,
        isDead: true
      })
      const advice = computeLocalTacticalAdvice(bundle, mocks.runtime.gameState, heroId)
      for (const route of advice.availableArchetypes ?? []) {
        if (!route.isRealPath) continue
        expect(() => selectBuildArchetype(route.id), route.id).not.toThrow()
        expect(mocks.runtime.gameState.selectedArchetypeId).toBe(route.id)
        const switched = computeLocalTacticalAdvice(bundle, mocks.runtime.gameState, heroId)
        expect(switched.route.source, route.id).toBe('manual')
        expect(switched.activeArchetypeId, route.id).toBe(route.id)
      }
    },
    30_000
  )

  it('rejects foreign, derived and unlisted core IDs without changing the selected route', () => {
    mocks.runtime.gameState = makeGameState({
      myHeroId: '51',
      selectedArchetypeId: '51-route-ad-crit'
    })
    const previous = mocks.runtime.gameState
    for (const routeId of [
      '22-ad_crit-1',
      '51-ad_caster-derived',
      '51-ad_crit-99',
      '51-not-a-route'
    ]) {
      expect(() => selectBuildArchetype(routeId), routeId).toThrow('该路线不适用于当前英雄')
      expect(mocks.runtime.gameState).toBe(previous)
    }
    mocks.runtime.gameState = makeGameState()
    expect(() => selectBuildArchetype('51-ad_crit-1')).toThrow('该路线不适用于当前英雄')
  })

  it('never records a hovered or first card when the offer disappears', async () => {
    mocks.runtime.latestLive = liveSnapshot()
    recomputeRealGameState()
    mocks.capture.mockResolvedValueOnce(recognized(['1205', '1030', '2087']))
    await tickSpatialVisionAndCursor()
    vi.advanceTimersByTime(1500)
    mocks.capture.mockResolvedValue(recognized([]))
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    expect(mocks.runtime.emptyOfferScans).toBe(1)
    vi.advanceTimersByTime(700)
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(3)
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
    expect(mocks.capture).toHaveBeenCalledOnce()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['A', 'B', 'C'])
    vi.advanceTimersByTime(700)
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    expect(mocks.capture.mock.calls[1][3].skipIfUnchanged).toBe(false)
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['A', 'D', 'C'])
    vi.advanceTimersByTime(700)
    await tickSpatialVisionAndCursor()
    expect(mocks.capture).toHaveBeenCalledTimes(3)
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
})
