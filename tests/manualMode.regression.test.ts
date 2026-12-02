import { describe, it, expect, vi } from 'vitest'
import { makeGameState } from './helpers/regressionFixtures'
import type { LiveMatchSnapshot } from '../src/main/game/liveWatcher'
import { unknownGameMode } from '../src/shared/gameMode'
import { createMidGameRecoveryState } from '../src/main/game/midGameRecovery'
const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  prewarm: vi.fn(), toggleHud: vi.fn(), syncBounds: vi.fn()
}))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime, broadcastGameState: vi.fn() }))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({ prewarmWindowsNativeOcr: mocks.prewarm }))
vi.mock('../src/main/window/windowManager', () => ({
  syncHudBoundsToLeagueWindow: mocks.syncBounds, toggleSpatialHud: mocks.toggleHud
}))
import { confirmCurrentMayhemMode, resolveManualMode } from '../src/main/game/manualModeConfirmation'

describe('temporary human mode confirmation', () => {
  it('binds manual permission to the current roster and rejects an explicit unsupported queue', () => {
    const live: LiveMatchSnapshot = { inGame: true, playerCount: 10, modeSupport: unknownGameMode(), myHeroId: '22',
      allyHeroIds: ['22', '1', '2', '3', '4'], enemyHeroIds: ['5', '6', '7', '8', '9'],
      enemyPlayers: [], currentItemIds: [], currentLevel: 7, currentGold: 1000, isDead: false,
      isAugmentMilestone: true, myKills: 0, myDeaths: 0, myAssists: 0, gameTimeSec: 100, matchResult: 'unknown' }
    Object.assign(mocks.runtime, { latestLive: live, gameState: makeGameState(),
      midGameRecovery: createMidGameRecoveryState(), simulatorActive: false, manualModeSignature: '' })
    expect(confirmCurrentMayhemMode().modeSupport?.manualConfirmed).toBe(true)
    expect(mocks.runtime.midGameRecovery.bootstrapUntil).toBeGreaterThan(Date.now() + 89_000)
    expect(mocks.toggleHud).toHaveBeenCalledWith(true, false)
    expect(mocks.syncBounds).toHaveBeenCalledWith(true)
    expect(mocks.prewarm).toHaveBeenCalledOnce()
    expect(resolveManualMode({ ...live, myHeroId: '33' }, unknownGameMode()).status).toBe('unknown')
    live.modeSupport = { ...unknownGameMode(), status: 'unsupported', queueId: 450 }
    expect(() => confirmCurrentMayhemMode()).toThrow('模式未知')
    expect(resolveManualMode(live, live.modeSupport).status).toBe('unsupported')
    mocks.runtime.manualModeSignature = ''
    expect(resolveManualMode(live, unknownGameMode()).status).toBe('unknown')
  })

  it('accepts at least six known heroes when the Live API reports the full player count', () => {
    const live: LiveMatchSnapshot = { inGame: true, playerCount: 10, modeSupport: unknownGameMode(), myHeroId: '22',
      allyHeroIds: ['22', '1', '2'], enemyHeroIds: ['5', '6', '7'], enemyPlayers: [], currentItemIds: [],
      currentLevel: 11, currentGold: 900, isDead: false, isAugmentMilestone: true,
      myKills: 0, myDeaths: 0, myAssists: 0, gameTimeSec: 500, matchResult: 'unknown' }
    Object.assign(mocks.runtime, { latestLive: live, gameState: makeGameState(),
      midGameRecovery: createMidGameRecoveryState(), simulatorActive: false, manualModeSignature: '' })
    expect(confirmCurrentMayhemMode().modeSupport?.manualConfirmed).toBe(true)
    live.playerCount = 9
    expect(() => confirmCurrentMayhemMode()).toThrow('模式未知')
  })
})
