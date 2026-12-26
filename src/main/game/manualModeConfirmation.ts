import type { GameLiveState, GameModeSupport } from '@shared/types'
import { unknownGameMode } from '@shared/gameMode'
import { broadcastGameState, runtime } from '../state/runtimeStore'
import type { LiveMatchSnapshot } from './liveWatcher'
import type { LcuChampSelectSnapshot } from './lcuWatcher'
import { observeMidGameProgress } from './midGameRecovery'
import { prewarmWindowsNativeOcr } from '../ocr/ocrEngineRouter'
import { syncHudBoundsToLeagueWindow, toggleSpatialHud } from '../window/windowManager'

export function liveMatchSignature(live: LiveMatchSnapshot): string {
  return [
    live.myHeroId,
    [...live.allyHeroIds, ...live.enemyHeroIds].sort().join(','),
    live.modeSupport?.gameId ?? ''
  ].join('|')
}
export function resolveManualMode(live: LiveMatchSnapshot, mode: GameModeSupport): GameModeSupport {
  if (mode.status === 'unknown' && runtime.manualModeSignature === liveMatchSignature(live))
    return {
      ...mode,
      status: 'supported',
      manualConfirmed: true,
      reason: '手动确认模式（仅本局有效）；活动规则未核验'
    }
  return mode
}
export function champSelectSignature(lcu: LcuChampSelectSnapshot): string {
  const id = lcu.gameId ?? lcu.modeSupport?.gameId
  return id
    ? `champ:id:${id}`
    : `champ:roster:${lcu.myHeroId ?? ''}|${[...lcu.allyHeroIds].sort().join(',')}`
}
export function resolveManualChampSelectMode(
  lcu: LcuChampSelectSnapshot,
  mode: GameModeSupport
): GameModeSupport {
  if (
    !lcu.inChampSelect ||
    runtime.simulatorActive ||
    runtime.latestLive?.inGame ||
    mode.status !== 'unknown' ||
    runtime.manualChampModeSignature !== champSelectSignature(lcu)
  ) {
    runtime.manualChampModeSignature = ''
    return mode
  }
  return {
    ...mode,
    status: 'supported',
    manualConfirmed: true,
    reason: '手动确认海克斯模式（仅本次选人有效）；活动规则未核验'
  }
}
export function confirmCurrentMayhemMode(): GameLiveState {
  const live = runtime.latestLive
  const lcu = runtime.latestLcu
  if (
    !live?.inGame &&
    lcu?.inChampSelect &&
    !runtime.simulatorActive &&
    (lcu.modeSupport?.status ?? 'unknown') === 'unknown'
  ) {
    runtime.manualChampModeSignature = champSelectSignature(lcu)
    runtime.gameState = {
      ...runtime.gameState,
      connectionMode: 'lcu-champ-select',
      modeSupport: resolveManualChampSelectMode(lcu, lcu.modeSupport ?? unknownGameMode())
    }
    toggleSpatialHud(true, false)
    syncHudBoundsToLeagueWindow(true)
    broadcastGameState()
    return runtime.gameState
  }
  const isCustomKiwiLive =
    live?.liveGameMode === 'KIWI' &&
    live?.liveMapNumber === 12 &&
    (live?.playerCount ?? 0) >= 1 &&
    (live?.playerCount ?? 0) <= 10
  if (
    !live?.inGame ||
    !live.myHeroId ||
    (!isCustomKiwiLive &&
      (live.playerCount !== 10 || live.allyHeroIds.length + live.enemyHeroIds.length < 6)) ||
    live.modeSupport?.status !== 'unknown' ||
    runtime.simulatorActive
  ) {
    throw new Error('仅可在选人或实时对局模式未知时确认本局模式')
  }
  runtime.manualModeSignature = liveMatchSignature(live)
  runtime.gameState = {
    ...runtime.gameState,
    modeSupport: resolveManualMode(live, live.modeSupport)
  }
  runtime.midGameRecovery = observeMidGameProgress(runtime.midGameRecovery, {
    now: Date.now(),
    level: live.currentLevel,
    currentItemIds: live.currentItemIds
  })
  toggleSpatialHud(true, false)
  syncHudBoundsToLeagueWindow(true)
  prewarmWindowsNativeOcr()
  broadcastGameState()
  return runtime.gameState
}
