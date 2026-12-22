import { detectLcuCredentials, lcuReadOnlyGet, type LcuCredentials } from './lcuWatcher'
import { parseGameflowMode, type GameflowModeEvidence } from './gameflowMode'

/** An uncached read of the current session, not a remembered queue from champion select. */
export async function readGameflowMode(
  creds?: LcuCredentials
): Promise<GameflowModeEvidence | null> {
  const credentials = creds || (await detectLcuCredentials())
  if (!credentials) return null
  const value = await lcuReadOnlyGet<unknown>(credentials, '/lol-gameflow/v1/session')
  return parseGameflowMode(value)
}
