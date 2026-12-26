import { describe, expect, it } from 'vitest'
import {
  MAIN_WINDOW_IN_GAME_IDLE_RELEASE_MS,
  resolveAutoFocusedHeroId,
  shouldAutoReleaseMainWindow,
  type MainWindowReleaseCheckInput
} from '../src/shared/mainWindowLifecycle'

function baseReleaseInput(
  overrides: Partial<MainWindowReleaseCheckInput> = {}
): MainWindowReleaseCheckInput {
  return {
    releaseMainOnMatch: true,
    inSupportedLiveMatch: true,
    elevationMismatch: false,
    mainExists: true,
    mainVisible: true,
    mainFocused: false,
    mainMinimized: false,
    sameDisplayAsGame: true,
    enteredMatchJustNow: false,
    userOpenedDuringMatch: false,
    unfocusedInGameMs: 0,
    ...overrides
  }
}

describe('shouldAutoReleaseMainWindow', () => {
  it('immediately releases an unfocused same-display main window on match start for single-monitor FPS', () => {
    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          enteredMatchJustNow: true,
          mainFocused: false,
          sameDisplayAsGame: true
        })
      )
    ).toBe(true)
  })

  it('never destroys the window while the player is actively reading it (focused)', () => {
    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          enteredMatchJustNow: true,
          mainFocused: true,
          unfocusedInGameMs: MAIN_WINDOW_IN_GAME_IDLE_RELEASE_MS * 2
        })
      )
    ).toBe(false)
  })

  it('keeps the guide open on a secondary monitor for dual-monitor players', () => {
    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          enteredMatchJustNow: true,
          sameDisplayAsGame: false,
          mainVisible: true,
          mainMinimized: false,
          unfocusedInGameMs: MAIN_WINDOW_IN_GAME_IDLE_RELEASE_MS * 3
        })
      )
    ).toBe(false)
  })

  it('still releases a minimized window even if it was last placed on another monitor', () => {
    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          sameDisplayAsGame: false,
          mainMinimized: true,
          userOpenedDuringMatch: false
        })
      )
    ).toBe(true)
  })

  it('gives a 45s Alt+Tab grace window after the player manually opens the guide mid-match', () => {
    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          userOpenedDuringMatch: true,
          mainFocused: false,
          unfocusedInGameMs: MAIN_WINDOW_IN_GAME_IDLE_RELEASE_MS - 1000
        })
      )
    ).toBe(false)

    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          userOpenedDuringMatch: true,
          mainFocused: false,
          unfocusedInGameMs: MAIN_WINDOW_IN_GAME_IDLE_RELEASE_MS
        })
      )
    ).toBe(true)
  })

  it('respects user toggle releaseMainOnMatch=false and elevationMismatch guard', () => {
    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          releaseMainOnMatch: false,
          enteredMatchJustNow: true
        })
      )
    ).toBe(false)

    expect(
      shouldAutoReleaseMainWindow(
        baseReleaseInput({
          elevationMismatch: true,
          enteredMatchJustNow: true
        })
      )
    ).toBe(false)
  })
})

describe('resolveAutoFocusedHeroId', () => {
  const heroes = new Set(['103', '157', '222'])

  it('auto-focuses the current champion on initial bootstrap or explicit HUD/tray open', () => {
    expect(
      resolveAutoFocusedHeroId({
        connectionMode: 'live-in-game',
        liveHeroId: '103',
        previousLiveHeroId: '103',
        selectedHeroId: '157',
        availableHeroIds: heroes,
        forceFocus: true
      })
    ).toBe('103')
  })

  it('follows champion swaps in champ select or new match without overriding manual browsing', () => {
    // Champ swap from 157 -> 222
    expect(
      resolveAutoFocusedHeroId({
        connectionMode: 'lcu-champ-select',
        liveHeroId: '222',
        previousLiveHeroId: '157',
        selectedHeroId: '157',
        availableHeroIds: heroes,
        forceFocus: false
      })
    ).toBe('222')

    // Player manually browses another hero (157) while still playing 222
    expect(
      resolveAutoFocusedHeroId({
        connectionMode: 'live-in-game',
        liveHeroId: '222',
        previousLiveHeroId: '222',
        selectedHeroId: '157',
        availableHeroIds: heroes,
        forceFocus: false
      })
    ).toBeNull()
  })

  it('returns null when disconnected, in simulator, or hero is unknown', () => {
    expect(
      resolveAutoFocusedHeroId({
        connectionMode: 'disconnected',
        liveHeroId: '103',
        previousLiveHeroId: null,
        selectedHeroId: null,
        availableHeroIds: heroes,
        forceFocus: true
      })
    ).toBeNull()

    expect(
      resolveAutoFocusedHeroId({
        connectionMode: 'live-in-game',
        liveHeroId: '999999',
        previousLiveHeroId: null,
        selectedHeroId: null,
        availableHeroIds: heroes,
        forceFocus: true
      })
    ).toBeNull()
  })
})
