import type { GameLiveState, GameModeSupport } from '@shared/types'
import { broadcastGameState, runtime } from '../state/runtimeStore'
import type { LiveMatchSnapshot } from './liveWatcher'
import { observeMidGameProgress } from './midGameRecovery'
import { prewarmWindowsNativeOcr } from '../ocr/ocrEngineRouter'
import { syncHudBoundsToLeagueWindow, toggleSpatialHud } from '../window/windowManager'

export function liveMatchSignature(live: LiveMatchSnapshot): string {
  return [live.myHeroId, [...live.allyHeroIds, ...live.enemyHeroIds].sort().join(','),
    live.modeSupport?.gameId ?? ''].join('|')
}
export function resolveManualMode(live: LiveMatchSnapshot, mode: GameModeSupport): GameModeSupport {
  if (mode.status === 'unknown' && runtime.manualModeSignature === liveMatchSignature(live)) return {
    ...mode, status: 'supported', manualConfirmed: true,
    reason: '手动确认模式（仅本局有效）；活动规则未核验'
  }
  return mode
}
export function confirmCurrentMayhemMode(): GameLiveState {
  const live = runtime.latestLive
  if (!live?.inGame || live.playerCount !== 10 || !live.myHeroId || live.allyHeroIds.length + live.enemyHeroIds.length < 6 ||
      live.modeSupport?.status !== 'unknown' || runtime.simulatorActive) {
    throw new Error('仅可在实时对局模式未知时确认本局模式')
  }
  runtime.manualModeSignature = liveMatchSignature(live)
  runtime.gameState = { ...runtime.gameState,
    modeSupport: resolveManualMode(live, live.modeSupport) }
  runtime.midGameRecovery = observeMidGameProgress(runtime.midGameRecovery, {
    now: Date.now(), level: live.currentLevel, gold: live.currentGold, enteredNewMatch: true
  })
  toggleSpatialHud(true, false)
  syncHudBoundsToLeagueWindow(true)
  prewarmWindowsNativeOcr()
  broadcastGameState()
  return runtime.gameState
}
