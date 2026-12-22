import { describe, expect, it } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { dismissAugmentOffer, observeAugmentOffer } from '../src/main/game/augmentSelection'
import { hasHudOffer } from '../src/shared/hudProjection'
import type { CardSlotAnchor } from '../src/shared/types'
import {
  closeTrackedOffer,
  createPickTracker,
  inferredPick,
  markFirstMissingFrame,
  recordCardClick,
  refreshPreDismissBaseline,
  trackOffer
} from '../src/main/game/augmentPickTracker'

describe('Batch 2 pre-dismiss Live API baseline', () => {
  it.each(['click', 'missing-frame', 'dismissed'] as const)(
    'freezes range, stats and inventory after %s throughout the closure grace',
    (phase) => {
      for (const signal of ['range', 'stats', 'free-item'] as const) {
        const bundle = readSeedBundle()
        const augmentId = signal === 'free-item' ? '1156' : '1048'
        bundle.augmentEffects = { '1048': { rangeBonus: 100 } }
        bundle.augments['1048'].desc = signal === 'stats' ? '获得40法术强度' : '测试候选'
        bundle.augments['2087'].desc = '测试候选'
        bundle.augments['1310'].desc = '测试候选'
        const state = observeAugmentOffer(
          makeGameState({
            connectionMode: 'live-in-game',
            myHeroId: '22',
            currentLevel: 7,
            currentGold: 1000,
            liveStats: {
              observedAt: 10_000,
              gameTime: 300,
              stats: { attackRange: 600, abilityPower: 0 },
              summonerSpells: ['flash', 'snowball'],
              lastCombatEventAt: null
            }
          }),
          [augmentId, '2087', '1310'],
          []
        )
        let tracker = trackOffer(createPickTracker(), state, 10_000)
        if (phase === 'click') tracker = { ...tracker, click: { augmentId, at: 12_000 } }
        if (phase === 'missing-frame') tracker = markFirstMissingFrame(tracker, 12_000)
        if (phase === 'dismissed') tracker = { ...tracker, dismissedAt: 12_000 }
        const baseline = tracker.preDismissBaseline
        const updated = {
          ...state,
          currentItemIds: signal === 'free-item' ? ['1058'] : [],
          liveStats: {
            ...state.liveStats!,
            observedAt: 12_200,
            stats: {
              ...state.liveStats!.stats,
              attackRange: signal === 'range' ? 700 : 600,
              abilityPower: signal === 'stats' ? 40 : 0
            }
          }
        }

        const frozen = refreshPreDismissBaseline(tracker, updated)
        expect(frozen).toBe(tracker)
        expect(frozen.preDismissBaseline).toBe(baseline)
        const closedTracker = { ...frozen, dismissedAt: 13_000 }
        expect(inferredPick(bundle, updated, closedTracker, 13_500)).toMatchObject({
          augmentId,
          source: 'api-verified'
        })
        expect(
          closeTrackedOffer(bundle, updated, closedTracker, 13_500).pickedAugments?.at(-1)
        ).toMatchObject({ augmentId, source: 'api-verified' })
      }
    }
  )

  it('refreshes and copies Live API data while the offer is still awaiting a click', () => {
    const state = observeAugmentOffer(makeGameState({ currentGold: 1000 }), ['1048', '2087'], [])
    const tracker = trackOffer(createPickTracker(), state, 10_000)
    const updated = { ...state, currentGold: 1200, currentItemIds: ['1001'] }
    const refreshed = refreshPreDismissBaseline(tracker, updated)
    expect(refreshed.preDismissBaseline?.currentGold).toBe(1200)
    updated.currentItemIds.push('1058')
    expect(refreshed.preDismissBaseline?.currentItemIds).toEqual(['1001'])
    expect(tracker.baseline?.currentGold).toBe(1000)
  })

  it.each([
    [9700, 0],
    [10_000, 10_000],
    [10_300, 10_300],
    [0, 0]
  ])(
    'clears only a missing timestamp older than a new click: %i -> %i',
    (firstMissingAt, expected) => {
      const tracker = { ...createPickTracker(), firstMissingAt }
      expect(recordCardClick(tracker, '1048', 10_000)).toMatchObject({
        click: { augmentId: '1048', at: 10_000 },
        firstMissingAt: expected
      })
      expect(tracker.firstMissingAt).toBe(firstMissingAt)
    }
  )

  it('infers a clicked card after a transient missing frame 300ms before the click', () => {
    const bundle = readSeedBundle()
    const state = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game' }),
      ['1048', '2087', '1310'],
      []
    )
    const tracker = markFirstMissingFrame(trackOffer(createPickTracker(), state, 9000), 9700)
    const clicked = recordCardClick(tracker, '1048', 10_000)
    const closed = { ...markFirstMissingFrame(clicked, 10_300), dismissedAt: 11_000 }
    expect(closed.firstMissingAt).toBeGreaterThan(closed.click!.at)
    expect(closeTrackedOffer(bundle, state, closed, 11_000).pickedAugments?.at(-1)).toMatchObject({
      augmentId: '1048',
      source: 'auto-inferred'
    })
  })
})

