import { describe, expect, it } from 'vitest'
import {
  initialHudVisibility,
  isFullBuildItems,
  isLiveProgressionComplete,
  MANUAL_PEEK_DURATION_MS,
  RESPAWN_HUD_GRACE_MS,
  shouldRevealCombatHud,
  stepHudVisibility
} from '../src/main/window/hudVisibilityMachine'

describe('HUD visibility admission and hysteresis', () => {
  it('keeps combat reveal signals pure and checks grace and deadline at exact boundaries', () => {
    const base = {
      inLiveGame: true,
      autoHideDuringCombat: true,
      hasAugmentOffer: false,
      isDead: false,
      lastRespawnedAt: 50_000,
      manualPeekUntil: 0,
      now: 56_999,
      drawerOpen: false,
      hovered: false
    }
    expect(RESPAWN_HUD_GRACE_MS).toBe(7000)
    expect(MANUAL_PEEK_DURATION_MS).toBe(12_000)
    expect(shouldRevealCombatHud(base)).toBe(true)
    expect(shouldRevealCombatHud({ ...base, now: 57_000 })).toBe(false)
    expect(
      shouldRevealCombatHud({ ...base, now: 10_000, lastRespawnedAt: 0, manualPeekUntil: 10_001 })
    ).toBe(true)
    expect(
      shouldRevealCombatHud({ ...base, now: 10_000, lastRespawnedAt: 0, manualPeekUntil: 10_000 })
    ).toBe(false)
    expect(shouldRevealCombatHud({ ...base, isDead: true, lastRespawnedAt: 0, now: 10_000 })).toBe(
      true
    )
    expect(
      shouldRevealCombatHud({ ...base, hasAugmentOffer: true, lastRespawnedAt: 0, now: 10_000 })
    ).toBe(true)
    expect(
      shouldRevealCombatHud({ ...base, drawerOpen: true, lastRespawnedAt: 0, now: 10_000 })
    ).toBe(true)
    expect(shouldRevealCombatHud({ ...base, hovered: true, lastRespawnedAt: 0, now: 10_000 })).toBe(
      true
    )
    expect(shouldRevealCombatHud({ ...base, inLiveGame: false })).toBe(false)
    expect(shouldRevealCombatHud({ ...base, autoHideDuringCombat: false })).toBe(false)
  })

  it('detects full build and all-augments completion and stops auto-revealing on death/respawn while keeping manual shortcut peek', () => {
    const items = {
      '1001': { totalGold: 300, types: ['Boots'] },
      '3020': { totalGold: 1100, types: ['Boots'] },
      '2051': { totalGold: 950, types: ['Health', 'Lane'] },
      '1038': { totalGold: 1300, types: ['Damage'] },
      '3031': { totalGold: 3400, types: ['Damage'] },
      '3036': { totalGold: 3000, types: ['Damage'] },
      '3072': { totalGold: 3400, types: ['Damage'] },
      '3094': { totalGold: 2650, types: ['AttackSpeed'] },
      '6676': { totalGold: 3000, types: ['Damage'] },
      '3089': { totalGold: 3600, types: ['SpellDamage'] }
    }
    expect(isFullBuildItems(items, ['3031', '3036', '3072', '3094', '6676', '3020'])).toBe(true)
    expect(isFullBuildItems(items, ['3031', '3036', '3072', '3094', '6676', '3089'])).toBe(true)
    expect(isFullBuildItems(items, ['3031', '3036', '3072', '3094', '6676', '3174'])).toBe(true)
    expect(isFullBuildItems(items, ['3031', '3036', '3072', '3094', '7005', '3020'])).toBe(true)
    expect(isFullBuildItems(items, ['3031', '3036', '3072', '3094', '1038', '3020'])).toBe(false)
    expect(isFullBuildItems(items, ['3031', '3036', '3072', '3094', '6676', '1001'])).toBe(false)
    expect(isFullBuildItems(items, ['3031', '3036', '3072', '3094', '6676', '2051'])).toBe(false)

    const fullItems = ['3031', '3036', '3072', '3094', '6676', '3020']
    expect(
      isLiveProgressionComplete({
        currentLevel: 15,
        pickedAugmentCount: 4,
        closedMilestones: new Set(),
        currentItemIds: fullItems,
        items
      })
    ).toBe(true)
    expect(
      isLiveProgressionComplete({
        currentLevel: 15,
        pickedAugmentCount: 3,
        closedMilestones: new Set([15]),
        currentItemIds: fullItems,
        items
      })
    ).toBe(true)
    expect(
      isLiveProgressionComplete({
        currentLevel: 15,
        pickedAugmentCount: 3,
        closedMilestones: new Set([3, 7, 11]),
        currentItemIds: fullItems,
        items
      })
    ).toBe(false)
    expect(
      isLiveProgressionComplete({
        currentLevel: 11,
        pickedAugmentCount: 3,
        closedMilestones: new Set([3, 7, 11]),
        currentItemIds: fullItems,
        items
      })
    ).toBe(false)
    expect(
      isLiveProgressionComplete({
        currentLevel: 18,
        pickedAugmentCount: 4,
        closedMilestones: new Set([3, 7, 11, 15]),
        currentItemIds: fullItems.slice(0, 5),
        items
      })
    ).toBe(false)

    const completedBase = {
      inLiveGame: true,
      autoHideDuringCombat: true,
      liveProgressionComplete: true,
      hasAugmentOffer: false,
      isDead: true,
      lastRespawnedAt: 50_000,
      manualPeekUntil: 0,
      now: 52_000,
      drawerOpen: false,
      hovered: false
    }
    expect(shouldRevealCombatHud(completedBase)).toBe(false)
    expect(shouldRevealCombatHud({ ...completedBase, autoHideDuringCombat: false })).toBe(false)
    expect(shouldRevealCombatHud({ ...completedBase, manualPeekUntil: 60_000 })).toBe(true)
    expect(shouldRevealCombatHud({ ...completedBase, hasAugmentOffer: true })).toBe(true)
    expect(shouldRevealCombatHud({ ...completedBase, hovered: true })).toBe(true)
    expect(shouldRevealCombatHud({ ...completedBase, drawerOpen: true })).toBe(true)
  })
  const input = {
    inActiveSession: true,
    modeStatus: 'supported' as const,
    manuallyHidden: false,
    autoHideWhenUnfocused: true,
    combatAutoHide: false,
    tracked: { isForeground: true },
    windowExists: false,
    windowVisible: false,
    now: 10000
  }
  it('creates immediately on a foreground session, including after missed startup or hibernation', () => {
    expect(stepHudVisibility(initialHudVisibility(), input)).toMatchObject({
      action: 'show',
      needsCreate: true
    })
  })
  it('precreates a hidden combat HUD without clearing OCR bounds or raising topmost', () => {
    expect(
      stepHudVisibility(initialHudVisibility(), { ...input, combatAutoHide: true })
    ).toMatchObject({
      action: 'hide',
      needsCreate: true,
      clearBounds: false,
      raiseTopmost: false
    })
  })
  it.each(['offer', 'death', 'drawer', 'confirmation', 'peek'])(
    'reveals and raises after combat hiding for %s',
    () => {
      const hidden = stepHudVisibility(initialHudVisibility(), { ...input, combatAutoHide: true })
      expect(
        stepHudVisibility(hidden.state, { ...input, combatAutoHide: false, windowExists: true })
      ).toMatchObject({ action: 'show', raiseTopmost: true, clearBounds: false })
    }
  )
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
    expect(
      stepHudVisibility(initialHudVisibility(), { ...input, manuallyHidden: true })
    ).toMatchObject({ needsCreate: false, clearBounds: false })
    expect(
      stepHudVisibility(initialHudVisibility(), {
        ...input,
        modeStatus: 'unsupported',
        windowExists: true,
        windowVisible: true
      }).action
    ).toBe('hide')
  })
  it('does not precreate a HUD for a manually hidden or unconfirmed unknown-mode session', () => {
    expect(
      stepHudVisibility(initialHudVisibility(), {
        ...input,
        manuallyHidden: true,
        windowExists: false
      })
    ).toMatchObject({ action: 'hide', needsCreate: false, clearBounds: false })
    expect(
      stepHudVisibility(initialHudVisibility(), {
        ...input,
        modeStatus: 'unknown',
        windowExists: false
      })
    ).toMatchObject({ action: 'hide', needsCreate: false })
  })
  it('preserves a manually opened unknown-mode HUD across foreground ticks for mode confirmation', () => {
    let state = initialHudVisibility()
    for (let tick = 0; tick < 6; tick++) {
      const next = stepHudVisibility(state, {
        ...input,
        modeStatus: 'unknown',
        windowExists: true,
        windowVisible: true,
        now: input.now + tick * 300
      })
      expect(next.action).not.toBe('hide')
      expect(next).toMatchObject({ needsCreate: false, clearBounds: false })
      state = next.state
    }
  })
  it('never automatically opens or recreates an unknown-mode HUD', () => {
    for (const windowExists of [false, true]) {
      expect(
        stepHudVisibility(initialHudVisibility(), { ...input, modeStatus: 'unknown', windowExists })
      ).toMatchObject({ action: 'hide', needsCreate: false })
    }
  })
  it('still respects manual hiding and session exit for a visible unknown-mode HUD', () => {
    const unknown = {
      ...input,
      modeStatus: 'unknown' as const,
      windowExists: true,
      windowVisible: true
    }
    for (const override of [{ manuallyHidden: true }, { inActiveSession: false }]) {
      expect(stepHudVisibility(initialHudVisibility(), { ...unknown, ...override })).toMatchObject({
        action: 'hide',
        needsCreate: false
      })
    }
  })
  it('never requests timed topmost keepalives without a foreground transition', () => {
    const first = stepHudVisibility(initialHudVisibility(), input)
    for (const elapsed of [1499, 1500, 10_000, 60_000]) {
      expect(
        stepHudVisibility(first.state, {
          ...input,
          windowExists: true,
          windowVisible: true,
          now: input.now + elapsed
        }).raiseTopmost
      ).toBe(false)
    }
    const blurred = stepHudVisibility(first.state, { ...input, tracked: { isForeground: false } })
    expect(stepHudVisibility(blurred.state, input).raiseTopmost).toBe(true)
  })
})
