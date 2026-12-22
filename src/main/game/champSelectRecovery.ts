import { modeRestriction } from '@shared/gameMode'
import type { GameLiveState } from '@shared/types'
import { recomputeRealGameState } from './visionLoop'
import { syncHudBoundsToLeagueWindow, toggleSpatialHud } from '../window/windowManager'
import { broadcastGameState, runtime } from '../state/runtimeStore'
import { logDiag } from '../logger/diagLogger'

let refreshPromise: Promise<GameLiveState> | null = null

function assertRecoveryAllowed(): void {
  if (
    runtime.simulatorActive ||
    runtime.gameState.connectionMode === 'simulator' ||
    runtime.gameState.connectionMode === 'live-in-game'
  ) {
    throw new Error('当前不在真实选人阶段，无法刷新选人 HUD')
  }
  if (!runtime.lcuWatcher) throw new Error('选人监听不可用，请重启助手后重试')
}

export function refreshChampSelectHud(): Promise<GameLiveState> {
  if (refreshPromise) return refreshPromise
  let refreshStage = 'validation'
  refreshPromise = (async () => {
    assertRecoveryAllowed()
    refreshStage = 'lcu-read'
    const refreshed = await runtime.lcuWatcher!.refresh()
    refreshStage = 'state-check'
    runtime.latestLcu = refreshed
    recomputeRealGameState()
    const state = runtime.gameState
    if (state.connectionMode !== 'lcu-champ-select' || !runtime.latestLcu?.inChampSelect) {
      throw new Error('选人状态已结束，请等待下一局状态同步')
    }
    refreshStage = 'mode-check'
    if (state.modeSupport?.status === 'unsupported') {
      throw new Error(modeRestriction(state) ?? '当前模式不支持海克斯推荐，已暂停局内识屏与推荐')
    }
    runtime.gameState = {
      ...state,
      champSelectRefreshRevision: (state.champSelectRefreshRevision ?? 0) + 1
    }
    refreshStage = 'hud-reveal'
    runtime.manualChampSelectHudReveal = true
    toggleSpatialHud(true, true)
    syncHudBoundsToLeagueWindow(true, true)
    broadcastGameState({ forceHud: true })
    logDiag(
      'HUD-CHAMP',
      `refresh result=success mode=${state.modeSupport?.status ?? 'unknown'} bench=${state.benchHeroIds.length} revision=${runtime.gameState.champSelectRefreshRevision}`
    )
    return runtime.gameState
  })()
    .catch((error: unknown) => {
      logDiag('HUD-CHAMP', `refresh result=failed stage=${refreshStage}`)
      throw error
    })
    .finally(() => {
      refreshPromise = null
    })
  return refreshPromise
}
