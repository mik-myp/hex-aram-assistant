import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import {
  applyTrackedPick,
  closeTrackedOffer,
  createPickTracker,
  inferredPick,
  trackOffer,
  trackResidual,
  refreshPreDismissBaseline,
  rememberAutoInferredPick,
  retractOverlappingAutoPick
} from '../src/main/game/augmentPickTracker'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { canRecommendItem, ownsItemOrEvolution } from '../src/main/ai/itemConstraints'
import { augmentEffect } from '../src/main/ai/augmentItemRules'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { trackBuildPath } from '../src/main/ai/buildPathTracker'
import { readLiveSignals } from '../src/main/game/liveApiData'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn(),
  broadcast: vi.fn(),
  syncBounds: vi.fn()
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/window/windowManager', () => ({
  syncHudBoundsToLeagueWindow: mocks.syncBounds
}))
import {
  confirmLiveAugmentPick,
  removeLiveAugmentPick,
  skipLiveAugmentConfirmation
} from '../src/main/game/liveAugmentActions'
import { selectBuildArchetype } from '../src/main/game/gameplayActions'

const now = 10_000
function setup(ids: string[]) {
  const bundle = readSeedBundle()
  bundle.heroCombatProfiles = {
    '22': {
      attackRange: 600,
      magicDamageShare: 0.1,
      hasHardCc: true,
      isHeavyHealer: false,
      isHeavyShielder: false,
      isHeavyPoke: false,
      isDiveThreat: false
    }
  }
  const state = observeAugmentOffer(
    makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      currentGold: 1000,
      currentLevel: 7,
      isDead: true,
      liveStats: {
        observedAt: now - 2000,
        gameTime: 300,
        stats: {
          attackRange: 600,
          critChance: 0,
          abilityHaste: 0,
          maxHealth: 1000,
          maxMana: 500,
          abilityPower: 0,
          attackDamage: 60,
          attackSpeed: 0.7,
          armor: 30,
          magicResist: 30,
          moveSpeed: 350
        },
        summonerSpells: ['flash', 'snowball'],
        lastCombatEventAt: null
      }
    }),
    ids,
    []
  )
  const tracker = { ...trackOffer(createPickTracker(), state), dismissedAt: now - 500 }
  return { bundle, state, tracker }
}
beforeEach(() => {
  vi.clearAllMocks()
})

