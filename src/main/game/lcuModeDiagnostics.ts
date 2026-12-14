import { logDiag } from '../logger/diagLogger'
import type { parseGameflowMode, parseLobbyMode } from './gameflowMode'

export function logUnknownChampSelectMode(
  flow: ReturnType<typeof parseGameflowMode>, lobby: ReturnType<typeof parseLobbyMode>, lastLoggedAt: number
): number {
  const now = Date.now()
  if (now - lastLoggedAt < 15_000) return lastLoggedAt
  const flowWhy = flow ? `flowPhase=${flow.phase},flowQueue=${flow.queueId},flowCustom=${flow.customGame}` : 'flow=null'
  const lobbyWhy = lobby ? `lobbyQueue=${lobby.queueId},lobbyCustom=${lobby.customGame}` : 'lobby=null'
  logDiag('LCU', `ChampSelect mode=unknown (${flowWhy},${lobbyWhy})`)
  return now
}
