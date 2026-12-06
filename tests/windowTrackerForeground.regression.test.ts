import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const native = vi.hoisted(() => ({ get: vi.fn(), exe: vi.fn() }))
vi.mock('../src/main/game/win32Native', () => ({ getWin32: native.get,
  hwndAddr: (value: unknown) => typeof value === 'bigint' ? value : 0n, queryExePathByPid: native.exe,
  PROCESS_QUERY_INFORMATION: 1, PROCESS_QUERY_LIMITED_INFORMATION: 2, TOKEN_ELEVATION_CLASS: 3, TOKEN_QUERY: 4 }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
import { getActiveLeagueWindow } from '../src/main/game/windowTracker'
const api = { FindWindowW: vi.fn(), IsWindowVisible: vi.fn(), IsIconic: vi.fn(), GetClientRect: vi.fn(),
  ClientToScreen: vi.fn(), GetForegroundWindow: vi.fn(), GetWindowThreadProcessId: vi.fn() }
beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  native.get.mockReturnValue(api)
  native.exe.mockReturnValue('C:\\Windows\\explorer.exe')
  api.FindWindowW.mockImplementation((name: string) => name === 'RiotWindowClass' ? 11n : 0n)
  api.IsWindowVisible.mockReturnValue(1); api.IsIconic.mockReturnValue(0)
  api.GetClientRect.mockImplementation((_h, rect) => { Object.assign(rect, { right: 1920, bottom: 1080 }); return 1 })
  api.ClientToScreen.mockReturnValue(1)
  api.GetForegroundWindow.mockReturnValue(22n)
  api.GetWindowThreadProcessId.mockImplementation((_h, pid) => { pid[0] = 23456; return 1 })
})
afterEach(() => vi.restoreAllMocks())
describe('Win32 transient foreground tolerance', () => {
  it.each(['textinputhost.exe', 'ctfmon.exe', 'shellexperiencehost.exe', 'searchhost.exe',
    'leagueclientuxrender.exe', 'riotclientux.exe', 'riotclientuxrender.exe'])
  ('retains visible League foreground under %s', exe => {
    native.exe.mockReturnValue(`C:\\Windows\\${exe}`)
    expect(getActiveLeagueWindow()?.isForeground).toBe(true)
  })
  it('tolerates a zero foreground HWND but treats ordinary applications as unfocused', () => {
    api.GetForegroundWindow.mockReturnValue(0n)
    expect(getActiveLeagueWindow()?.isForeground).toBe(true)
    api.GetForegroundWindow.mockReturnValue(22n)
    expect(getActiveLeagueWindow()?.isForeground).toBe(false)
  })
  it.each(['hidden', 'minimized'])('never retains a %s League window', state => {
    api.GetForegroundWindow.mockReturnValue(0n)
    if (state === 'hidden') api.IsWindowVisible.mockReturnValue(0)
    else api.IsIconic.mockReturnValue(1)
    expect(getActiveLeagueWindow()).toBeNull()
  })
})
