import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, verifiedMayhemMode } from './helpers/regressionFixtures'
import { deferred } from './helpers/reactTreeUtils'
import { unknownGameMode } from '../src/shared/gameMode'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  refresh: vi.fn(),
  recompute: vi.fn(),
  toggle: vi.fn(),
  sync: vi.fn(),
  broadcast: vi.fn(),
  log: vi.fn()
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/game/visionLoop', () => ({ recomputeRealGameState: mocks.recompute }))
vi.mock('../src/main/window/windowManager', () => ({
  toggleSpatialHud: mocks.toggle,
  syncHudBoundsToLeagueWindow: mocks.sync
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
import { refreshChampSelectHud } from '../src/main/game/champSelectRecovery'

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(mocks.runtime, {
    simulatorActive: false,
    lcuWatcher: { refresh: mocks.refresh },
    latestLcu: { inChampSelect: true, modeSupport: verifiedMayhemMode() },
    gameState: makeGameState({
      connectionMode: 'lcu-champ-select',
      modeSupport: verifiedMayhemMode()
    })
  })
  mocks.refresh.mockResolvedValue({
    inChampSelect: true,
    gameId: '123',
    myHeroId: '22',
    allyHeroIds: ['22'],
    benchHeroIds: [],
    modeSupport: verifiedMayhemMode()
  })
})
afterEach(() => vi.restoreAllMocks())

describe('manual champion-select HUD recovery', () => {
  it('refreshes read-only state before revealing a manually hidden HUD', async () => {
    expect(await refreshChampSelectHud()).toBe(mocks.runtime.gameState)
    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(mocks.recompute.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.refresh.mock.invocationCallOrder[0]
    )
    expect(mocks.toggle).toHaveBeenCalledWith(true, true)
    expect(mocks.sync).toHaveBeenCalledWith(true, true)
    expect(mocks.broadcast).toHaveBeenCalledWith({ forceHud: true })
    expect(mocks.log).toHaveBeenCalledExactlyOnceWith(
      'HUD-CHAMP',
      'refresh result=success mode=supported bench=0 revision=1'
    )
  })

  it('invalidates recommendation requests even when the refreshed roster is unchanged', async () => {
    await refreshChampSelectHud()
    expect(mocks.runtime.gameState).toHaveProperty('champSelectRefreshRevision', 1)
    await refreshChampSelectHud()
    expect(mocks.runtime.gameState).toHaveProperty('champSelectRefreshRevision', 2)
  })

  it('recovers from a disconnected state only after the watcher supplies fresh selection evidence', async () => {
    const freshSelection = {
      inChampSelect: true,
      gameId: '123',
      myHeroId: '99',
      allyHeroIds: ['99'],
      benchHeroIds: []
    }
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'disconnected',
      modeSupport: undefined
    })
    mocks.runtime.latestLcu = null
    mocks.refresh.mockImplementation(async () => {
      mocks.runtime.latestLcu = { ...freshSelection, modeSupport: verifiedMayhemMode() }
      mocks.runtime.gameState = makeGameState({
        connectionMode: 'lcu-champ-select',
        modeSupport: verifiedMayhemMode(),
        myHeroId: '99'
      })
      return freshSelection
    })

    await expect(refreshChampSelectHud()).resolves.toMatchObject({ champSelectRefreshRevision: 1 })
    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(mocks.toggle).toHaveBeenCalledWith(true, true)
  })

  it('does not recover a disconnected state from a refresh without new selection evidence', async () => {
    mocks.runtime.gameState = makeGameState({
      connectionMode: 'disconnected',
      modeSupport: undefined
    })
    mocks.runtime.latestLcu = null

    await expect(refreshChampSelectHud()).rejects.toThrow('选人状态已结束')
    expect(mocks.toggle).not.toHaveBeenCalled()
  })

  it('coalesces repeated requests and waits for the fresh selection before showing', async () => {
    const request = deferred<void>()
    mocks.refresh.mockReturnValue(
      request.promise.then(() => ({
        inChampSelect: true,
        gameId: '123',
        myHeroId: '22',
        allyHeroIds: ['22'],
        benchHeroIds: [],
        modeSupport: verifiedMayhemMode()
      }))
    )
    const first = refreshChampSelectHud()
    const second = refreshChampSelectHud()
    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(mocks.toggle).not.toHaveBeenCalled()
    request.resolve()
    await Promise.all([first, second])
    expect(mocks.toggle).toHaveBeenCalledOnce()
  })

  it('shows only the confirmation shell for unknown modes without granting permission', async () => {
    mocks.runtime.gameState.modeSupport = unknownGameMode()
    const state = await refreshChampSelectHud()
    expect(state.modeSupport?.status).toBe('unknown')
    expect(state.modeSupport?.manualConfirmed).not.toBe(true)
    expect(mocks.toggle).toHaveBeenCalledWith(true, true)
  })

  it('refuses unsupported queues instead of revealing their recommendations', async () => {
    mocks.runtime.gameState.modeSupport = {
      ...unknownGameMode('不支持的队列'),
      status: 'unsupported',
      queueId: 450
    }
    await expect(refreshChampSelectHud()).rejects.toThrow('不支持的队列')
    expect(mocks.log).toHaveBeenCalledWith('HUD-CHAMP', 'refresh result=failed stage=mode-check')
    expect(mocks.toggle).not.toHaveBeenCalled()
  })

  it.each(['disconnected', 'live-in-game', 'simulator'] as const)(
    'rejects a session that becomes %s during refresh',
    async (connectionMode) => {
      mocks.recompute.mockImplementation(() => {
        mocks.runtime.gameState = makeGameState({ connectionMode })
        mocks.runtime.latestLcu = null
        mocks.runtime.simulatorActive = connectionMode === 'simulator'
      })
      await expect(refreshChampSelectHud()).rejects.toThrow('选人')
      expect(mocks.toggle).not.toHaveBeenCalled()
    }
  )

  it('reports failures and releases the request lock for a retry', async () => {
    mocks.refresh.mockRejectedValueOnce(new Error('读取选人状态失败'))
    await expect(refreshChampSelectHud()).rejects.toThrow('读取选人状态失败')
    expect(mocks.log).toHaveBeenCalledExactlyOnceWith(
      'HUD-CHAMP',
      'refresh result=failed stage=lcu-read'
    )
    await expect(refreshChampSelectHud()).resolves.toMatchObject({ champSelectRefreshRevision: 1 })
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
  })

  it('rejects unavailable watchers and calibration sessions', async () => {
    mocks.runtime.lcuWatcher = null
    await expect(refreshChampSelectHud()).rejects.toThrow('选人监听')
    mocks.runtime.simulatorActive = true
    await expect(refreshChampSelectHud()).rejects.toThrow('选人')
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(mocks.log).toHaveBeenCalledWith('HUD-CHAMP', 'refresh result=failed stage=validation')
  })
})