describe('six read-only pick signal channels', () => {
  it('identifies ranged-to-melee only with the ranged champion base profile', () => {
    const { bundle, state, tracker } = setup(['1134', '1048'])
    state.liveStats!.stats.attackRange = 125
    expect(inferredPick(bundle, state, tracker, now)).toMatchObject({
      augmentId: '1134',
      source: 'api-verified'
    })
    bundle.heroCombatProfiles!['22'].attackRange = 125
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
  })
  it('matches unique spell replacement and free item grants', () => {
    const { bundle, state, tracker } = setup(['1310', '1156'])
    bundle.augmentEffects = { '1310': { grantsSummonerSpell: 'deceive' } }
    state.liveStats = { ...state.liveStats!, summonerSpells: ['flash', 'deceive'] }
    expect(inferredPick(bundle, state, tracker, now)?.augmentId).toBe('1310')
    state.liveStats.summonerSpells = ['flash', 'snowball']
    state.currentItemIds = ['1058']
    expect(inferredPick(bundle, state, tracker, now)).toMatchObject({
      augmentId: '1156',
      confidence: 0.95
    })
    state.currentGold -= 1000
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
  })
  it('recognizes impossible quest equipment co-existence after mid-game startup', () => {
    const { bundle, state } = setup([])
    state.currentItemIds = ['3074', '3748', '6698']
    expect(inferredPick(bundle, state, createPickTracker(), now)?.augmentId).toBe('2141')
  })
  it('uses gold jumps only with a short window, unique amount and no local kill or assist', () => {
    const { bundle, state, tracker } = setup(['1319', '1048'])
    bundle.augmentEffects = { '1319': { grantsGold: 250 } }
    state.currentGold += 250
    expect(inferredPick(bundle, state, tracker, now)).toMatchObject({
      augmentId: '1319',
      source: 'auto-inferred'
    })
    state.liveStats = { ...state.liveStats!, lastCombatEventAt: 301 }
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
  })
  it('uses the pre-dismiss snapshot and subtracts 15 seconds of passive gold from upgrade grants', () => {
    const { bundle, state, tracker } = setup(['1319', '1048'])
    bundle.augmentEffects = { '1319': { grantsGold: 250 } }
    const preDismissState = {
      ...state,
      currentGold: state.currentGold + 15 * 3.5,
      liveStats: { ...state.liveStats!, gameTime: 315 }
    }
    const preDismiss = refreshPreDismissBaseline({ ...tracker, dismissedAt: 0 }, preDismissState)
    const afterCloseState = {
      ...preDismissState,
      currentGold: preDismissState.currentGold + 250 + 0.5 * 3.5,
      liveStats: { ...preDismissState.liveStats!, gameTime: 315.5 }
    }
    expect(tracker.baseline?.liveStats?.gameTime).toBe(300)
    expect(preDismiss.preDismissBaseline?.liveStats?.gameTime).toBe(315)
    expect(
      inferredPick(
        bundle,
        afterCloseState,
        { ...preDismiss, dismissedAt: tracker.dismissedAt },
        now
      )
    ).toMatchObject({ augmentId: '1319', source: 'auto-inferred' })
  })
  it('recognizes a card click when the first missing frame is timely, despite a longer close grace', () => {
    const { bundle, state, tracker } = setup(['1048', '2087'])
    tracker.click = { augmentId: '1048', at: now - 3000 }
    tracker.firstMissingAt = now - 750
    tracker.dismissedAt = now - 100
    expect(tracker.dismissedAt - tracker.click.at).toBeGreaterThan(2500)
    const closed = closeTrackedOffer(bundle, state, tracker, now)
    expect(closed.pickedAugmentIds).toContain('1048')
    expect(closed.pickedAugments?.[0]).toMatchObject({ augmentId: '1048', source: 'auto-inferred' })
  })
  it('normalizes Live Client critChance percentages to a 0..1 fraction', () => {
    const signals = readLiveSignals(
      { activePlayer: { championStats: { critChance: 25 } } },
      undefined
    )
    expect(signals.stats.critChance).toBe(0.25)
  })
  it('tracks only clicks followed by timely closure and requires residual corroboration', () => {
    const { bundle, state, tracker } = setup(['1048', '2087'])
    tracker.click = { augmentId: '1048', at: now - 1000 }
    expect(inferredPick(bundle, state, tracker, now)?.confidence).toBe(0.86)
    tracker.click.at = now - 6000
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
    const residual = trackResidual(trackResidual(tracker, ['1048']), ['1048'])
    expect(inferredPick(bundle, state, residual, now)?.confidence).toBe(0.8)
    expect(
      closeTrackedOffer(bundle, state, residual, now).pendingAugmentConfirmation?.inferredAugmentId
    ).toBe('1048')
    state.liveStats = {
      ...state.liveStats!,
      stats: { ...state.liveStats!.stats, critChance: 0.25 }
    }
    expect(inferredPick(bundle, state, residual, now)?.confidence).toBe(0.88)
  })
  it('does not turn a recent refresh click into a pick signal', () => {
    const { bundle, state, tracker } = setup(['1048', '2087'])
    tracker.lastRerollClickAt = now - 500
    tracker.rerolledSlots = { 0: { oldAugmentId: '1048', at: now - 500 } }
    tracker.click = { augmentId: '1048', at: now - 250 }
    tracker.firstMissingAt = now - 100
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
  })
  it('retracts an overlapping same-milestone auto pick and caps repeated automatic records', () => {
    const { bundle, state, tracker } = setup(['1048', '2087'])
    const prior = {
      augmentId: '1310',
      milestone: 7,
      source: 'auto-inferred' as const,
      confidence: 0.86,
      evidence: 'click',
      pickedAt: now - 1000
    }
    const picked = applyTrackedPick(state, prior)
    const remembered = rememberAutoInferredPick(
      tracker,
      prior,
      tracker.offerId,
      tracker.candidateIds
    )
    expect(
      retractOverlappingAutoPick(picked, remembered, ['1048', '9001'], 7, now).state
        .pickedAugmentIds
    ).toEqual([])
    tracker.click = { augmentId: '1048', at: now - 500 }
    tracker.lastAutoInferredPick = remembered.lastAutoInferredPick
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
  })
  it('uses a unique Live Client stat delta only when inventory stayed unchanged', () => {
    const { bundle, state, tracker } = setup(['1048', '2087', '1310'])
    bundle.augments['1048'].desc = '获得40法术强度'
    bundle.augments['2087'].desc = '获得25攻击力'
    bundle.augments['1310'].desc = '获得25护甲'
    state.liveStats!.stats = { ...state.liveStats!.stats, abilityPower: 40 }
    expect(inferredPick(bundle, state, tracker, now)).toMatchObject({
      augmentId: '1048',
      source: 'api-verified',
      confidence: 0.89
    })
    state.currentItemIds = ['1058']
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
  })
  it('never infers from disappearance alone and exposes ambiguous picks for confirmation', () => {
    const { bundle, state, tracker } = setup(['1048', '2087'])
    const next = closeTrackedOffer(bundle, state, tracker, now)
    expect(next.pickedAugmentIds).toEqual([])
    expect(next.pendingAugmentConfirmation?.candidateIds).toEqual(['1048', '2087'])
  })
})

