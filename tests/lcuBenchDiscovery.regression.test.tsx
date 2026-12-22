import { EventEmitter } from 'node:events'
import { win32 } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LcuChampSelectSnapshot, ReadOnlyLcuWatcher } from '../src/main/game/lcuWatcher'
import { computeClientBenchSlotLayout } from '../src/shared/layoutGeometry'
import { readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  exists: vi.fn(),
  read: vi.fn(),
  stat: vi.fn(),
  info: vi.fn(),
  processInfos: vi.fn(),
  request: vi.fn(),
  log: vi.fn(),
  readdir: vi.fn(),
  open: vi.fn(),
  exec: vi.fn()
}))
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  existsSync: mocks.exists
}))
vi.mock('node:fs/promises', () => ({
  readFile: mocks.read,
  stat: mocks.stat,
  readdir: mocks.readdir,
  open: mocks.open
}))
vi.mock('../src/main/game/windowTracker', () => ({
  findLeagueClientUxProcessInfo: mocks.info,
  findLeagueClientProcessInfos: mocks.processInfos
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
vi.mock('node:https', () => ({
  default: {
    Agent: class {
      destroy = vi.fn()
    },
    request: mocks.request
  }
}))
vi.mock('ws', () => ({
  default: class extends EventEmitter {
    static OPEN = 1
    static CONNECTING = 0
    readyState = 1
    send = vi.fn()
    close = vi.fn()
    terminate = vi.fn()
  }
}))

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
  mocks.readdir.mockResolvedValue([])
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:54321:12345')
  mocks.stat.mockResolvedValue({ mtimeMs: 100 })
  mocks.request.mockImplementation(
    (options: { path: string }, callback: (response: EventEmitter) => void) =>
      Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        end: () => {
          const response = Object.assign(new EventEmitter(), { statusCode: 200, resume: vi.fn() })
          callback(response)
          const value = options.path.endsWith('gameflow-phase')
            ? 'ChampSelect'
            : options.path.includes('champ-select')
              ? {
                  gameId: 123,
                  localPlayerCellId: 1,
                  myTeam: [{ cellId: 1, championId: 22 }],
                  benchChampions: [{ championId: 99 }, { championId: 14 }]
                }
              : {
                  phase: 'ChampSelect',
                  gameData: { gameId: 123, queue: { id: 2400 }, isCustomGame: false }
                }
          response.emit('data', Buffer.from(JSON.stringify(value)))
          response.emit('end')
        }
      })
  )
  updates = []
  const { ReadOnlyLcuWatcher } = await import('../src/main/game/lcuWatcher')
  watcher = new ReadOnlyLcuWatcher((snapshot) => updates.push(snapshot))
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
])(
  'restores actual bench badges after a compatible lockfile becomes readable (%j)',
  async (content) => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([])
    expect(mocks.request).not.toHaveBeenCalled()
    expect(mocks.log).toHaveBeenCalledWith(
      'LCU',
      expect.stringContaining('valid=0 invalid=shape:1 rejected=0 result=none')
    )

    mocks.read.mockResolvedValue(content)
    await vi.advanceTimersByTimeAsync(3500)
    const snapshot = updates.at(-1)
    expect(snapshot).toMatchObject({
      inChampSelect: true,
      myHeroId: '22',
      benchHeroIds: ['99', '14'],
      modeSupport: { status: 'supported', queueId: 2400 }
    })
    if (!snapshot) throw new Error('Expected a champion-select snapshot')
    const bundle = readSeedBundle()
    const benchList = computeBenchSuggestions(
      bundle,
      snapshot.myHeroId,
      snapshot.allyHeroIds,
      snapshot.benchHeroIds
    )
    expect(benchList.map((suggestion) => [suggestion.heroId, suggestion.benchIndex])).toEqual([
      ['99', 0],
      ['14', 1]
    ])
    expect(benchList.every((suggestion) => Boolean(bundle.heroes[suggestion.heroId]))).toBe(true)
    expect(
      mocks.request.mock.calls.every(
        (call) => call[0].method === 'GET' && call[0].hostname === '127.0.0.1'
      )
    ).toBe(true)
    expect(mocks.log).toHaveBeenCalledWith('LCU', 'ChampSelect connection credentials=available')
    expect(mocks.log).toHaveBeenCalledWith(
      'LCU',
      expect.stringContaining('benchCount=2 mode=supported')
    )
    expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(/PRIVATE|12345|54321/)
  }
)

