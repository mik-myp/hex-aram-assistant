import { describe, expect, it } from 'vitest'
import {
  adviceContextKey,
  cardBadgeCssWidth,
  hasActiveAugmentOffer,
  hudSessionReducer,
  INITIAL_HUD_SESSION,
  shouldShowShoppingDrawer,
  unrecognizedCardBadgeTop
} from '../src/renderer/src/features/hud/hudPresentation'
import { computeGameAugmentCardBoxesForCount } from '../src/shared/layoutGeometry'
import type { AugmentSelectionState } from '../src/shared/types'
import { makeGameState } from './helpers/regressionFixtures'

function confirmedState(isDead = true) {
  return makeGameState({
    connectionMode: 'live-in-game',
    myHeroId: '22',
    isDead,
    pickedAugmentIds: ['2087'],
    augmentSelection: { phase: 'confirmed', milestone: 3, offerId: 'offer-1', candidateIds: [] }
  })
}

describe('HUD shopping and selection precedence', () => {
  it('BUG-017 keeps enlarged four-card badges separated at 720p and 900p', () => {
    for (const height of [720, 900]) {
      const boxes = computeGameAugmentCardBoxesForCount(1280, height, 4)
      for (const scale of [0.8, 1, 1.3]) {
        const widths = boxes.map(
          (box, i) => cardBadgeCssWidth(boxes, i, 1280, scale) * box.uiScale * scale
        )
        for (let i = 1; i < boxes.length; i++) {
          expect(boxes[i - 1].centerX + widths[i - 1] / 2 + 4).toBeLessThanOrEqual(
            boxes[i].centerX - widths[i] / 2
          )
        }
      }
    }
  })
  it('WIN-P0-2 never opens on death and keeps a manual collapse across later deaths', () => {
    let session = hudSessionReducer(INITIAL_HUD_SESSION, {
      type: 'game-state',
      state: confirmedState()
    })
    expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(false)
    session = hudSessionReducer(session, { type: 'set-drawer', expanded: true })
    expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(true)
    session = hudSessionReducer(session, { type: 'set-drawer', expanded: false })
    for (const isDead of [true, false, true, false, true]) {
      session = hudSessionReducer(session, { type: 'game-state', state: confirmedState(isDead) })
      expect(session.drawerPreference).toBe('collapsed')
      expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(
        false
      )
    }
  })

  it('also remembers a collapse made while alive', () => {
    let session = hudSessionReducer(INITIAL_HUD_SESSION, {
      type: 'game-state',
      state: confirmedState(false)
    })
    session = hudSessionReducer(session, { type: 'set-drawer', expanded: true })
    session = hudSessionReducer(session, { type: 'set-drawer', expanded: false })
    session = hudSessionReducer(session, { type: 'game-state', state: confirmedState() })
    expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(false)
  })

  it('keeps a manual expansion across respawn until the idle timer or player closes it', () => {
    let session = hudSessionReducer(INITIAL_HUD_SESSION, {
      type: 'game-state',
      state: confirmedState()
    })
    session = hudSessionReducer(session, { type: 'set-drawer', expanded: true })
    session = hudSessionReducer(session, { type: 'game-state', state: confirmedState(false) })
    expect(session.drawerPreference).toBe('expanded')
    expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(true)
    session = hudSessionReducer(session, { type: 'game-state', state: confirmedState() })
    expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(true)
  })

  it.each(['offered'] as const)(
    'blocks the shopping panel during %s, including after an explicit expansion',
    (phase) => {
      const state = confirmedState()
      state.augmentSelection = { ...state.augmentSelection!, phase }
      expect(shouldShowShoppingDrawer(state, 'auto', true)).toBe(false)
      expect(shouldShowShoppingDrawer(state, 'expanded', true)).toBe(false)
    }
  )

  it('suppresses shopping immediately when card anchors arrive, independently of advice loading', () => {
    const state = confirmedState()
    state.cardSlots = [{ augmentId: '1205', slotIndex: 0, xRatio: 0.3, yRatio: 0.3 }]
    expect(hasActiveAugmentOffer(state)).toBe(true)
    expect(shouldShowShoppingDrawer(state, 'expanded', true)).toBe(false)
    state.cardSlots = []
    state.candidateAugmentIds = ['1205']
    expect(shouldShowShoppingDrawer(state, 'expanded', true)).toBe(false)
  })

  it.each(['unobserved', 'dismissed'] as const)(
    'keeps the compact summary after %s until explicitly expanded',
    (phase) => {
      const state = confirmedState()
      state.pickedAugmentIds = []
      state.augmentSelection = { ...state.augmentSelection!, phase }
      expect(shouldShowShoppingDrawer(state, 'auto', true)).toBe(false)
      expect(shouldShowShoppingDrawer(state, 'expanded', true)).toBe(true)
      expect(shouldShowShoppingDrawer(state, 'collapsed', true)).toBe(false)
    }
  )

  it('resets an expansion when cards arrive and never reopens after cards close', () => {
    for (const expanded of [true, false]) {
      let session = hudSessionReducer(INITIAL_HUD_SESSION, {
        type: 'game-state',
        state: confirmedState()
      })
      session = hudSessionReducer(session, { type: 'set-drawer', expanded })
      const offer = confirmedState()
      offer.augmentSelection = { ...offer.augmentSelection!, phase: 'offered' }
      session = hudSessionReducer(session, { type: 'game-state', state: offer })
      expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(
        false
      )
      expect(session.drawerPreference).toBe(expanded ? 'auto' : 'collapsed')
      const closed = {
        ...offer,
        augmentSelection: { ...offer.augmentSelection!, phase: 'dismissed' as const }
      }
      session = hudSessionReducer(session, { type: 'game-state', state: closed })
      expect(shouldShowShoppingDrawer(session.gameState!, session.drawerPreference, true)).toBe(
        false
      )
    }
  })

  it('resets an expanded shopping drawer when switching connectionMode', () => {
    let session = hudSessionReducer(INITIAL_HUD_SESSION, {
      type: 'game-state',
      state: confirmedState()
    })
    session = hudSessionReducer(session, { type: 'set-drawer', expanded: true })
    expect(session.drawerPreference).toBe('expanded')
    session = hudSessionReducer(session, {
      type: 'game-state',
      state: { ...confirmedState(), connectionMode: 'disconnected' }
    })
    expect(session.drawerPreference).toBe('auto')
  })

  it('respects the feature switch and hides shopping outside gameplay', () => {
    const state = confirmedState()
    expect(shouldShowShoppingDrawer(state, 'expanded', false)).toBe(false)
    for (const connectionMode of ['disconnected', 'lcu-champ-select'] as const) {
      expect(shouldShowShoppingDrawer({ ...state, connectionMode }, 'expanded', true)).toBe(false)
    }
    expect(
      shouldShowShoppingDrawer(
        { ...state, connectionMode: 'simulator', simulatorScene: 'champ-select' },
        'expanded',
        true
      )
    ).toBe(false)
  })

  it('does not confuse a broad death milestone with a visible augment offer', () => {
    const state = { ...confirmedState(), isAugmentMilestone: true }
    expect(hasActiveAugmentOffer(state)).toBe(false)
    expect(shouldShowShoppingDrawer(state, 'auto', true)).toBe(false)
    expect(shouldShowShoppingDrawer(state, 'expanded', true)).toBe(true)
    state.augmentSelection = {
      ...state.augmentSelection!,
      phase: 'offered'
    } as AugmentSelectionState
    expect(hasActiveAugmentOffer(state)).toBe(true)
  })

  it('keeps advice context key stable across gold and combat ticks while changing on hero or mode transitions', () => {
    const base = confirmedState()
    const afterGold = {
      ...base,
      currentGold: base.currentGold + 150,
      currentLevel: base.currentLevel + 1,
      isDead: false
    }
    expect(adviceContextKey(base, '22')).toBe(adviceContextKey(afterGold, '22'))
    expect(adviceContextKey(base, '22')).not.toBe(adviceContextKey(base, '54'))
    expect(adviceContextKey(base, '22')).not.toBe(
      adviceContextKey({ ...base, connectionMode: 'disconnected' }, '22')
    )
    expect(adviceContextKey(base, '22')).not.toBe(
      adviceContextKey(
        {
          ...base,
          modeSupport: {
            status: 'unknown',
            queueId: null,
            gameId: null,
            ruleset: 'unverified',
            reason: ''
          }
        },
        '22'
      )
    )
  })

  it('renders unrecognized-slot rescan controls at a pixel-aligned card anchor', () => {
    const cardBoxes = computeGameAugmentCardBoxesForCount(1920, 1080, 3)
    const top = unrecognizedCardBadgeTop(cardBoxes[1], false)
    expect(top).toMatch(/px$/)
    expect(Number.parseFloat(top ?? '')).toBe(cardBoxes[1].badgeTopModeBottomY)
    expect(Number.parseFloat(top ?? '')).toBeGreaterThan(0)
    expect(Number.parseFloat(top ?? '')).toBeLessThan(1080)
  })
})
