import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const native = vi.hoisted(() => ({ get: vi.fn(), exe: vi.fn(), processes: vi.fn() }))
vi.mock('../src/main/game/win32Native', () => ({
  getWin32: native.get,
  getWin32InitError: () => null,
  isWin32NativeUnavailable: () => false,
  hwndAddr: (value: unknown) => (typeof value === 'bigint' ? value : 0n),
  queryExePathByPid: native.exe,
  enumerateProcessEntries: native.processes,
  PROCESS_QUERY_INFORMATION: 1,
  PROCESS_QUERY_LIMITED_INFORMATION: 2,
  TOKEN_ELEVATION_CLASS: 3,
  TOKEN_QUERY: 4
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
import {
  getActiveLeagueWindow,
  findLeagueClientProcessInfos,
  findLeagueClientUxProcessInfo
} from '../src/main/game/windowTracker'
const api = {
  FindWindowW: vi.fn(),
  FindWindowExW: vi.fn(),
  IsWindowVisible: vi.fn(),
  IsIconic: vi.fn(),
  GetClientRect: vi.fn(),
  ClientToScreen: vi.fn(),
  GetForegroundWindow: vi.fn(),
  GetWindowThreadProcessId: vi.fn()
}
beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  native.get.mockReturnValue(api)
  native.exe.mockReturnValue('C:\\Windows\\explorer.exe')
  native.processes.mockReturnValue([])
  api.FindWindowW.mockImplementation((name: string) => (name === 'RiotWindowClass' ? 11n : 0n))
  api.FindWindowExW.mockReturnValue(0n)
  api.IsWindowVisible.mockReturnValue(1)
  api.IsIconic.mockReturnValue(0)
  api.GetClientRect.mockImplementation((_h, rect) => {
    Object.assign(rect, { right: 1920, bottom: 1080 })
    return 1
  })
  api.ClientToScreen.mockReturnValue(1)
  api.GetForegroundWindow.mockReturnValue(22n)
  api.GetWindowThreadProcessId.mockImplementation((_h, pid) => {
    pid[0] = 23456
    return 1
  })
})
afterEach(() => vi.restoreAllMocks())

it('discovers only real League client processes without an RCLIENT window', () => {
  native.processes.mockReturnValue([
    { pid: 501, exeName: 'LeagueClientUx.exe' },
    { pid: 502, exeName: 'LeagueClientUxRender.exe' },
    { pid: 503, exeName: 'RiotClientUx.exe' },
    { pid: 504, exeName: 'LeagueClient.exe' }
  ])
  native.exe.mockImplementation(
    (_api: unknown, pid: number) =>
      new Map<number, string>([
        [501, 'F:\\Games\\Private League\\LeagueClientUx.exe'],
        [502, 'F:\\Games\\Private League\\LeagueClientUxRender.exe'],
        [504, 'F:\\Games\\Private League\\LeagueClient.exe']
      ]).get(pid) ?? ''
  )

  const discovered = findLeagueClientProcessInfos()
  expect(native.processes).toHaveBeenCalledOnce()
  expect(native.exe).toHaveBeenCalledTimes(2)
  expect(discovered).toEqual([
    { pid: 501, exePath: 'F:\\Games\\Private League\\LeagueClientUx.exe' },
    { pid: 504, exePath: 'F:\\Games\\Private League\\LeagueClient.exe' }
  ])
})
describe('Win32 transient foreground tolerance', () => {
  it('enumerates past the hidden zero-size RCLIENT to the visible main window', () => {
    api.FindWindowW.mockReturnValue(0n)
    api.FindWindowExW.mockImplementation((_parent, previous) =>
      previous == null ? 31n : previous === 31n ? 32n : 0n
    )
    api.IsWindowVisible.mockImplementation((hwnd) => (hwnd === 32n ? 1 : 0))
    api.GetClientRect.mockImplementation((hwnd, rect) => {
      Object.assign(rect, { right: hwnd === 32n ? 1280 : 0, bottom: hwnd === 32n ? 720 : 0 })
      return 1
    })
    api.GetWindowThreadProcessId.mockImplementation((hwnd, pid) => {
      pid[0] = hwnd === 32n ? 200 : 100
      return 1
    })
    expect(getActiveLeagueWindow()).toMatchObject({
      kind: 'client',
      physicalBounds: { width: 1280, height: 720 }
    })
    expect(findLeagueClientUxProcessInfo()?.pid).toBe(200)
    api.IsWindowVisible.mockReturnValue(0)
    expect(findLeagueClientUxProcessInfo()?.pid).toBe(100)
  })
  it.each([
    'textinputhost.exe',
    'ctfmon.exe',
    'shellexperiencehost.exe',
    'searchhost.exe',
    'leagueclientuxrender.exe',
    'riotclientux.exe',
    'riotclientuxrender.exe'
  ])('retains visible League foreground under %s', (exe) => {
    native.exe.mockReturnValue(`C:\\Windows\\${exe}`)
    expect(getActiveLeagueWindow()?.isForeground).toBe(true)
  })
  it('tolerates a zero foreground HWND but treats ordinary applications as unfocused', () => {
    api.GetForegroundWindow.mockReturnValue(0n)
    expect(getActiveLeagueWindow()?.isForeground).toBe(true)
    api.GetForegroundWindow.mockReturnValue(22n)
    expect(getActiveLeagueWindow()?.isForeground).toBe(false)
  })
  it.each(['hidden', 'minimized'])('never retains a %s League window', (state) => {
    api.GetForegroundWindow.mockReturnValue(0n)
    if (state === 'hidden') api.IsWindowVisible.mockReturnValue(0)
    else api.IsIconic.mockReturnValue(1)
    expect(getActiveLeagueWindow()).toBeNull()
  })
})
