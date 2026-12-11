import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { win32 } from 'node:path'

const mocks = vi.hoisted(() => ({ info: vi.fn(), exists: vi.fn(), read: vi.fn(), exec: vi.fn() }))
vi.mock('../src/main/game/windowTracker', () => ({ findLeagueClientUxProcessInfo: mocks.info }))
vi.mock('node:fs', () => ({ existsSync: mocks.exists }))
vi.mock('node:fs/promises', () => ({ readFile: mocks.read }))
vi.mock('node:child_process', () => ({ execFile: mocks.exec }))
import { detectLcuCredentials, getLockfileCandidates } from '../src/main/game/lcuCredentials'

beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks()
  mocks.info.mockReturnValue(null)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const folders = ['WeGameApps', win32.join('Program Files', 'WeGameApps'),
  win32.join('Program Files (x86)', 'WeGameApps'), '']
const candidates = ['C', 'D', 'E', 'F', 'G', 'H'].flatMap(drive => folders.map(folder =>
  win32.join(`${drive}:\\`, folder, '英雄联盟', 'LeagueClient', 'lockfile')))

it.each(candidates)('reads the Windows fallback %s without spawning a process', async path => {
  await detectLcuCredentials() // Clear the PID cache between fixtures.
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation(candidate => candidate === path)
  mocks.read.mockResolvedValue('LeagueClient:123:2999:test-fixture-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'test-fixture-token' })
  expect(mocks.read).toHaveBeenCalledWith(path, 'utf-8')
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('enumerates C..H and keeps executable ancestors and LOCALAPPDATA before deduplicated fallbacks', () => {
  const install = win32.join('F:\\', 'WeGameApps', '英雄联盟', 'LeagueClient')
  const local = win32.join('C:\\', 'Users', 'fixture', 'AppData', 'Local')
  vi.stubEnv('LOCALAPPDATA', local)
  const actual = getLockfileCandidates(win32.join(install, 'LeagueClientUx.exe'))
  expect(actual[0]).toBe(win32.join(install, 'lockfile'))
  expect(actual).toContain(win32.join(win32.dirname(install), 'lockfile'))
  expect(actual).toContain(win32.join(local, 'Riot Games', 'League of Legends', 'lockfile'))
  expect(actual).toContain(win32.join(local, 'Riot Games', 'Riot Client', 'lockfile'))
  expect(actual).toEqual(expect.arrayContaining(candidates))
  expect(actual.every(path => win32.isAbsolute(path) && win32.normalize(path) === path)).toBe(true)
  expect(new Set(actual).size).toBe(actual.length)
  vi.stubEnv('LOCALAPPDATA', '')
  expect(getLockfileCandidates('')).toEqual(candidates)
})
