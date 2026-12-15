import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import type { GameLiveState } from '../src/shared/types'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness,
  state: null as unknown as GameLiveState, skip: vi.fn(), enter: vi.fn(), leave: vi.fn() }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps) }))
import { HudAugmentConfirmationBar } from '../src/renderer/src/features/hud/components/HudPickedAugmentsStrip'
import { CONFIRM_BAR_COMBAT_HIDE_MS, confirmationVisibilityReducer, createConfirmationVisibility } from '../src/renderer/src/features/hud/augmentConfirmationPresentation'

const seed = readSeedBundle()
const candidateIds = ['1007', '1097', '1404']
const harnesses: ReactHookHarness[] = []
function mount(isDead = false) {
  const hooks = new ReactHookHarness()
  harnesses.push(hooks)
  mocks.state = makeGameState({ connectionMode: 'live-in-game', myHeroId: '22', currentLevel: 7, isDead,
    pendingAugmentConfirmation: { offerId: 'round-7', milestone: 7, candidateIds, createdAt: 10_000 } })
  const render = () => { mocks.hooks = hooks; return hooks.render(() => HudAugmentConfirmationBar({
    gameState: mocks.state, augments: seed.augments, enterInteractive: mocks.enter, leaveInteractive: mocks.leave }) as ReactNode) }
  const patch = (next: Partial<GameLiveState>) => { mocks.state = { ...mocks.state, ...next }; return render() }
  const advance = (milliseconds: number) => { vi.advanceTimersByTime(milliseconds); return render() }
  render()
  return { hooks, render, patch, advance }
}
function bar(tree: ReactNode) {
  if (!React.isValidElement<React.ComponentProps<'div'>>(tree)) throw new Error('Expected visible confirmation bar')
  return tree
}
function closeButton(tree: ReactNode): React.ReactElement<React.ComponentProps<'button'>> {
  const found = React.Children.toArray(bar(tree).props.children).find(node =>
    React.isValidElement<React.ComponentProps<'button'>>(node) && node.props['aria-label'] === '暂不确认')
  if (!found) throw new Error('Missing close button')
  return found as React.ReactElement<React.ComponentProps<'button'>>
}

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(10_000)
  mocks.skip.mockResolvedValue(undefined)
  vi.stubGlobal('window', { hexbuddy: { skipLiveAugmentConfirmation: mocks.skip } })
})
afterEach(() => {
  harnesses.splice(0).forEach(hooks => hooks.unmount())
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals()
})

describe('v1.0.6 local confirmation visibility', () => {
  it('hides after eight combat seconds without calling skip or changing the pending background state', () => {
    const view = mount()
    const state = mocks.state
    const pending = state.pendingAugmentConfirmation
    expect(CONFIRM_BAR_COMBAT_HIDE_MS).toBe(8000)
    expect(view.advance(7999)).not.toBeNull()
    expect(view.advance(1)).toBeNull()
    expect(view.advance(60_000)).toBeNull()
    expect(mocks.skip).not.toHaveBeenCalled()
    expect(mocks.state).toBe(state)
    expect(mocks.state.pendingAugmentConfirmation).toBe(pending)
  })

  it('reappears during death, remains in fountain, and snoozes eight seconds after revival', () => {
    const view = mount()
    expect(view.advance(8000)).toBeNull()
    expect(view.patch({ isDead: true })).not.toBeNull()
    expect(view.advance(60_000)).not.toBeNull()
    expect(view.patch({ isDead: false })).not.toBeNull()
    expect(view.advance(7999)).not.toBeNull()
    expect(view.advance(1)).toBeNull()
    expect(mocks.skip).not.toHaveBeenCalled()
  })

  it('starts no countdown for a pending offer that first appears while dead', () => {
    const view = mount(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(view.advance(60_000)).not.toBeNull()
    view.patch({ isDead: false })
    expect(view.advance(8000)).toBeNull()
  })

  it('never resurrects settled background confirmation when the player subsequently dies', () => {
    const view = mount()
    view.advance(8000)
    expect(view.patch({ pendingAugmentConfirmation: undefined, pickedAugmentIds: [candidateIds[0]] })).toBeNull()
    expect(view.patch({ isDead: true })).toBeNull()
    expect(view.advance(60_000)).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    expect(mocks.skip).not.toHaveBeenCalled()
  })

  it('defers timeout while hovered, then hides and releases click-through on leaving', () => {
    const view = mount()
    bar(view.render()).props.onMouseEnter?.({} as React.MouseEvent<HTMLDivElement>)
    expect(view.advance(8000)).not.toBeNull()
    expect(mocks.enter).toHaveBeenCalledOnce()
    expect(mocks.leave).not.toHaveBeenCalled()
    bar(view.render()).props.onMouseLeave?.({} as React.MouseEvent<HTMLDivElement>)
    expect(view.render()).toBeNull()
    expect(mocks.leave).toHaveBeenCalledOnce()
    expect(mocks.skip).not.toHaveBeenCalled()
  })

  it.each(['settled', 'unmounted'] as const)('releases interaction when a hovered bar is %s', reason => {
    const view = mount()
    bar(view.render()).props.onMouseEnter?.({} as React.MouseEvent<HTMLDivElement>)
    view.render()
    if (reason === 'settled') expect(view.patch({ pendingAugmentConfirmation: undefined })).toBeNull()
    else view.hooks.unmount()
    expect(mocks.leave).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('sends the current offer to skip only after an explicit cross', async () => {
    const view = mount()
    mocks.skip.mockImplementation(async () => { view.patch({ pendingAugmentConfirmation: undefined }) })
    closeButton(view.render()).props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
    await Promise.resolve()
    expect(mocks.skip).toHaveBeenCalledExactlyOnceWith('round-7')
    expect(view.render()).toBeNull()
    expect(view.patch({ isDead: true })).toBeNull()
  })

  it('resets snooze and hover for a new offer in the pure visibility state machine', () => {
    const old = { ...createConfirmationVisibility('old', false, 0), snoozed: true, hovering: true }
    expect(confirmationVisibilityReducer(old, { type: 'sync', offerId: 'new', isDead: false, now: 20_000 }))
      .toEqual({ offerId: 'new', isDead: false, snoozed: false, hovering: false, deadline: 28_000 })
    const view = mount()
    view.advance(8000)
    expect(view.patch({ pendingAugmentConfirmation: { ...mocks.state.pendingAugmentConfirmation!, offerId: 'round-11', milestone: 11 } })).not.toBeNull()
    expect(view.advance(8000)).toBeNull()
  })
})
