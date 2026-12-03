import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ info: vi.fn(), exists: vi.fn(), read: vi.fn(), exec: vi.fn() }))
vi.mock('../src/main/game/windowTracker', () => ({ findLeagueClientUxProcessInfo: mocks.info }))
vi.mock('node:fs', () => ({ existsSync: mocks.exists }))
vi.mock('node:fs/promises', () => ({ readFile: mocks.read }))
vi.mock('node:child_process', () => ({ execFile: mocks.exec }))
import { detectLcuCredentials } from '../src/main/game/lcuCredentials'

beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks()
  mocks.info.mockReturnValue(null)
})
afterEach(() => vi.restoreAllMocks())

it.each(['C', 'D', 'E'])('WIN-P0-3 reads the %s: WeGame lockfile with an unavailable executable path', async drive => {
  await detectLcuCredentials() // Clear the PID cache between fixtures.
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  const path = `${drive}:\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile`
  mocks.exists.mockImplementation(candidate => candidate === path)
  mocks.read.mockResolvedValue('LeagueClient:123:2999:test-fixture-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'test-fixture-token' })
  expect(mocks.read).toHaveBeenCalledWith(path, 'utf-8')
  expect(mocks.exec).not.toHaveBeenCalled()
})