describe('silent pick with a delayed close', () => {
  const ids = ['1048', '2087', '1310', '1205']
  const anchors = ids.map((augmentId, index): CardSlotAnchor => ({
    augmentId,
    slotIndex: index as CardSlotAnchor['slotIndex'],
    totalSlots: 4,
    xRatio: 0.15 + index * 0.23,
    yRatio: 0.208
  }))

  it('keeps the click during a short OCR dropout of the target after a different slot was rerolled', () => {
    const state = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 7 }),
      ids,
      anchors
    )
    let tracker = trackOffer(createPickTracker(), state, 9000)
    tracker = {
      ...tracker,
      lastRerollClickAt: 9800,
      rerolledSlots: { 0: { oldAugmentId: ids[0], at: 9800 } }
    }
    tracker = recordCardClick(tracker, ids[1], 10_000, 1)
    const visible = [{ ...anchors[0], augmentId: '1041' }, anchors[2], anchors[3]]
    const refreshing = observeAugmentOffer(
      state,
      visible.map((s) => s.augmentId),
      visible
    )
    tracker = trackOffer(tracker, refreshing, 10_300)
    tracker = trackOffer(tracker, refreshing, 10_600) // two residual animation frames
    expect(refreshing.pickedAugmentIds).toEqual([])

    const closedAt = 10_900
    const closed = dismissAugmentOffer(
      closeTrackedOffer(
        readSeedBundle(),
        refreshing,
        { ...markFirstMissingFrame(tracker, closedAt), dismissedAt: closedAt },
        closedAt
      )
    )
    expect(closed.pickedAugmentIds).toEqual([ids[1]])
    expect(closed.pickedAugments?.at(-1)).toMatchObject({
      augmentId: ids[1],
      source: 'auto-inferred'
    })
    expect(closed.pendingAugmentConfirmation).toBeUndefined()
    expect(hasHudOffer(closed)).toBe(false)
  })

  it('discards an old click when the target slot is recognized as a different card before closing', () => {
    const state = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game', currentLevel: 7 }),
      ids,
      anchors
    )
    const clicked = recordCardClick(trackOffer(createPickTracker(), state, 9000), ids[1], 10_000, 1)
    const changed = anchors.map((slot) =>
      slot.slotIndex === 1 ? { ...slot, augmentId: '1041' } : slot
    )
    const updated = observeAugmentOffer(
      state,
      changed.map((s) => s.augmentId),
      changed
    )
    const tracker = trackOffer(clicked, updated, 10_300)
    const closedAt = 10_600
    const closed = dismissAugmentOffer(
      closeTrackedOffer(
        readSeedBundle(),
        updated,
        { ...markFirstMissingFrame(tracker, closedAt), dismissedAt: closedAt },
        closedAt
      )
    )
    expect(closed.pickedAugmentIds).toEqual([])
    expect(hasHudOffer(closed)).toBe(false)
  })

  it('rejects a click observed after the close even when there is no first missing timestamp', () => {
    const state = observeAugmentOffer(
      makeGameState({ connectionMode: 'live-in-game' }),
      ids,
      anchors
    )
    const clicked = recordCardClick(trackOffer(createPickTracker(), state, 9000), ids[1], 10_300)
    const closed = closeTrackedOffer(
      readSeedBundle(),
      state,
      { ...clicked, dismissedAt: 10_000 },
      10_500
    )
    expect(closed.pickedAugmentIds).toEqual([])
  })
})
