import { beforeEach, describe, it, expect, vi } from 'vitest'
import { makeGameState } from './helpers/regressionFixtures'
import type { LiveMatchSnapshot } from '../src/main/game/liveWatcher'
import type { LcuChampSelectSnapshot } from '../src/main/game/lcuWatcher'
import { unknownGameMode } from '../src/shared/gameMode'
import { createMidGameRecoveryState } from '../src/main/game/midGameRecovery'
const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  prewarm: vi.fn(),
  toggleHud: vi.fn(),
  syncBounds: vi.fn(),
  broadcast: vi.fn()
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({ prewarmWindowsNativeOcr: mocks.prewarm }))
vi.mock('../src/main/window/windowManager', () => ({
  syncHudBoundsToLeagueWindow: mocks.syncBounds,
  toggleSpatialHud: mocks.toggleHud
}))
import {
  champSelectSignature,
  confirmCurrentMayhemMode,
  resolveManualChampSelectMode,
  resolveManualMode
} from '../src/main/game/manualModeConfirmation'

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks.runtime, {
    latestLive: null,
    latestLcu: null,
    simulatorActive: false,
    manualModeSignature: '',
    manualChampModeSignature: '',
    gameState: makeGameState()
  })
})

const champ = (overrides: Partial<LcuChampSelectSnapshot> = {}): LcuChampSelectSnapshot => ({
  inChampSelect: true,
  gameId: '123',
  myHeroId: '22',
  allyHeroIds: ['22', '99'],
  benchHeroIds: [],
  modeSupport: unknownGameMode(),
  ...overrides
})

describe('temporary human mode confirmation', () => {
  it.each([2, 7])(
    'binds manual permission to the current roster without starting a hot window at level %i',
    (level) => {
      const live: LiveMatchSnapshot = {
        inGame: true,
        playerCount: 10,
        modeSupport: unknownGameMode(),
        myHeroId: '22',
        allyHeroIds: ['22', '1', '2', '3', '4'],
        enemyHeroIds: ['5', '6', '7', '8', '9'],
        enemyPlayers: [],
        currentItemIds: [],
        currentLevel: level,
        currentGold: 1000,
        isDead: false,
        isAugmentMilestone: level === 7,
        gameTimeSec: 100
      }
      Object.assign(mocks.runtime, {
        latestLive: live,
        gameState: makeGameState(),
        midGameRecovery: createMidGameRecoveryState(),
        simulatorActive: false,
        manualModeSignature: ''
      })
      expect(confirmCurrentMayhemMode().modeSupport?.manualConfirmed).toBe(true)
      expect(mocks.runtime.midGameRecovery).toMatchObject({
        bootstrapUntil: 0,
        progressHotUntil: 0
      })
      expect(mocks.toggleHud).toHaveBeenCalledWith(true, false)
      expect(mocks.syncBounds).toHaveBeenCalledWith(true)
      expect(mocks.prewarm).toHaveBeenCalledOnce()
      expect(resolveManualMode({ ...live, myHeroId: '33' }, unknownGameMode()).status).toBe(
        'unknown'
      )
      live.modeSupport = { ...unknownGameMode(), status: 'unsupported', queueId: 450 }
      expect(() => confirmCurrentMayhemMode()).toThrow('模式未知')
      expect(resolveManualMode(live, live.modeSupport).status).toBe('unsupported')
      mocks.runtime.manualModeSignature = ''
      expect(resolveManualMode(live, unknownGameMode()).status).toBe('unknown')
    }
  )

  it('accepts at least six known heroes when the Live API reports the full player count', () => {
    const live: LiveMatchSnapshot = {
      inGame: true,
      playerCount: 10,
      modeSupport: unknownGameMode(),
      myHeroId: '22',
      allyHeroIds: ['22', '1', '2'],
      enemyHeroIds: ['5', '6', '7'],
      enemyPlayers: [],
      currentItemIds: [],
      currentLevel: 11,
      currentGold: 900,
      isDead: false,
      isAugmentMilestone: true,
      gameTimeSec: 500
    }
    Object.assign(mocks.runtime, {
      latestLive: live,
      gameState: makeGameState(),
      midGameRecovery: createMidGameRecoveryState(),
      simulatorActive: false,
      manualModeSignature: ''
    })
    expect(confirmCurrentMayhemMode().modeSupport?.manualConfirmed).toBe(true)
    live.playerCount = 9
    expect(() => confirmCurrentMayhemMode()).toThrow('模式未知')

    // Custom KIWI rooms on Howling Abyss (<10 players, e.g. 1v1/2v2) allow manual confirmation when LCU is absent
    live.playerCount = 2
    live.allyHeroIds = ['22']
    live.enemyHeroIds = ['54']
    live.liveGameMode = 'KIWI'
    live.liveMapNumber = 12
    expect(confirmCurrentMayhemMode().modeSupport?.manualConfirmed).toBe(true)
  })
})

