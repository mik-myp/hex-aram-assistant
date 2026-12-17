export interface DiagnosticReportNetworkState {
  quitting: boolean
  champSelect: boolean
  inGame: boolean
  gameWindowActive: boolean
  platform: string
}

export function isDiagnosticReportNetworkBlocked(state: DiagnosticReportNetworkState): boolean {
  return state.quitting || state.champSelect || state.inGame ||
    state.platform === 'win32' && state.gameWindowActive
}
