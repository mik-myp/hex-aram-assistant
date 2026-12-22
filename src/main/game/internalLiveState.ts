import type { GameLiveState } from '@shared/types'
import { runtime } from '../state/runtimeStore'

export function internalLiveState(): GameLiveState {
  const live = runtime.latestLive
  if (!live?.inGame || runtime.simulatorActive) return runtime.gameState
  return {
    ...runtime.gameState,
    currentGold: live.currentGold,
    currentLevel: live.currentLevel,
    currentItemIds: live.currentItemIds,
    liveStats: live.liveStats,
    enemyPlayers: live.enemyPlayers,
    allyPlayers: live.allyPlayers,
    lastKillerHeroId: live.lastKillerHeroId,
    isDead: live.isDead,
    isMelee: live.isMelee
  }
}
