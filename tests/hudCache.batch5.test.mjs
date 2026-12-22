import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { makeGameState } from './helpers/regressionFixtures'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'

const mocks = vi.hoisted(() => ({
  hooks: null,
  updated: null,
  release: vi.fn(),
  unsubscribe: vi.fn()
}))
vi.mock('react', async (original) => ({
  ...(await original()),
  useState: (initial) => mocks.hooks.useState(initial),
  useRef: (initial) => mocks.hooks.useRef(initial),
  useEffect: (effect, deps) => mocks.hooks.useEffect(effect, deps),
  useReducer: (reducer, initial) => {
    const [state, setState] = mocks.hooks.useState(initial)
    return [state, (action) => setState((previous) => reducer(previous, action))]
  },
  useCallback: (callback, deps) => {
    const ref = mocks.hooks.useRef({ callback, deps })
    if (deps.some((value, index) => !Object.is(value, ref.current.deps[index])))
      ref.current = { callback, deps }
    return ref.current.callback
  }
}))
vi.mock('../src/renderer/src/features/hud/useHudHitRegions', () => ({ useHudHitRegions: vi.fn() }))
vi.mock('../src/renderer/src/features/hud/useHudDrawerIdleTimer', () => ({
  useHudDrawerIdleTimer: vi.fn()
}))
import { useHudSession } from '../src/renderer/src/features/hud/useHudSession'

let initial, revision
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.hooks = new ReactHookHarness()
  revision = 1
  initial = makeGameState({
    connectionMode: 'live-in-game',
    lastUpdatedAt: revision,
    cardSlots: [{ slotIndex: 0, augmentId: '1048', xRatio: 0.5, yRatio: 0.2 }]
  })
  vi.stubGlobal('window', {
    innerWidth: 1920,
    innerHeight: 1080,
    hexbuddy: {
      getHudBootstrap: vi.fn(async () => ({
        heroes: {},
        augments: {},
        items: {},
        gameState: initial,
        prefs: DEFAULT_USER_PREFERENCES
      })),
      onGameStateUpdated: (callback) => {
        mocks.updated = callback
        return mocks.unsubscribe
      },
      onPrefsUpdated: () => mocks.unsubscribe,
      onCatalogUpdated: () => mocks.unsubscribe,
      setHudDrawerOpen: vi.fn(),
      releaseRendererCache: mocks.release
    }
  })
})
afterEach(() => {
  mocks.hooks.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const render = () => mocks.hooks.flush(useHudSession)
const update = async (state) => {
  mocks.updated({ ...state, lastUpdatedAt: ++revision })
  return render()
}

describe('Batch 5B HUD cache lifecycle', () => {
  it('retains decoded caches when cards disappear or live state continues changing', async () => {
    await render()
    await update({ ...initial, cardSlots: [] })
    await vi.advanceTimersByTimeAsync(1000)
    await update({ ...initial, cardSlots: [], currentGold: 2000 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.release).not.toHaveBeenCalled()
  })
  it.each(['lcu-champ-select', 'live-in-game'])(
    'clears caches once after leaving %s and survives same-mode updates',
    async (connectionMode) => {
      initial = { ...initial, connectionMode }
      await render()
      const nextMode = connectionMode === 'lcu-champ-select' ? 'live-in-game' : 'disconnected'
      await update({ ...initial, connectionMode: nextMode, cardSlots: [] })
      await vi.advanceTimersByTimeAsync(250)
      await update({ ...initial, connectionMode: nextMode, cardSlots: [], currentGold: 2000 })
      await vi.advanceTimersByTimeAsync(249)
      expect(mocks.release).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(mocks.release).toHaveBeenCalledOnce()
      mocks.hooks.unmount()
      expect(mocks.unsubscribe).toHaveBeenCalledTimes(3)
    }
  )
})
