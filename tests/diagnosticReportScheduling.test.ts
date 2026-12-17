import { describe, expect, it } from 'vitest'
import { isDiagnosticReportNetworkBlocked } from '../src/main/diagnostics/reportScheduling'

const safeState = { quitting: false, champSelect: false, inGame: false, gameWindowActive: false, platform: 'win32' }

describe('diagnostic report match scheduling', () => {
  it('permits reporting without an LCU connection or a game window', () => {
    expect(isDiagnosticReportNetworkBlocked(safeState)).toBe(false)
  })

  it.each([
    { ...safeState, quitting: true },
    { ...safeState, champSelect: true },
    { ...safeState, inGame: true },
    { ...safeState, gameWindowActive: true }
  ])('pauses reporting during a protected game state', state => {
    expect(isDiagnosticReportNetworkBlocked(state)).toBe(true)
  })

  it('does not apply the Windows game-window detector to other platforms', () => {
    expect(isDiagnosticReportNetworkBlocked({ ...safeState, gameWindowActive: true, platform: 'darwin' })).toBe(false)
  })
})
