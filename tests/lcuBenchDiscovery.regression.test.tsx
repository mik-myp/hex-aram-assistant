import { EventEmitter } from 'node:events'
import { win32 } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LcuChampSelectSnapshot, ReadOnlyLcuWatcher } from '../src/main/game/lcuWatcher'
import { readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({ exists: vi.fn(), read: vi.fn(), stat: vi.fn(), info: vi.fn(),
  processInfos: vi.fn(), request: vi.fn(), log: vi.fn() }))
vi.mock('node:fs', async importOriginal => ({ ...await importOriginal<typeof import('node:fs')>(), existsSync: mocks.exists }))
vi.mock('node:fs/promises', () => ({ readFile: mocks.read, stat: mocks.stat }))
vi.mock('../src/main/game/windowTracker', () => ({ findLeagueClientUxProcessInfo: mocks.info,
  findLeagueClientProcessInfos: mocks.processInfos }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
vi.mock('node:https', () => ({ default: { Agent: class { destroy = vi.fn() }, request: mocks.request } }))
vi.mock('ws', () => ({ default: class extends EventEmitter {
  static OPEN = 1
  static CONNECTING = 0
  readyState = 1
  send = vi.fn()
  close = vi.fn()
  terminate = vi.fn()
} }))

import { computeBenchSuggestions } from '../src/main/data/benchScoring'

let watcher: ReadOnlyLcuWatcher
let updates: Array<LcuChampSelectSnapshot | null>

beforeEach(async () => {
  vi.resetAllMocks()
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  const install = win32.join('I:\\Customers', 'PRIVATE-USER', 'LeagueClient')
  const lockfile = win32.join(install, 'lockfile')
  mocks.info.mockReturnValue({ pid: 54321, exePath: win32.join(install, 'LeagueClientUx.exe') })
  mocks.processInfos.mockReturnValue([])
  mocks.exists.mockImplementation(path => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:54321:12345')
  mocks.stat.mockResolvedValue({ mtimeMs: 100 })
  mocks.request.mockImplementation((options: { path: string }, callback: (response: EventEmitter) => void) =>
    Object.assign(new EventEmitter(), { destroy: vi.fn(), end: () => {
      const response = Object.assign(new EventEmitter(), { statusCode: 200, resume: vi.fn() })
      callback(response)
      const value = options.path.endsWith('gameflow-phase') ? 'ChampSelect'
        : options.path.includes('champ-select') ? { gameId: 123, localPlayerCellId: 1,
          myTeam: [{ cellId: 1, championId: 22 }], benchChampions: [{ championId: 99 }, { championId: 14 }] }
          : { phase: 'ChampSelect', gameData: { gameId: 123, queue: { id: 2400 }, isCustomGame: false } }
      response.emit('data', Buffer.from(JSON.stringify(value)))
      response.emit('end')
    } }))
  updates = []
  const { ReadOnlyLcuWatcher } = await import('../src/main/game/lcuWatcher')
  watcher = new ReadOnlyLcuWatcher(snapshot => updates.push(snapshot))
})

afterEach(() => {
  watcher.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each([
  'LeagueClient:54321:12345:PRIVATE-TOKEN',
  'LeagueClient:54321:12345:PRIVATE-TOKEN:https:extra',
  '\uFEFF LeagueClientUxRender : 54321 : 12345 : PRIVATE-TOKEN : HTTPS \r\n'
])('restores actual bench badges after a compatible lockfile becomes readable (%j)', async content => {
  watcher.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(updates).toEqual([])
  expect(mocks.request).not.toHaveBeenCalled()
  expect(mocks.log).toHaveBeenCalledWith('LCU', expect.stringContaining('valid=0 invalid=shape:1 rejected=0 result=none'))

  mocks.read.mockResolvedValue(content)
  await vi.advanceTimersByTimeAsync(3500)
  const snapshot = updates.at(-1)
  expect(snapshot).toMatchObject({ inChampSelect: true, myHeroId: '22', benchHeroIds: ['99', '14'],
    modeSupport: { status: 'supported', queueId: 2400 } })
  if (!snapshot) throw new Error('Expected a champion-select snapshot')
  const bundle = readSeedBundle()
  const benchList = computeBenchSuggestions(bundle, snapshot.myHeroId, snapshot.allyHeroIds, snapshot.benchHeroIds)
  expect(benchList.map(suggestion => [suggestion.heroId, suggestion.benchIndex])).toEqual([['99', 0], ['14', 1]])
  expect(benchList.every(suggestion => Boolean(bundle.heroes[suggestion.heroId]))).toBe(true)
  expect(mocks.request.mock.calls.every(call => call[0].method === 'GET' && call[0].hostname === '127.0.0.1')).toBe(true)
  expect(mocks.log).toHaveBeenCalledWith('LCU', 'ChampSelect connection credentials=available')
  expect(mocks.log).toHaveBeenCalledWith('LCU', expect.stringContaining('benchCount=2 mode=supported'))
  expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(/PRIVATE|12345|54321/)
})

it('restores bench recommendations from a custom installation without a discoverable client window', async () => {
  const install = win32.join('I:\\Customers', 'PRIVATE-USER', 'LeagueClient')
  mocks.info.mockReturnValue(null)
  mocks.processInfos.mockReturnValue([{ pid: 54321, exePath: win32.join(install, 'LeagueClientUx.exe') }])
  mocks.read.mockResolvedValue('LeagueClient:54321:12345:PRIVATE-TOKEN:https')

  watcher.start()
  await vi.advanceTimersByTimeAsync(0)

  const snapshot = updates.at(-1)
  expect(snapshot).toMatchObject({ inChampSelect: true, benchHeroIds: ['99', '14'],
    modeSupport: { status: 'supported', queueId: 2400 } })
  if (!snapshot) throw new Error('Expected a champion-select snapshot')
  const suggestions = computeBenchSuggestions(readSeedBundle(), snapshot.myHeroId, snapshot.allyHeroIds, snapshot.benchHeroIds)
  expect(suggestions.map(suggestion => [suggestion.heroId, suggestion.benchIndex])).toEqual([['99', 0], ['14', 1]])
  expect(mocks.log).toHaveBeenCalledWith('LCU', expect.stringContaining('window=missing exePath=unavailable'))
  expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(/PRIVATE|12345|54321/)
})