describe('temporary champ-select confirmation', () => {
  it.each([unknownGameMode(), undefined])(
    'confirms an unknown selection, opens the HUD and never prewarms OCR (%s)',
    (modeSupport) => {
      const lcu = champ({ modeSupport })
      mocks.runtime.latestLcu = lcu
      expect(confirmCurrentMayhemMode()).toMatchObject({
        connectionMode: 'lcu-champ-select',
        modeSupport: { status: 'supported', manualConfirmed: true }
      })
      expect(mocks.runtime.manualChampModeSignature).toBe(champSelectSignature(lcu))
      expect(mocks.runtime.manualModeSignature).toBe('')
      expect(mocks.toggleHud).toHaveBeenCalledWith(true, false)
      expect(mocks.syncBounds).toHaveBeenCalledWith(true)
      expect(mocks.broadcast).toHaveBeenCalledOnce()
      expect(mocks.prewarm).not.toHaveBeenCalled()
    }
  )
  it.each(['supported', 'unsupported'] as const)(
    'never manually overrides verified %s evidence',
    (status) => {
      const lcu = champ({ modeSupport: { ...unknownGameMode(), status, queueId: 450 } })
      mocks.runtime.latestLcu = lcu
      mocks.runtime.manualChampModeSignature = champSelectSignature(lcu)
      expect(() => confirmCurrentMayhemMode()).toThrow('模式未知')
      expect(resolveManualChampSelectMode(lcu, lcu.modeSupport!)).toBe(lcu.modeSupport)
      expect(mocks.runtime.manualChampModeSignature).toBe('')
      expect(mocks.toggleHud).not.toHaveBeenCalled()
    }
  )
  it('keeps permission through hero swaps with the same game ID, but invalidates it on a new ID', () => {
    const lcu = champ()
    mocks.runtime.latestLcu = lcu
    confirmCurrentMayhemMode()
    expect(
      resolveManualChampSelectMode(champ({ myHeroId: '99' }), unknownGameMode()).manualConfirmed
    ).toBe(true)
    expect(resolveManualChampSelectMode(champ({ gameId: '124' }), unknownGameMode()).status).toBe(
      'unknown'
    )
    expect(mocks.runtime.manualChampModeSignature).toBe('')
    expect(resolveManualChampSelectMode(lcu, unknownGameMode()).status).toBe('unknown')
  })
  it('uses a sorted roster only without an ID and invalidates permission when that roster changes', () => {
    const lcu = champ({ gameId: null })
    mocks.runtime.latestLcu = lcu
    confirmCurrentMayhemMode()
    expect(
      resolveManualChampSelectMode({ ...lcu, allyHeroIds: ['99', '22'] }, unknownGameMode())
        .manualConfirmed
    ).toBe(true)
    expect(resolveManualChampSelectMode({ ...lcu, myHeroId: '12' }, unknownGameMode()).status).toBe(
      'unknown'
    )
    expect(
      champSelectSignature(
        champ({ gameId: null, modeSupport: { ...unknownGameMode(), gameId: '456' } })
      )
    ).toBe('champ:id:456')
  })
  it('rejects simulation and invalidates permission when selection ends', () => {
    const lcu = champ()
    mocks.runtime.latestLcu = lcu
    mocks.runtime.simulatorActive = true
    expect(() => confirmCurrentMayhemMode()).toThrow('模式未知')
    mocks.runtime.simulatorActive = false
    confirmCurrentMayhemMode()
    expect(
      resolveManualChampSelectMode({ ...lcu, inChampSelect: false }, unknownGameMode()).status
    ).toBe('unknown')
    expect(mocks.runtime.manualChampModeSignature).toBe('')
  })
})
