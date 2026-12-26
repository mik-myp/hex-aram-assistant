import type { AppUpdateState, GameLiveState } from './types'

export function isStableReleaseVersion(version: string | null | undefined): version is string {
  return typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version.trim())
}

export function shouldOpenStartupUpdatePrompt(params: {
  updateState: AppUpdateState | null
  connectionMode: GameLiveState['connectionMode']
  firstRunTourActive: boolean
  commandOpen: boolean
  ignoredUpdateVersion?: string | null
  sessionDismissedVersion: string | null
}): boolean {
  const {
    updateState,
    connectionMode,
    firstRunTourActive,
    commandOpen,
    ignoredUpdateVersion,
    sessionDismissedVersion
  } = params
  if (!updateState || !updateState.hasUpdate) return false
  if (!isStableReleaseVersion(updateState.latestVersion)) return false
  if (firstRunTourActive || commandOpen) return false
  if (connectionMode === 'live-in-game' || connectionMode === 'lcu-champ-select') return false
  if (
    updateState.phase !== 'available' &&
    updateState.phase !== 'downloading' &&
    updateState.phase !== 'downloaded' &&
    updateState.phase !== 'error'
  ) {
    return false
  }
  if (ignoredUpdateVersion && ignoredUpdateVersion === updateState.latestVersion) return false
  if (sessionDismissedVersion && sessionDismissedVersion === updateState.latestVersion) return false
  return true
}
