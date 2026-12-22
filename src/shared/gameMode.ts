import type { GameLiveState } from './types'

export interface GameModeSupport {
  status: 'supported' | 'unsupported' | 'unknown'
  queueId: number | null
  gameId: string | null
  /** A queue identifies Mayhem, not its rotating augment rules or a matching dataset. */
  ruleset: 'unverified'
  manualConfirmed?: boolean
  reason: string
}

export function unknownGameMode(reason = '模式尚未核验，已暂停局内识屏与推荐'): GameModeSupport {
  return { status: 'unknown', queueId: null, gameId: null, ruleset: 'unverified', reason }
}

export function modeRestriction(state: GameLiveState): string | null {
  if (state.connectionMode !== 'live-in-game' && state.connectionMode !== 'lcu-champ-select')
    return null
  return state.modeSupport?.status === 'supported'
    ? null
    : state.modeSupport?.reason || unknownGameMode().reason
}
