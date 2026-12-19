import { modeRestriction } from '@shared/gameMode'
import type { GameLiveState } from '@shared/types'
import { recomputeRealGameState } from './visionLoop'
import { syncHudBoundsToLeagueWindow, toggleSpatialHud } from '../window/windowManager'
import { broadcastGameState, runtime } from '../state/runtimeStore'

let refreshPromise: Promise<GameLiveState> | null = null

function assertRecoveryAllowed(): void {
  if (runtime.simulatorActive || runtime.gameState.connectionMode === 'simulator' ||
      runtime.gameState.connectionMode === 'live-in-game') {
    throw new Error('当前不在真实选人阶段，无法刷新选人 HUD')
  }
  if (!runtime.lcuWatcher) throw new Error('选人监听不可用，请重启助手后重试')
}

export function refreshChampSelectHud(): Promise<GameLiveState> {
  if (refreshPromise) return refreshPromise
  refreshPromise = (async () => {
    assertRecoveryAllowed()
    const refreshed = await runtime.lcuWatcher!.refresh()
    runtime.latestLcu = refreshed
    recomputeRealGameState()
    const state = runtime.gameState
    if (state.connectionMode !== 'lcu-champ-select' || !runtime.latestLcu?.inChampSelect) {
      throw new Error('选人状态已结束，请等待下一局状态同步')
    }
    if (state.modeSupport?.status === 'unsupported') {
      throw new Error(modeRestriction(state) ?? '当前模式不支持海克斯推荐，已暂停局内识屏与推荐')
    }
    runtime.manualChampSelectHudReveal = true
    toggleSpatialHud(true, true)
    syncHudBoundsToLeagueWindow(true, true)
    broadcastGameState({ forceHud: true })
    return state
  })().finally(() => {
    refreshPromise = null
  })
  return refreshPromise
}