describe('live correction and dynamic build integration', () => {
  it('accepts a real non-whitelist secondary route through the actual manual-selection action', () => {
    const bundle = readSeedBundle()
    mocks.getBundle.mockReturnValue(bundle)
    mocks.runtime.gameState = makeGameState({ myHeroId: '64' })
    expect(bundle.heroBuildPaths!['64'].some((path) => path.style === 'TANK')).toBe(true)
    const state = selectBuildArchetype('64-route-tank')
    expect(computeLocalTacticalAdvice(bundle, state, '64').route).toMatchObject({
      style: 'TANK',
      source: 'manual'
    })
    expect(mocks.broadcast).toHaveBeenCalledOnce()
  })

  it('confirms and removes picks, invalidating stale offer tokens', () => {
    const { bundle, state, tracker } = setup(['1318', '1048'])
    Object.assign(mocks.runtime, {
      gameState: closeTrackedOffer(bundle, state, tracker, now),
      pickTracker: tracker
    })
    mocks.getBundle.mockReturnValue(bundle)
    const next = confirmLiveAugmentPick('1318', tracker.offerId)
    expect(next.pickedAugments?.[0]).toMatchObject({ source: 'user-confirmed', augmentId: '1318' })
    expect(computeLocalTacticalAdvice(bundle, next, '22').dynamicBuildPlan[0].itemId).toBe('3157')
    expect(() => confirmLiveAugmentPick('1048', 'old')).toThrow('刷新')
    removeLiveAugmentPick('1318')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    expect(mocks.broadcast).toHaveBeenCalledTimes(2)
  })
  it('clears the matching auto-inference guard when a player removes that pick', () => {
    const { bundle, state, tracker } = setup([])
    mocks.getBundle.mockReturnValue(bundle)
    const inferred = {
      augmentId: '1205',
      milestone: 7,
      source: 'auto-inferred' as const,
      confidence: 0.86,
      evidence: 'click',
      pickedAt: now
    }
    Object.assign(mocks.runtime, {
      gameState: applyTrackedPick(state, inferred),
      pickTracker: rememberAutoInferredPick(tracker, inferred, tracker.offerId, ['1205', '1048'])
    })

    removeLiveAugmentPick('1205')

    expect(mocks.runtime.gameState.pickedAugmentIds).not.toContain('1205')
    expect(mocks.runtime.pickTracker.lastAutoInferredPick).toBeUndefined()
  })
  it('keeps conversion responsive after two completed items while respecting explicit routes', () => {
    const { bundle, state } = setup([])
    const picked = applyTrackedPick(state, {
      augmentId: '1205',
      milestone: 7,
      source: 'user-confirmed',
      confidence: 1,
      evidence: 'test',
      pickedAt: now
    })
    picked.currentItemIds = ['3031']
    expect(computeLocalTacticalAdvice(bundle, picked, '22').route.style).toBe('AP')
    picked.currentItemIds = ['3031', '3094']
    const advice = computeLocalTacticalAdvice(bundle, picked, '22')
    expect(advice.route).toMatchObject({ style: 'AP', source: 'transformation' })
    expect(advice.dynamicBuildPlan.filter((row) => row.owned).map((row) => row.itemId)).toEqual([
      '3031',
      '3094'
    ])
    expect(advice.dynamicBuildPlan.filter((row) => !row.owned)).toHaveLength(3)
    expect(
      computeLocalTacticalAdvice(
        bundle,
        { ...picked, selectedArchetypeId: '22-route-ad-crit' },
        '22'
      ).route.source
    ).toBe('manual')
  })
  it('keeps skip side-effect free and rejects recording outside a supported live match', () => {
    const { bundle, state, tracker } = setup(['1318'])
    mocks.getBundle.mockReturnValue(bundle)
    mocks.runtime.gameState = closeTrackedOffer(bundle, state, tracker, now)
    skipLiveAugmentConfirmation(tracker.offerId)
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    mocks.runtime.gameState = makeGameState()
    expect(() => confirmLiveAugmentPick('1318', tracker.offerId)).toThrow('实战')
  })
  it('preserves a manual combat peek when a pending confirmation is skipped', () => {
    const { bundle, state, tracker } = setup(['1318'])
    mocks.getBundle.mockReturnValue(bundle)
    const pending = closeTrackedOffer(bundle, state, tracker, now)
    Object.assign(mocks.runtime, {
      gameState: pending,
      pickTracker: tracker,
      latestLive: { inGame: true, isDead: false },
      currentPrefs: { autoHideDuringCombat: true },
      manualCombatPeekActive: true,
      manualCombatPeekOpenedAt: now,
      manualCombatPeekUntil: now + 12_000
    })

    skipLiveAugmentConfirmation(tracker.offerId)

    expect(mocks.runtime.manualCombatPeekActive).toBe(true)
    expect(mocks.runtime.manualCombatPeekOpenedAt).toBe(now)
    expect(mocks.runtime.manualCombatPeekUntil).toBe(now + 12_000)
    expect(mocks.runtime.gameState.pendingAugmentConfirmation).toBeUndefined()
    expect(mocks.syncBounds).not.toHaveBeenCalled()
    expect(mocks.broadcast).toHaveBeenCalledOnce()
  })
})

