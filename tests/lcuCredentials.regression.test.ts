import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { win32 } from 'node:path'

const mocks = vi.hoisted(() => ({ info: vi.fn(), exists: vi.fn(), read: vi.fn(), stat: vi.fn(), exec: vi.fn() }))
vi.mock('../src/main/game/windowTracker', () => ({ findLeagueClientUxProcessInfo: mocks.info }))
vi.mock('node:fs', () => ({ existsSync: mocks.exists }))
vi.mock('node:fs/promises', () => ({ readFile: mocks.read, stat: mocks.stat }))
vi.mock('node:child_process', () => ({ execFile: mocks.exec }))
import { detectLcuCredentials, getLockfileCandidates, invalidateLcuCredentials } from '../src/main/game/lcuCredentials'

beforeEach(async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks()
  mocks.info.mockReturnValue(null)
  mocks.stat.mockResolvedValue({ mtimeMs: 100 })
  await detectLcuCredentials()
  vi.clearAllMocks()
  mocks.info.mockReturnValue(null)
  mocks.stat.mockResolvedValue({ mtimeMs: 100 })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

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

it.each([true, false])('prefers the target PID, otherwise the newest valid Windows lockfile (match=%s)', async match => {
  const first = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  const second = win32.join('D:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation(path => path === first || path === second)
  mocks.read.mockImplementation(async path => path === first ? `LeagueClient:${match ? 123 : 111}:2999:first:https` : 'LeagueClient:222:3000:newer:https')
  mocks.stat.mockImplementation(async path => ({ mtimeMs: path === first ? 1 : 2 }))
  expect(await detectLcuCredentials()).toEqual(match ? { port: '2999', token: 'first' } : { port: '3000', token: 'newer' })
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('rejects invalidated credentials until the lockfile or client PID changes', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const stalePath = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  mocks.info.mockReturnValue({ pid: 456, exePath: '' })
  mocks.exists.mockImplementation(path => path === stalePath)
  mocks.read.mockResolvedValue('LeagueClient:111:2999:stale-token:https')

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'stale-token' })
  expect(mocks.exec).not.toHaveBeenCalled()

  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toBeNull()
  mocks.read.mockResolvedValue('LeagueClient:456:3000:fresh-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'fresh-token' })

  const reads = mocks.read.mock.calls.length
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'fresh-token' })
  expect(mocks.read).toHaveBeenCalledTimes(reads)
  invalidateLcuCredentials()
  mocks.info.mockReturnValue({ pid: 789, exePath: '' })
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'fresh-token' })
  expect(mocks.read.mock.calls.length).toBeGreaterThan(reads)
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('retries a transiently rejected lockfile after 12 seconds without subprocess access', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const lockfile = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  mocks.info.mockReturnValue({ pid: 456, exePath: '' })
  mocks.exists.mockImplementation(path => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:456:2999:startup-token:https')

  const credentials = { port: '2999', token: 'startup-token' }
  expect(await detectLcuCredentials()).toEqual(credentials)
  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toBeNull()

  await vi.advanceTimersByTimeAsync(11_999)
  expect(await detectLcuCredentials()).toBeNull()
  await vi.advanceTimersByTimeAsync(1)
  expect(await detectLcuCredentials()).toEqual(credentials)
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('tries remaining candidate lockfiles and immediately accepts refreshed credentials', async () => {
  const first = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  const second = win32.join('D:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  let firstContent = 'LeagueClient:789:2999:stale-1:https'
  mocks.info.mockReturnValue({ pid: 789, exePath: '' })
  mocks.exists.mockImplementation(path => path === first || path === second)
  mocks.read.mockImplementation(async path => path === first ? firstContent : 'LeagueClient:789:3001:alt-2:https')
  mocks.stat.mockImplementation(async path => ({ mtimeMs: path === first ? 200 : 100 }))

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'stale-1' })
  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toEqual({ port: '3001', token: 'alt-2' })
  expect(mocks.exec).not.toHaveBeenCalled()

  firstContent = 'LeagueClient:789:3002:fresh-3:https'
  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toEqual({ port: '3002', token: 'fresh-3' })
  expect(mocks.exec).not.toHaveBeenCalled()
})

it.each(['', 'LeagueClient:no-pid:2999:token:https', 'LeagueClient:123:0:token:https',
  'LeagueClient:123:65536:token:https', 'LeagueClient:123:2999::https'])(
  'ignores malformed lockfile contents %j without subprocess fallback', async content => {
    mocks.info.mockReturnValue({ pid: 123, exePath: '' })
    mocks.exists.mockReturnValue(true)
    mocks.read.mockResolvedValue(content)
    expect(await detectLcuCredentials()).toBeNull()
    expect(mocks.exec).not.toHaveBeenCalled()
  }
)

it('rescans when the client exits and tolerates unreadable lockfiles', async () => {
  const lockfile = candidates[0]
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation(path => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:123:2999:first-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'first-token' })
  mocks.info.mockReturnValue(null)
  expect(await detectLcuCredentials()).toBeNull()
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.read.mockRejectedValue(new Error('access denied'))
  expect(await detectLcuCredentials()).toBeNull()
  mocks.read.mockResolvedValue('LeagueClient:123:3000:restarted-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'restarted-token' })
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('returns null outside Windows without reading files or starting a process', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  expect(await detectLcuCredentials()).toBeNull()
  expect(mocks.info).not.toHaveBeenCalled()
  expect(mocks.read).not.toHaveBeenCalled()
  expect(mocks.exec).not.toHaveBeenCalled()
})