it('restores bench recommendations from a custom installation without a discoverable client window', async () => {
  const install = win32.join('I:\\Customers', 'PRIVATE-USER', 'LeagueClient')
  mocks.info.mockReturnValue(null)
  mocks.processInfos.mockReturnValue([
    { pid: 54321, exePath: win32.join(install, 'LeagueClientUx.exe') }
  ])
  mocks.read.mockResolvedValue('LeagueClient:54321:12345:PRIVATE-TOKEN:https')

  watcher.start()
  await vi.advanceTimersByTimeAsync(0)

  const snapshot = updates.at(-1)
  expect(snapshot).toMatchObject({
    inChampSelect: true,
    benchHeroIds: ['99', '14'],
    modeSupport: { status: 'supported', queueId: 2400 }
  })
  if (!snapshot) throw new Error('Expected a champion-select snapshot')
  const suggestions = computeBenchSuggestions(
    readSeedBundle(),
    snapshot.myHeroId,
    snapshot.allyHeroIds,
    snapshot.benchHeroIds
  )
  expect(suggestions.map((suggestion) => [suggestion.heroId, suggestion.benchIndex])).toEqual([
    ['99', 0],
    ['14', 1]
  ])
  expect(mocks.log).toHaveBeenCalledWith(
    'LCU',
    expect.stringContaining('window=missing exePath=unavailable')
  )
  expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(/PRIVATE|12345|54321/)
})

it.each([
  {
    content: '',
    format: 'multiline command-line arguments',
    logHead:
      '000000.000| OKAY| Command line arguments: \r\n' +
      ' --riotclient-app-port=99999 --riotclient-auth-token=PRIVATE-LAUNCHER \r\n' +
      ' --app-port=12345 --remoting-auth-token=PRIVATE-TOKEN --app-pid=65432\r\n'
  },
  {
    content: 'PRIVATE-NONSTANDARD-LOCK',
    format: 'inline command-line arguments',
    logHead:
      '000000.000| OKAY| Command line arguments: --riotclient-auth-token=PRIVATE-LAUNCHER ' +
      '--riotclient-app-port=99999 --no-rads --region=TENCENT --remoting-auth-token=PRIVATE-TOKEN ' +
      '--app-port=12345 --app-pid=65432\r\n'
  },
  {
    content: '',
    format: 'CEF command line with quoted parameters',
    logHead:
      '000000.000| OKAY| Command line arguments: --riotclient-auth-token=PRIVATE-LAUNCHER ' +
      '--riotclient-app-port=99999\r\n' +
      '000000.011| ALWAYS| Cef CommandLine: "C:/LeagueClientUx.exe" --app-log-file-path="C:/LeagueClient.log" ' +
      '--app-name=LeagueClient --app-pid=65432 --app-port=12345 --remoting-auth-token="PRIVATE-TOKEN"\r\n'
  }
])(
  'restores bench recommendations and badge positions through active client log fallback ($format)',
  async ({ content, logHead: rawLogHead }) => {
    const install = win32.join('I:\\Customers', 'PRIVATE-USER', 'LeagueClient')
    const logDir = win32.join(install, '..', 'Game', 'Logs', 'LeagueClient Logs')
    const logName = '2026-12-20T09-54-00_65432_54321_LeagueClientUx.log'
    mocks.processInfos.mockReturnValue([
      { pid: 54321, exePath: win32.join(install, 'LeagueClientUx.exe') },
      { pid: 65432, exePath: win32.join(install, 'LeagueClient.exe') }
    ])
    mocks.read.mockResolvedValue(content)
    mocks.readdir.mockImplementation(async (path) =>
      path === logDir ? [{ name: logName, isFile: () => true }] : []
    )
    const head = Buffer.from(rawLogHead)
    const close = vi.fn().mockResolvedValue(undefined)
    mocks.open.mockResolvedValue({
      read: vi.fn(async (buffer: Buffer, offset: number, length: number, position: number) => ({
        bytesRead: head.copy(buffer, offset, position, position + length),
        buffer
      })),
      close
    })

    watcher.start()
    await vi.advanceTimersByTimeAsync(0)

    const snapshot = updates.at(-1)
    expect(snapshot).toMatchObject({
      inChampSelect: true,
      benchHeroIds: ['99', '14'],
      modeSupport: { status: 'supported', queueId: 2400 }
    })
    if (!snapshot) throw new Error('Expected champion-select data despite the unusable lockfile')
    const bundle = readSeedBundle()
    const benchList = computeBenchSuggestions(
      bundle,
      snapshot.myHeroId,
      snapshot.allyHeroIds,
      snapshot.benchHeroIds
    )
    expect(benchList.map((suggestion) => [suggestion.heroId, suggestion.benchIndex])).toEqual([
      ['99', 0],
      ['14', 1]
    ])
    expect(benchList.every((suggestion) => Boolean(bundle.heroes[suggestion.heroId]))).toBe(true)
    const badgeSlots = benchList.map((suggestion) =>
      computeClientBenchSlotLayout(1280, 720, suggestion.benchIndex, 0, 0)
    )
    expect(badgeSlots.map((slot) => [slot.centerX, slot.badgeTopY])).toEqual([
      [376, 62],
      [434.66666666666663, 62]
    ])
    expect(mocks.open).toHaveBeenCalledWith(win32.join(logDir, logName), 'r')
    expect(close).toHaveBeenCalledOnce()
    expect(mocks.log).toHaveBeenCalledWith(
      'LCU',
      expect.stringContaining(
        'logFallback=found logDirs=5 logFiles=1 logUnreadable=0 logInvalid=0 logStale=0 logRejected=0'
      )
    )
    expect(
      mocks.request.mock.calls.every(
        (call) =>
          call[0].method === 'GET' &&
          call[0].hostname === '127.0.0.1' &&
          call[0].port === 12345 &&
          call[0].headers.Authorization ===
            `Basic ${Buffer.from('riot:PRIVATE-TOKEN').toString('base64')}`
      )
    ).toBe(true)
    expect(mocks.exec).not.toHaveBeenCalled()
    expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(/PRIVATE|12345|54321|65432|99999/)
  }
)

