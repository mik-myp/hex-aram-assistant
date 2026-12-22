import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveChampionStats, PickedAugmentRecord } from '../src/shared/types'
import { matchUniqueAugmentStatDelta, normalizeCritChance } from '../src/main/game/augmentStatDelta'
import {
  applyTrackedPick,
  closeTrackedOffer,
  createPickTracker,
  inferredPick,
  trackOffer,
  trackResidual
} from '../src/main/game/augmentPickTracker'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import {
  getPickPerceptionStats,
  recordPickPerceptionTransition,
  resetPickPerceptionStats
} from '../src/main/game/pickPerceptionStats'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn(),
  broadcast: vi.fn(),
  writes: vi.fn()
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('electron', () => ({
  app: { getVersion: () => 'test' },
  screen: { getAllDisplays: () => [] }
}))
vi.mock('node:fs/promises', () => ({
  appendFile: mocks.writes,
  mkdir: mocks.writes,
  rename: mocks.writes,
  stat: vi.fn(),
  readFile: vi.fn().mockResolvedValue('')
}))
import { confirmLiveAugmentPick, removeLiveAugmentPick } from '../src/main/game/liveAugmentActions'
import { buildDiagnosticSummary } from '../src/main/logger/diagLogger'

const seed = readSeedBundle()
const now = 10_000
const stats: LiveChampionStats = {
  attackDamage: 100,
  abilityPower: 0,
  maxHealth: 1000,
  critChance: 0,
  attackSpeed: 0.7,
  abilityHaste: 0,
  armor: 30,
  magicResist: 30,
  maxMana: 500,
  moveSpeed: 350
}
const ids = ['1007', '1097', '1404']
function description(desc: string) {
  return { ...seed, augments: { ...seed.augments, '1007': { ...seed.augments['1007'], desc } } }
}
function offer() {
  const state = observeAugmentOffer(
    makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      currentLevel: 7,
      currentItemIds: ['1036'],
      liveStats: {
        observedAt: now - 1000,
        gameTime: 300,
        stats: { ...stats },
        summonerSpells: [],
        lastCombatEventAt: null
      }
    }),
    ids,
    []
  )
  return { state, tracker: { ...trackOffer(createPickTracker(), state), dismissedAt: now - 500 } }
}
beforeEach(() => {
  resetPickPerceptionStats()
  vi.clearAllMocks()
})

