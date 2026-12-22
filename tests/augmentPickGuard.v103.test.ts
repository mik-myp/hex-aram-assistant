import { describe, expect, it } from 'vitest'
import {
  createPickTracker,
  inferredPick,
  closeTrackedOffer,
  trackOffer,
  observeLiveRangeStability
} from '../src/main/game/augmentPickTracker'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

function setup(heroId = '22', range = 125) {
  const bundle = readSeedBundle()
  bundle.heroCombatProfiles = {
    [heroId]: { ...bundle.heroCombatProfiles!['22'], attackRange: 600 }
  }
  const state = observeAugmentOffer(
    makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: heroId,
      liveStats: {
        observedAt: 10_000,
        gameTime: 300,
        stats: { attackRange: range },
        summonerSpells: [],
        lastCombatEventAt: null
      }
    }),
    ['1134', '1329', '1048'],
    []
  )
  return { bundle, state, tracker: trackOffer(createPickTracker(), state) }
}

describe('v1.0.3 melee inference guards', () => {
  it.each([0, 1, 99])(
    'never infers 1134 from transient range %s, including justClosed',
    (range) => {
      const { bundle, state, tracker } = setup('22', range)
      expect(inferredPick(bundle, state, { ...tracker, dismissedAt: 9500 }, 10_000)).toBeNull()
    }
  )
  it.each(['60', '76', '126', '150', '518'])(
    'excludes shapeshift/disguise champion %s',
    (heroId) => {
      const { bundle, state, tracker } = setup(heroId)
      expect(inferredPick(bundle, state, { ...tracker, dismissedAt: 9500 }, 10_000)).toBeNull()
    }
  )
  it('requires sustained observations outside a justClosed offer', () => {
    const { bundle, state, tracker } = setup()
    expect(inferredPick(bundle, state, tracker, 10_000)).toBeNull()
  })
  it('permits immediate valid melee evidence in the justClosed candidates', () => {
    const { bundle, state, tracker } = setup()
    expect(inferredPick(bundle, state, { ...tracker, dismissedAt: 9500 }, 10_000)).toMatchObject({
      augmentId: '1134',
      confidence: 0.99
    })
  })
  it('requires both three samples and 3 seconds, and resets on every invalid or dead sample', () => {
    const { bundle, state, tracker } = setup()
    let observed = observeLiveRangeStability(tracker, state, 10_000)
    expect(inferredPick(bundle, state, observed, 15_000)).toBeNull()
    observed = observeLiveRangeStability(observed, state, 11_500)
    observed = observeLiveRangeStability(observed, state, 12_999)
    expect(inferredPick(bundle, state, observed, 12_999)).toBeNull()
    observed = observeLiveRangeStability(observed, state, 13_000)
    expect(inferredPick(bundle, state, observed, 13_000)?.augmentId).toBe('1134')
    expect(inferredPick(bundle, { ...state, isDead: true }, observed, 13_000)).toBeNull()
    for (const range of [undefined, 0, 99, 300, 600]) {
      const invalid = {
        ...state,
        liveStats: { ...state.liveStats!, stats: { attackRange: range } }
      }
      expect(observeLiveRangeStability(observed, invalid, 14_000)).toMatchObject({
        meleeRangeSamples: 0,
        meleeRangeSince: undefined
      })
    }
    expect(
      observeLiveRangeStability(observed, { ...state, isDead: true }, 14_000).meleeRangeSamples
    ).toBe(0)
    const reset = observeLiveRangeStability(observed, { ...state, isDead: true }, 14_000)
    expect(observeLiveRangeStability(reset, state, 15_000)).toMatchObject({
      meleeRangeSamples: 1,
      meleeRangeSince: 15_000
    })
  })
})

describe('v1.0.3 stale reroll click defense', () => {
  it('accepts a neighboring slot within 500ms of reroll and allows a five-second click closure', () => {
    const { bundle, state, tracker } = setup('22', 600)
    const pending = {
      ...tracker,
      lastRerollClickAt: 9000,
      dismissedAt: 10_000,
      firstMissingAt: 9500,
      click: { augmentId: '1329', at: 9400 },
      rerolledSlots: { 0: { oldAugmentId: '1134', at: 9000 } }
    }
    expect(closeTrackedOffer(bundle, state, pending, 10_000).pickedAugmentIds).toContain('1329')
    expect(
      inferredPick(
        bundle,
        state,
        { ...pending, firstMissingAt: 14_400, dismissedAt: 14_500 },
        14_500
      )?.augmentId
    ).toBe('1329')
    expect(
      inferredPick(
        bundle,
        state,
        { ...pending, firstMissingAt: 14_401, dismissedAt: 14_500 },
        14_500
      )
    ).toBeNull()
  })
  it('rejects the stale old ID clicked 900ms after reroll and falls back to confirmation', () => {
    const { bundle, state, tracker } = setup('22', 600)
    const closedTracker = {
      ...tracker,
      lastRerollClickAt: 9000,
      dismissedAt: 10_000,
      firstMissingAt: 9950,
      click: { augmentId: '1134', at: 9900 },
      rerolledSlots: { 0: { oldAugmentId: '1134', at: 9000 } }
    }
    const closed = closeTrackedOffer(bundle, state, closedTracker, 10_000)
    expect(closed.pickedAugmentIds).toEqual([])
    expect(closed.pendingAugmentConfirmation?.candidateIds).toContain('1134')
  })
  it('preserves unaffected clicks and clears stale slots after OCR catches up or the window expires', () => {
    const { bundle, state, tracker } = setup('22', 600)
    state.cardSlots = [0, 1, 2].map((slotIndex) => ({
      slotIndex: slotIndex as 0 | 1 | 2,
      totalSlots: 3,
      augmentId: ['1134', '1329', '1048'][slotIndex],
      xRatio: 0.2 + slotIndex * 0.3,
      yRatio: 0.4
    }))
    const stale = {
      ...tracker,
      rerolledSlots: { 0: { oldAugmentId: '1134', at: 9000 } },
      lastRerollClickAt: 9000,
      dismissedAt: 10_000,
      click: { augmentId: '1329', at: 9900 }
    }
    expect(inferredPick(bundle, state, stale, 10_000)?.augmentId).toBe('1329')
    expect(trackOffer(stale, state, 10_000).rerolledSlots?.[0]).toBeDefined()
    expect(trackOffer(stale, state, 14_001).rerolledSlots).toEqual({})
    state.cardSlots[0].augmentId = '1329'
    const updated = trackOffer(stale, state, 10_000)
    expect(updated.rerolledSlots).toEqual({})
    expect(inferredPick(bundle, state, updated, 10_000)?.augmentId).toBe('1329')
  })
})