it('recognizes either numeric PID in a client-log filename and skips stale session identities', async () => {
  const install = win32.join('I:\\Customers', 'PRIVATE-USER', 'LeagueClient')
  const logDir = win32.join(install, '..', 'Game', 'Logs', 'LeagueClient Logs')
  const activeUx = 54321,
    activeBackend = 65432
  const staleLog = '2026-12-20T09-40-00_54321_LeagueClientUx.log'
  const activeLog = '2026-12-20T09-54-00_54321_65432_LeagueClientUx.log'
  mocks.processInfos.mockReturnValue([
    { pid: activeUx, exePath: win32.join(install, 'LeagueClientUx.exe') },
    { pid: activeBackend, exePath: win32.join(install, 'LeagueClient.exe') }
  ])
  mocks.read.mockResolvedValue('')
  mocks.readdir.mockImplementation(async (path) =>
    path === logDir
      ? [
          { name: staleLog, isFile: () => true },
          { name: activeLog, isFile: () => true }
        ]
      : []
  )
  const logHeads = new Map([
    [
      staleLog,
      Buffer.from(
        '000000.000| OKAY| Command line arguments: \r\n' +
          ' --app-port=12346 --remoting-auth-token=PRIVATE-FALLBACK --app-pid=65432\r\n'
      )
    ],
    [
      activeLog,
      Buffer.from(
        '000000.000| OKAY| Command line arguments: \r\n' +
          ' --app-port=12345 --remoting-auth-token=PRIVATE-STALE --app-pid=60000\r\n'
      )
    ]
  ])
  mocks.stat.mockImplementation(async (path) => ({ mtimeMs: path.endsWith(activeLog) ? 200 : 100 }))
  mocks.open.mockImplementation(async (path) => {
    const head = logHeads.get(path.endsWith(activeLog) ? activeLog : staleLog) ?? Buffer.alloc(0)
    return {
      read: vi.fn(async (buffer: Buffer, offset: number, length: number, position: number) => ({
        bytesRead: head.copy(buffer, offset, position, position + length),
        buffer
      })),
      close: vi.fn().mockResolvedValue(undefined)
    }
  })

  watcher.start()
  await vi.advanceTimersByTimeAsync(0)

  expect(updates.at(-1), JSON.stringify(mocks.log.mock.calls)).toMatchObject({
    inChampSelect: true,
    benchHeroIds: ['99', '14']
  })
  expect(mocks.open).toHaveBeenCalledTimes(2)
  expect(
    mocks.request.mock.calls.every(
      (call) =>
        call[0].port === 12346 &&
        call[0].headers.Authorization ===
          `Basic ${Buffer.from('riot:PRIVATE-FALLBACK').toString('base64')}`
    )
  ).toBe(true)
  expect(mocks.exec).not.toHaveBeenCalled()
  expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(
    /PRIVATE|STALE|12345|12346|54321|65432|60000/
  )
})
