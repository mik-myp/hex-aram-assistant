import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PickedAugmentRecord } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { augmentEffect } from '../src/main/ai/augmentItemRules'
import {
  applyTrackedPick,
  closeTrackedOffer,
  createPickTracker,
  inferredPick,
  trackOffer
} from '../src/main/game/augmentPickTracker'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  bundle: vi.fn(),
  broadcast: vi.fn(),
  syncBounds: vi.fn()
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.bundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/window/windowManager', () => ({
  syncHudBoundsToLeagueWindow: mocks.syncBounds
}))
vi.mock('../src/main/game/pickPerceptionStats', () => ({
  recordPickPerceptionStat: vi.fn(),
  recordPickPerceptionTransition: vi.fn()
}))
import { skipLiveAugmentConfirmation } from '../src/main/game/liveAugmentActions'

const seed = readSeedBundle()
const candidateIds = ['1007', '1097', '1404']
function pendingState() {
  const offered = observeAugmentOffer(
    makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      currentLevel: 7,
      currentItemIds: [],
      liveStats: {
        observedAt: 9000,
        gameTime: 300,
        stats: { attackRange: 600, abilityPower: 0 },
        summonerSpells: [],
        lastCombatEventAt: null
      }
    }),
    candidateIds,
    []
  )
  const tracker = { ...trackOffer(createPickTracker(), offered, 9000), dismissedAt: 10_000 }
  return { state: closeTrackedOffer(seed, offered, tracker, 10_000), tracker }
}
function record(augmentId = candidateIds[0], milestone = 7): PickedAugmentRecord {
  return {
    augmentId,
    milestone,
    source: 'api-verified',
    confidence: 0.99,
    evidence: '只读多信号',
    pickedAt: 40_000
  }
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.bundle.mockReturnValue(seed)
})

describe('v1.0.6 persistent augment confirmation tracking', () => {
  it('retains baselines and pending confirmation after eight seconds and the former 25-second expiry', () => {
    const { state, tracker } = pendingState()
    expect(state.pendingAugmentConfirmation).toMatchObject({ createdAt: 10_000 })
    expect(state.pendingAugmentConfirmation?.expiresAt).toBeUndefined()
    for (const now of [18_000, 40_000, 120_000]) {
      expect(inferredPick(seed, state, tracker, now)).toBeNull()
      expect(tracker.baseline).not.toBeNull()
      expect(tracker.preDismissBaseline).not.toBeNull()
      expect(tracker.candidateIds).toEqual(candidateIds)
      expect(state.pendingAugmentConfirmation?.candidateIds).toEqual(candidateIds)
    }
  })

  it('still settles long-term melee evidence after local hiding and the former expiry', () => {
    const { state, tracker } = pendingState()
    const augmentId = candidateIds[0]
    const bundle = {
      ...seed,
      augments: { [augmentId]: seed.augments[augmentId] },
      augmentEffects: {
        [augmentId]: { ...augmentEffect(seed, augmentId), rangeChange: 'melee' as const }
      }
    }
    const stable = { ...tracker, meleeRangeSince: 11_000, meleeRangeSamples: 4 }
    const melee = { ...state, liveStats: { ...state.liveStats!, stats: { attackRange: 125 } } }
    const inferred = inferredPick(bundle, melee, stable, 40_000)
    expect(inferred).toMatchObject({ augmentId, source: 'api-verified' })
    expect(applyTrackedPick(melee, inferred!).pendingAugmentConfirmation).toBeUndefined()
    expect(stable.preDismissBaseline).toBe(tracker.preDismissBaseline)
    expect(stable.baseline).toBe(tracker.baseline)
  })

  it('preserves melee samples, prior inference and both baselines when the user explicitly skips', () => {
    const { state, tracker } = pendingState()
    const lastAutoInferredPick = {
      augmentId: '1048',
      milestone: 3,
      offerId: 'previous',
      candidateIds: ['1048'],
      at: 5000,
      source: 'auto-inferred' as const
    }
    mocks.runtime.gameState = state
    mocks.runtime.pickTracker = {
      ...tracker,
      meleeRangeSince: 8000,
      meleeRangeSamples: 4,
      lastAutoInferredPick,
      click: { augmentId: candidateIds[0], at: 9500 }
    }
    skipLiveAugmentConfirmation(state.pendingAugmentConfirmation!.offerId)
    expect(mocks.runtime.gameState.pendingAugmentConfirmation).toBeUndefined()
    expect(mocks.runtime.pickTracker).toMatchObject({
      offerId: '',
      candidateIds: [],
      dismissedAt: 0,
      meleeRangeSince: 8000,
      meleeRangeSamples: 4,
      lastAutoInferredPick
    })
    expect(mocks.runtime.pickTracker.click).toBeUndefined()
    expect(mocks.runtime.pickTracker.baseline).toBe(tracker.baseline)
    expect(mocks.runtime.pickTracker.preDismissBaseline).toBe(tracker.preDismissBaseline)
    expect(mocks.broadcast).toHaveBeenCalledOnce()
    expect(() => skipLiveAugmentConfirmation(state.pendingAugmentConfirmation!.offerId)).toThrow(
      '候选已刷新'
    )
  })

  it('clears old pending state on a new offer while retaining it for an identical active offer', () => {
    const { state } = pendingState()
    expect(observeAugmentOffer(state, candidateIds, []).pendingAugmentConfirmation).toBe(
      state.pendingAugmentConfirmation
    )
    const next = observeAugmentOffer({ ...state, currentLevel: 11 }, ['1048', '2087', '1310'], [])
    expect(next.pendingAugmentConfirmation).toBeUndefined()
    expect(next.augmentSelection?.offerId).not.toBe(state.augmentSelection?.offerId)
  })

  it('does not clear third-round confirmation for a delayed first-round task item pick', () => {
    const { state } = pendingState()
    state.pendingAugmentConfirmation = { ...state.pendingAugmentConfirmation!, milestone: 11 }
    const next = applyTrackedPick(state, record('1048', 3))
    expect(next.pickedAugmentIds).toContain('1048')
    expect(next.pendingAugmentConfirmation).toBe(state.pendingAugmentConfirmation)
    expect(applyTrackedPick(next, record('2087', 11)).pendingAugmentConfirmation).toBeUndefined()
    expect(
      applyTrackedPick(state, record(candidateIds[0], 3)).pendingAugmentConfirmation
    ).toBeUndefined()
  })
})
