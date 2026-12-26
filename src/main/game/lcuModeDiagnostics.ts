import { logDiag } from '../logger/diagLogger'
import type { parseGameflowMode, parseLobbyMode } from './gameflowMode'

export function logUnknownChampSelectMode(
  flow: ReturnType<typeof parseGameflowMode>,
  lobby: ReturnType<typeof parseLobbyMode>,
  selectionGameId: unknown,
  lastLoggedAt: number
): number {
  const now = Date.now()
  if (now - lastLoggedAt < 15_000) return lastLoggedAt
  const selectionId =
    typeof selectionGameId === 'number' &&
    Number.isSafeInteger(selectionGameId) &&
    selectionGameId > 0
      ? String(selectionGameId)
      : typeof selectionGameId === 'string' && /^[1-9]\d{0,19}$/.test(selectionGameId)
        ? selectionGameId
        : null
  const flowSession =
    flow?.gameId && selectionId
      ? flow.gameId === selectionId
        ? 'match'
        : 'mismatch'
      : 'missing-id'
  const flowWhy = flow
    ? `flowPhase=${flow.phase},flowQueue=${flow.queueId},flowCustom=${flow.customGame},flowMode=${flow.gameMode ?? 'none'},flowSession=${flowSession}`
    : 'flow=null'
  const lobbyWhy = lobby
    ? `lobbyQueue=${lobby.queueId},lobbyCustom=${lobby.customGame},lobbyMode=${lobby.gameMode ?? 'none'}`
    : 'lobby=null'
  logDiag('LCU', `ChampSelect mode=unknown (${flowWhy},${lobbyWhy})`)
  return now
}