describe('item legality and posterior paths', () => {
  it('retains exact current augment names and item bindings as legacy-bundle fallbacks', () => {
    const bundle = readSeedBundle()
    bundle.augmentEffects = {}
    expect(augmentEffect(bundle, '1170').rangeBonus).toBe(100)
    expect(augmentEffect(bundle, '1071').rangeBonus).toBe(150)
    expect(augmentEffect(bundle, '1115')).toMatchObject({ rangeBonus: 90, rangeBonusMelee: 150 })
    expect(augmentEffect(bundle, '1379').requiredItems).toContain('124011')
    expect(augmentEffect(bundle, '2140').requiredItems).toContain('3074')
    expect(augmentEffect(bundle, '2143').requiredItems).toContain('6610')
    expect(augmentEffect(bundle, '2157').requiredItems).toContain('6333')
    expect(augmentEffect(bundle, '3150').requiredItems).toContain('4646')
  })

  it('recognizes evolved items, exclusivity, shop-only and live range restrictions', () => {
    const { bundle, state } = setup([])
    state.currentItemIds = ['3042', '3036']
    expect(ownsItemOrEvolution(bundle, state.currentItemIds, '3004')).toBe(true)
    expect(canRecommendItem(bundle, state, '3033')).toBe(false)
    state.liveStats!.stats.attackRange = 125
    expect(canRecommendItem(bundle, state, '3085')).toBe(false)
    bundle.itemConstraints = { '228002': { purchasable: false, acquisition: 'quest' } }
    expect(canRecommendItem(bundle, state, '228002')).toBe(false)
    const plan = computeLocalTacticalAdvice(bundle, state, '22').dynamicBuildPlan
    expect(plan.filter((step) => step.itemId === '3004').every((step) => step.owned)).toBe(true)
  })
  it('uses measured path priors and prevents a marginal path switch', () => {
    const { bundle, state } = setup([])
    bundle.heroBuildPaths = {
      '22': [
        {
          id: 'ad',
          style: 'AD_CRIT',
          label: 'ad',
          games: 510,
          wins: 260,
          coreItems: ['3031'],
          boots: ['3006'],
          laterItems: []
        },
        {
          id: 'ap',
          style: 'AP',
          label: 'ap',
          games: 490,
          wins: 250,
          coreItems: ['3089'],
          boots: ['3020'],
          laterItems: []
        }
      ]
    }
    expect(trackBuildPath(bundle, state, '22', 'ap')?.id).toBe('ap')
    state.currentItemIds = ['3031']
    expect(trackBuildPath(bundle, state, '22', 'ap')?.id).toBe('ad')
  })
})
