import { describe, expect, it } from 'vitest'
import { initialHudVisibility, stepHudVisibility } from '../src/main/window/hudVisibilityMachine'

describe('HUD visibility admission and hysteresis', () => {
  const input = { inActiveSession: true, modeStatus: 'supported' as const, manuallyHidden: false,
    autoHideWhenUnfocused: true, tracked: { isForeground: true }, windowExists: false, windowVisible: false, now: 10000 }
  it('creates immediately on a foreground session, including after missed startup or hibernation', () => {
    expect(stepHudVisibility(initialHudVisibility(), input)).toMatchObject({ action: 'show', needsCreate: true })
  })
  it('retains bounds for two mixed missing/unfocused frames and hides on the third', () => {
    let state = initialHudVisibility()
    for (const [index, tracked] of [null, { isForeground: false }, null].entries()) {
      const next = stepHudVisibility(state, { ...input, tracked, windowExists: true })
      expect(next.action).toBe(index === 2 ? 'hide' : 'keep')
      expect(next.clearBounds).toBe(index === 2)
      state = next.state
    }
    expect(stepHudVisibility(state, input).action).toBe('show')
  })
  it('keeps manual hiding, and rejects unsupported sessions', () => {
    expect(stepHudVisibility(initialHudVisibility(), { ...input, manuallyHidden: true }).needsCreate).toBe(false)
    expect(stepHudVisibility(initialHudVisibility(), { ...input, modeStatus: 'unsupported',
      windowExists: true, windowVisible: true }).action).toBe('hide')
  })
  it('preserves a manually opened unknown-mode HUD across foreground ticks for mode confirmation', () => {
    let state = initialHudVisibility()
    for (let tick = 0; tick < 6; tick++) {
      const next = stepHudVisibility(state, { ...input, modeStatus: 'unknown',
        windowExists: true, windowVisible: true, now: input.now + tick * 300 })
      expect(next.action).not.toBe('hide')
      expect(next).toMatchObject({ needsCreate: false, clearBounds: false })
      state = next.state
    }
  })
  it('never automatically opens or recreates an unknown-mode HUD', () => {
    for (const windowExists of [false, true]) {
      expect(stepHudVisibility(initialHudVisibility(), { ...input, modeStatus: 'unknown', windowExists }))
        .toMatchObject({ action: 'hide', needsCreate: false })
    }
  })
  it('still respects manual hiding and session exit for a visible unknown-mode HUD', () => {
    const unknown = { ...input, modeStatus: 'unknown' as const, windowExists: true, windowVisible: true }
    for (const override of [{ manuallyHidden: true }, { inActiveSession: false }]) {
      expect(stepHudVisibility(initialHudVisibility(), { ...unknown, ...override }))
        .toMatchObject({ action: 'hide', needsCreate: false })
    }
  })
  it('never requests timed topmost keepalives without a foreground transition', () => {
    const first = stepHudVisibility(initialHudVisibility(), input)
    for (const elapsed of [1499, 1500, 10_000, 60_000]) {
      expect(stepHudVisibility(first.state, { ...input, windowExists: true, windowVisible: true, now: input.now + elapsed }).raiseTopmost).toBe(false)
    }
    const blurred = stepHudVisibility(first.state, { ...input, tracked: { isForeground: false } })
    expect(stepHudVisibility(blurred.state, input).raiseTopmost).toBe(true)
  })
})
