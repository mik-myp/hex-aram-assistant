export interface DiagnosticReportNetworkState {
  quitting: boolean
  champSelect: boolean
  inGame: boolean
  gameWindowActive: boolean
  platform: string
}

export interface AutomaticDiagnosticEligibilityState {
  enabled: boolean
  isPackaged: boolean
  platform: string
}

export function isDiagnosticReportNetworkBlocked(state: DiagnosticReportNetworkState): boolean {
  return (
    state.quitting ||
    state.champSelect ||
    state.inGame ||
    (state.platform === 'win32' && state.gameWindowActive)
  )
}

/**
 * Automatic background issue reporting is strictly restricted to packaged Windows builds
 * so unpackaged local dev runs (e.g. `pnpm dev` / macOS debug sessions) never file production issues.
 */
export function isAutomaticDiagnosticReportingEligible(
  state: AutomaticDiagnosticEligibilityState
): boolean {
  return state.enabled && state.isPackaged && state.platform === 'win32'
}
