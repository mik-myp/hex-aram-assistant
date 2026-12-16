import type { EffectCallback } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import type { GameLiveState } from '../src/shared/types'
import { makeGameState } from './helpers/regressionFixtures'

// Execute the hook's effects and handlers without a DOM; only React scheduling and hit-region I/O are replaced.
const mocks = vi.hoisted(() => ({
  effects: [] as EffectCallback[], state: null as GameLiveState | null,
  useState: vi.fn((initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()]),
  advice: vi.fn(), confirm: vi.fn(), unsubscribe: vi.fn()
}))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: mocks.useState, useRef: (value: unknown) => ({ current: value }),
  useReducer: () => [{ gameState: mocks.state, drawerPreference: null }, vi.fn()],
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: EffectCallback) => { mocks.effects.push(effect) }
}))
vi.mock('../src/renderer/src/features/hud/useHudHitRegions', () => ({ useHudHitRegions: vi.fn() }))
import { useHudSession } from '../src/renderer/src/features/hud/useHudSession'

const cleanup: Array<() => void> = []
const setStateCalls = () => mocks.useState.mock.results.flatMap(result =>
  (result.value[1] as ReturnType<typeof vi.fn>).mock.calls)
function mountSession() {
  const session = useHudSession()
  for (const effect of mocks.effects) {
    const dispose = effect()
    if (dispose) cleanup.push(dispose)
  }
  return session
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.effects.length = 0
  mocks.state = makeGameState({ connectionMode: 'lcu-champ-select', myHeroId: '22' })
  mocks.advice.mockResolvedValue(null)
  mocks.confirm.mockResolvedValue(undefined)
  vi.stubGlobal('window', { innerWidth: 1920, innerHeight: 1080, hexbuddy: {
    getHudBootstrap: vi.fn().mockResolvedValue({ gameState: mocks.state, heroes: {}, augments: {}, items: {}, prefs: DEFAULT_USER_PREFERENCES }),
    onGameStateUpdated: () => mocks.unsubscribe, onPrefsUpdated: () => mocks.unsubscribe,
    onCatalogUpdated: () => mocks.unsubscribe, getTacticalAdvice: mocks.advice, confirmCurrentMayhemMode: mocks.confirm,
    setHudDrawerOpen: vi.fn()
  } })
})
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('HUD recommendation and confirmation failures', () => {
  it.each(['lcu-champ-select', 'live-in-game'] as const)('explains advice failures in %s without the wrong recovery action', async connectionMode => {
    mocks.state = makeGameState({ connectionMode, myHeroId: '22' })
    mocks.advice.mockRejectedValue(new Error('unavailable'))
    mountSession()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.advice).toHaveBeenCalledWith('22')
    expect(setStateCalls()).toContainEqual([connectionMode === 'lcu-champ-select'
      ? '选人推荐读取失败，请稍候自动刷新' : '推荐读取失败，可重新识别后重试'])
  })
  it('locks duplicate confirmations, exposes the IPC message and permits a retry after failure', async () => {
    let reject!: (error: Error) => void
    mocks.confirm.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    const session = mountSession()
    const pending = session.handleConfirmMayhemMode()
    await session.handleConfirmMayhemMode()
    expect(mocks.confirm).toHaveBeenCalledOnce()
    reject(new Error("Error invoking remote method 'game:confirm-mayhem-mode': Error: 选人会话已结束"))
    await pending
    expect(setStateCalls()).toContainEqual(['选人会话已结束'])
    await session.handleConfirmMayhemMode()
    expect(mocks.confirm).toHaveBeenCalledTimes(2)
  })
  it('ignores a failed recommendation after cleanup and releases all three IPC subscriptions', async () => {
    let reject!: (error: Error) => void
    mocks.advice.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    mountSession()
    for (const dispose of cleanup.splice(0)) dispose()
    reject(new Error('late failure'))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(3)
    expect(setStateCalls()).not.toContainEqual(['选人推荐读取失败，请稍候自动刷新'])
  })
  it('does not schedule error timers or update state when confirmation fails after unmount', async () => {
    let reject!: (error: Error) => void
    mocks.confirm.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    const session = mountSession()
    const pending = session.handleConfirmMayhemMode()
    for (const dispose of cleanup.splice(0)) dispose()
    const callCount = setStateCalls().length
    reject(new Error('late confirmation failure'))
    await pending
    expect(setStateCalls()).toHaveLength(callCount)
    expect(vi.getTimerCount()).toBe(0)
  })
})


describe('native HUD calibration defaults and development-only hooks', () => {
  it('starts at the real ultra-wide screen size and native resolution', () => {
    Object.assign(window, { innerWidth: 3440, innerHeight: 1440 })
    const session = mountSession()
    expect(session.simPresetId).toBe('native')
    expect(session.hostSize).toEqual({ w: 3440, h: 1440 })
  })
  it.each([true, false])('exposes the preset debug hook only for DEV=%s', development => {
    vi.stubEnv('DEV', development)
    mountSession()
    const debugWindow = window as Window & { __setHexSimPreset?: (id: string) => void }
    expect(typeof debugWindow.__setHexSimPreset).toBe(development ? 'function' : 'undefined')
    if (development) {
      debugWindow.__setHexSimPreset?.('native')
      expect(setStateCalls()).toContainEqual(['native'])
    }
    for (const dispose of cleanup.splice(0)) dispose()
    expect(debugWindow.__setHexSimPreset).toBeUndefined()
  })
})