describe('Phase 5 conservative Live Client panel fingerprints', () => {
  it.each([
    [0, 0.25],
    [0, 25],
    [25, 50],
    [0.25, 50],
    [25, 0.5]
  ])('normalizes crit %s -> %s before comparing', (oldCrit, newCrit) => {
    expect(normalizeCritChance(oldCrit)).toBeLessThan(normalizeCritChance(newCrit))
    const bundle = description('获得25%暴击几率。')
    expect(
      matchUniqueAugmentStatDelta(
        bundle,
        ids,
        { ...stats, critChance: oldCrit },
        { ...stats, critChance: newCrit }
      )
    ).toBe('1007')
  })

  it.each([
    [25, 25.3],
    [0.25, 0.253],
    [25, 0.25]
  ])('rejects tiny noise or scale-only changes %s -> %s', (oldCrit, newCrit) => {
    const bundle = description('获得25%暴击几率。')
    expect(
      matchUniqueAugmentStatDelta(
        bundle,
        ids,
        { ...stats, critChance: oldCrit },
        { ...stats, critChance: newCrit }
      )
    ).toBeNull()
  })

  it.each([
    '附带3个光点，获得60法术强度。',
    '每3秒发出一道光。法术强度提高60。',
    '获得 60 点法术强度。'
  ])('extracts only the adjacent AP magnitude from %s', (desc) => {
    // Leave just one AP candidate, so uniqueness is tested independently of parsing.
    const bundle = {
      ...description(desc),
      augments: {
        ...description(desc).augments,
        '1097': { ...seed.augments['1097'], desc: '获得25护甲。' }
      }
    }
    expect(matchUniqueAugmentStatDelta(bundle, ids, stats, { ...stats, abilityPower: 60 })).toBe(
      '1007'
    )
    expect(
      matchUniqueAugmentStatDelta(bundle, ids, stats, { ...stats, abilityPower: 40 })
    ).toBeNull()
  })

  it('matches the real 1007 大力 relative AD fingerprint, including the 8% tolerance boundary', () => {
    for (const attackDamage of [108, 110, 112]) {
      expect(matchUniqueAugmentStatDelta(seed, ids, stats, { ...stats, attackDamage })).toBe('1007')
    }
    for (const attackDamage of [107.9, 112.1, 150]) {
      expect(matchUniqueAugmentStatDelta(seed, ids, stats, { ...stats, attackDamage })).toBeNull()
    }
    expect(
      matchUniqueAugmentStatDelta(
        seed,
        ids,
        { ...stats, attackDamage: 49 },
        { ...stats, attackDamage: 53.9 }
      )
    ).toBeNull()
  })

  it('uniquely matches real 1097 巫师式思考 +60 AP and keeps multiple matching cards ambiguous', () => {
    expect(matchUniqueAugmentStatDelta(seed, ids, stats, { ...stats, abilityPower: 60 })).toBe(
      '1097'
    )
    expect(
      matchUniqueAugmentStatDelta(seed, ids, stats, {
        ...stats,
        abilityPower: 60,
        attackDamage: 110
      })
    ).toBeNull()
    expect(
      matchUniqueAugmentStatDelta(description('获得60法术强度。'), ids, stats, {
        ...stats,
        abilityPower: 60
      })
    ).toBeNull()
  })

  it('supports both the real 15% Goliath seed and a 35% max-health description', () => {
    expect(
      matchUniqueAugmentStatDelta(seed, ['1041', '1097', '1404'], stats, {
        ...stats,
        maxHealth: 1150
      })
    ).toBe('1041')
    for (const desc of ['获得35%最大生命值。', '最大生命值提高35%。']) {
      expect(
        matchUniqueAugmentStatDelta(description(desc), ids, stats, { ...stats, maxHealth: 1350 })
      ).toBe('1007')
      expect(
        matchUniqueAugmentStatDelta(description(desc), ids, stats, { ...stats, maxHealth: 1010 })
      ).toBeNull()
    }
  })

  it.each([
    '降低敌人35%护甲。',
    '获得降低目标25魔法抗性的效果。',
    '减少目标护甲30。',
    '击杀时，获得60法术强度。',
    '每3秒，获得60法术强度。',
    '命中后提供25护甲。',
    '获得25护甲，持续3秒。',
    '获得-25护甲。'
  ])('rejects enemy debuffs or conditional grants: %s', (desc) => {
    const bundle = {
      ...description(desc),
      augments: {
        ...description(desc).augments,
        '1097': { ...seed.augments['1097'], desc: '无属性变化。' }
      }
    }
    expect(
      matchUniqueAugmentStatDelta(bundle, ids, stats, {
        ...stats,
        abilityPower: 60,
        armor: 60,
        magicResist: 60
      })
    ).toBeNull()
  })

  it.each([
    '获得30护甲穿透。',
    '获得30%生命偷取。',
    '获得30%生命值回复。',
    '获得30%最大生命值回复。'
  ])('does not mistake offensive or regeneration stats for health/resistance: %s', (desc) => {
    expect(
      matchUniqueAugmentStatDelta(description(desc), ids, stats, {
        ...stats,
        armor: 60,
        maxHealth: 1300
      })
    ).toBeNull()
  })

  it('requires 3-4 distinct candidates and finite snapshots', () => {
    const after = { ...stats, attackDamage: 110 }
    expect(matchUniqueAugmentStatDelta(seed, [...ids, '1048'], stats, after)).toBe('1007')
    for (const candidates of [
      ids.slice(0, 2),
      [...ids, '1048', '1092'],
      ['1007', '1007', '1097'],
      ['1007', '1097', 'missing']
    ]) {
      expect(matchUniqueAugmentStatDelta(seed, candidates, stats, after)).toBeNull()
    }
    expect(matchUniqueAugmentStatDelta(seed, ids, undefined, after)).toBeNull()
    expect(
      matchUniqueAugmentStatDelta(seed, ids, stats, {
        ...after,
        attackDamage: Number.POSITIVE_INFINITY
      })
    ).toBeNull()
  })

  it('keeps the closure time window, unchanged inventory/level and suppression guards in the real tracker', () => {
    const { state, tracker } = offer()
    state.liveStats!.stats.abilityPower = 60
    expect(inferredPick(seed, state, tracker, now)).toMatchObject({
      augmentId: '1097',
      source: 'api-verified'
    })
    expect(inferredPick(seed, { ...state, currentLevel: 8 }, tracker, now)?.augmentId).toBe('1097')
    expect(inferredPick(seed, { ...state, currentLevel: 9 }, tracker, now)).toBeNull()
    expect(inferredPick(seed, { ...state, currentItemIds: ['1058'] }, tracker, now)).toBeNull()
    expect(inferredPick(seed, state, { ...tracker, dismissedAt: now - 6001 }, now)).toBeNull()
    expect(
      inferredPick(seed, { ...state, suppressedInferredAugmentIds: ['1097'] }, tracker, now)
    ).toBeNull()
  })

  it('matches +25% crit at exactly one level gained while ignoring natural growth stats', () => {
    const { state, tracker } = offer()
    const bundle = description('获得25%暴击几率。')
    state.currentLevel++
    Object.assign(state.liveStats!.stats, {
      critChance: 25,
      maxHealth: 1100,
      attackDamage: 110,
      armor: 35
    })
    expect(inferredPick(bundle, state, tracker, now)).toMatchObject({
      augmentId: '1007',
      source: 'api-verified'
    })
    state.liveStats!.stats.critChance = 0
    expect(inferredPick(bundle, state, tracker, now)).toBeNull()
  })

  it('does not boost single-card residual confidence for tiny 0..100 crit fluctuations', () => {
    const { state, tracker } = offer()
    tracker.preDismissBaseline!.liveStats!.stats.critChance = 25
    state.liveStats!.stats.critChance = 25.3
    const residual = trackResidual(trackResidual(tracker, ['1404']), ['1404'])
    expect(inferredPick(seed, state, residual, now)?.confidence).toBe(0.8)
  })
})

describe('Phase 5 zero-PII in-memory perception counters', () => {
  it('counts only published new picks, with API evidence preferred over a simultaneous click', () => {
    const { state } = offer()
    const record = (
      source: PickedAugmentRecord['source'],
      evidence: string
    ): PickedAugmentRecord => ({
      augmentId: '1097',
      milestone: 7,
      source,
      confidence: 0.89,
      pickedAt: now,
      evidence
    })
    const api = applyTrackedPick(state, record('api-verified', 'Live Client 面板属性差分唯一吻合'))
    recordPickPerceptionTransition(state, api, '1097')
    recordPickPerceptionTransition(
      api,
      applyTrackedPick(api, record('api-verified', 'duplicate')),
      '1097'
    )
    const click = applyTrackedPick(
      state,
      record('auto-inferred', '只读点击落点与选卡闭合吻合（已排除刷新区）')
    )
    recordPickPerceptionTransition(state, click, '1097')
    const residual = applyTrackedPick(
      state,
      record('auto-inferred', '连续单卡残留与面板跃升交叉验证')
    )
    recordPickPerceptionTransition(state, residual, '1097')
    expect(getPickPerceptionStats()).toEqual({
      apiVerified: 1,
      clickInferred: 1,
      userConfirmed: 0,
      pendingFallbackShown: 0,
      manualRemoved: 0
    })
  })

  it('counts a new pending fallback once per published offer and ignores unsupported/simulator transitions', () => {
    const { state, tracker } = offer()
    const pending = closeTrackedOffer(seed, state, tracker, now)
    recordPickPerceptionTransition(state, pending)
    recordPickPerceptionTransition(pending, closeTrackedOffer(seed, pending, tracker, now + 100))
    recordPickPerceptionTransition(state, { ...pending, connectionMode: 'simulator' })
    recordPickPerceptionTransition(state, { ...pending, modeSupport: undefined })
    expect(getPickPerceptionStats().pendingFallbackShown).toBe(1)
  })

  it('counts real user confirmations and removals, but not failures or no-op removals', () => {
    const { state, tracker } = offer()
    Object.assign(mocks.runtime, { gameState: state, pickTracker: tracker })
    mocks.getBundle.mockReturnValue(seed)
    confirmLiveAugmentPick('1007', tracker.offerId)
    expect(() => confirmLiveAugmentPick('1007', tracker.offerId)).toThrow()
    removeLiveAugmentPick('1007')
    removeLiveAugmentPick('1007')
    expect(getPickPerceptionStats()).toEqual({
      apiVerified: 0,
      clickInferred: 0,
      userConfirmed: 1,
      pendingFallbackShown: 0,
      manualRemoved: 1
    })
    expect(mocks.writes).not.toHaveBeenCalled()
  })

  it('exposes immutable numeric snapshots and resets all counters between sessions', () => {
    const { state, tracker } = offer()
    recordPickPerceptionTransition(state, closeTrackedOffer(seed, state, tracker, now))
    const snapshot = getPickPerceptionStats()
    snapshot.pendingFallbackShown = 100
    expect(getPickPerceptionStats().pendingFallbackShown).toBe(1)
    expect(
      Object.values(getPickPerceptionStats()).every((value) => typeof value === 'number')
    ).toBe(true)
    resetPickPerceptionStats()
    expect(Object.values(getPickPerceptionStats())).toEqual([0, 0, 0, 0, 0])
  })

  it('includes counters in on-demand diagnostics without writing them to disk', async () => {
    const { state, tracker } = offer()
    recordPickPerceptionTransition(state, closeTrackedOffer(seed, state, tracker, now))
    const diagnostic = await buildDiagnosticSummary({
      isSelfElevated: false,
      leagueElevatedMismatch: false,
      connectionMode: 'live-in-game',
      trackedWindowSummary: 'test',
      ocrEngineSummary: 'test',
      datasetSummary: 'test'
    })
    expect(diagnostic.pickPerceptionStats).toEqual(getPickPerceptionStats())
    expect(diagnostic.formattedReport).toContain('待确认兜底生成=1')
    expect(mocks.writes).not.toHaveBeenCalled()
  })
})
